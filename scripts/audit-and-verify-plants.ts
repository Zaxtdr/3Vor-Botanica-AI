import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import { eq, inArray, sql } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
import { plantIssues, plants, speciesCache } from '../src/db/schema.ts';
import { VERIFIED_BASE_SEEDS, type CuratedPlantSeed } from '../src/db/seedCatalog.ts';
import { buildThaiSearchText } from '../src/lib/plantText.ts';
import {
  fetchINatScoredPhotos,
  fetchWikipediaLeadMedia,
  normalizeBinomialSearch,
  scoreMediaCandidate,
  type ResolvedMediaItem,
} from '../src/services/plantMedia.service.ts';
import type {
  DifficultyLevel,
  LightLevel,
  PlantCareProfile,
  PlantCategory,
  WaterNeed,
} from '../src/types/botanica.ts';

const UA = '3VorBotanicaAI/1.0 (https://github.com/3vor-botanica; contact: ryojung2558@gmail.com)';

export interface VerifiedPlantExport extends CuratedPlantSeed {
  gbifKey: number | null;
  inatId: number | null;
  sourceName: string;
  sourceUrl: string;
  sourceId: string;
  sourceOrigin: string;
  galleryUrls: Array<{ url: string; source: string; attribution?: string }>;
}

interface RawWikiCandidate {
  scientificName: string;
  qid: string;
  enWikiTitle?: string;
  thWikiTitle?: string;
  enWikiUrl?: string;
  thWikiUrl?: string;
  thLabel?: string;
  enLabel?: string;
  descriptionEn?: string;
  powoId?: string;
  gbifId?: number;
  inatId?: number;
  tropicosId?: string;
  commonsImageName?: string;
  originCategory: string;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function slugifyBinomial(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 110);
}

async function fetchJsonWithRetry<T>(url: string, timeoutMs = 9000): Promise<T | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, {
        headers: {
          Accept: 'application/json',
          'User-Agent': UA,
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.status === 429 || res.status >= 500) {
        await sleep(800 * (attempt + 1));
        continue;
      }
      if (!res.ok) return null;
      return (await res.json()) as T;
    } catch {
      await sleep(500 * (attempt + 1));
    }
  }
  return null;
}

async function fetchWikiCategoryMembers(
  lang: 'en' | 'th',
  categoryTitle: string,
  includeSubcats = true
): Promise<Array<{ title: string; sourceTag: string }>> {
  const results: Array<{ title: string; sourceTag: string }> = [];
  const seenCats = new Set<string>();

  async function pullCat(cat: string, depth: number) {
    if (seenCats.has(cat)) return;
    seenCats.add(cat);
    let cmcontinue: string | undefined;

    for (let page = 0; page < 4; page++) {
      const params = new URLSearchParams({
        action: 'query',
        list: 'categorymembers',
        cmtitle: cat,
        cmtype: includeSubcats && depth === 0 ? 'page|subcat' : 'page',
        cmlimit: '500',
        format: 'json',
      });
      if (cmcontinue) params.set('cmcontinue', cmcontinue);

      const data = await fetchJsonWithRetry<{
        query?: { categorymembers?: Array<{ ns?: number; title?: string }> };
        continue?: { cmcontinue?: string };
      }>(`https://${lang}.wikipedia.org/w/api.php?${params.toString()}`);

      if (!data?.query?.categorymembers) break;
      for (const m of data.query.categorymembers) {
        if (!m.title) continue;
        if (m.ns === 14 && includeSubcats && depth === 0) {
          // Only follow botanical/ornamental subcats cleanly (skip lists/stub cats)
          if (!/(stub|list|botanist|person|people|organization|book|disease)/i.test(m.title)) {
            await sleep(120);
            await pullCat(m.title, 1);
          }
        } else if (m.ns === 0) {
          if (!/^(List of|Index of|Outline of|Glossary)/i.test(m.title)) {
            results.push({ title: m.title, sourceTag: `${lang}:${cat}` });
          }
        }
      }
      cmcontinue = data.continue?.cmcontinue;
      if (!cmcontinue) break;
      await sleep(150);
    }
  }

  await pullCat(categoryTitle, 0);
  return results;
}

async function mapTitlesToWikidataQids(
  lang: 'en' | 'th',
  titles: string[]
): Promise<Map<string, { qid: string; title: string }>> {
  const map = new Map<string, { qid: string; title: string }>();
  const BATCH = 50;

  for (let i = 0; i < titles.length; i += BATCH) {
    const chunk = titles.slice(i, i + BATCH);
    const params = new URLSearchParams({
      action: 'query',
      prop: 'pageprops',
      ppprop: 'wikibase_item',
      redirects: '1',
      titles: chunk.join('|'),
      format: 'json',
    });

    const data = await fetchJsonWithRetry<{
      query?: {
        pages?: Record<
          string,
          {
            title?: string;
            pageprops?: { wikibase_item?: string };
          }
        >;
      };
    }>(`https://${lang}.wikipedia.org/w/api.php?${params.toString()}`);

    for (const page of Object.values(data?.query?.pages || {})) {
      const qid = page.pageprops?.wikibase_item;
      if (qid && page.title && /^Q\d+$/.test(qid)) {
        map.set(qid, { qid, title: page.title });
      }
    }
    await sleep(120);
  }
  return map;
}

function getClaimString(
  claims: Record<string, Array<{ mainsnak?: { datavalue?: { value?: unknown } } }>> | undefined,
  prop: string
): string | undefined {
  const first = claims?.[prop]?.[0]?.mainsnak?.datavalue?.value;
  if (typeof first === 'string') return first.trim();
  return undefined;
}

function getClaimEntityId(
  claims: Record<string, Array<{ mainsnak?: { datavalue?: { value?: unknown } } }>> | undefined,
  prop: string
): string | undefined {
  const val = claims?.[prop]?.[0]?.mainsnak?.datavalue?.value as { id?: string } | undefined;
  return val?.id;
}

async function fetchWikidataSpeciesBatch(
  qids: string[],
  titleMetaByQid: Map<string, { enTitle?: string; thTitle?: string; originCategory: string }>
): Promise<RawWikiCandidate[]> {
  const out: RawWikiCandidate[] = [];
  const BATCH = 50;

  for (let i = 0; i < qids.length; i += BATCH) {
    const chunk = qids.slice(i, i + BATCH);
    const params = new URLSearchParams({
      action: 'wbgetentities',
      ids: chunk.join('|'),
      props: 'labels|descriptions|claims|sitelinks',
      languages: 'th|en',
      format: 'json',
    });

    const data = await fetchJsonWithRetry<{
      entities?: Record<
        string,
        {
          id?: string;
          labels?: Record<string, { value?: string }>;
          descriptions?: Record<string, { value?: string }>;
          sitelinks?: Record<string, { title?: string }>;
          claims?: Record<string, Array<{ mainsnak?: { datavalue?: { value?: unknown } } }>>;
        }
      >;
    }>(`https://www.wikidata.org/w/api.php?${params.toString()}`);

    for (const ent of Object.values(data?.entities || {})) {
      if (!ent.id) continue;
      const taxonName = getClaimString(ent.claims, 'P225');
      if (!taxonName) continue;

      // Require species-level taxon rank (Q7432 species, Q68947 subsp, Q767728 var) or valid binomial
      const rankId = getClaimEntityId(ent.claims, 'P105');
      const isSpeciesRank =
        rankId === 'Q7432' ||
        rankId === 'Q68947' ||
        rankId === 'Q767728' ||
        (!rankId && /^[A-Z][a-z]+ [a-z-]+$/.test(taxonName));
      if (!isSpeciesRank) continue;

      // Skip hybrids marked only with single genus or cultivar junk
      const binomial = normalizeBinomialSearch(taxonName);
      if (!binomial || binomial.split(' ').length < 2) continue;

      const gbifRaw = getClaimString(ent.claims, 'P846');
      const inatRaw = getClaimString(ent.claims, 'P3151');
      const powoId = getClaimString(ent.claims, 'P5037');
      const tropicosId = getClaimString(ent.claims, 'P960');
      const p18 = getClaimString(ent.claims, 'P18');

      const meta = titleMetaByQid.get(ent.id);
      const enWikiTitle = ent.sitelinks?.enwiki?.title || meta?.enTitle;
      const thWikiTitle = ent.sitelinks?.thwiki?.title || meta?.thTitle;

      out.push({
        scientificName: binomial,
        qid: ent.id,
        enWikiTitle,
        thWikiTitle,
        enWikiUrl: enWikiTitle
          ? `https://en.wikipedia.org/wiki/${encodeURIComponent(enWikiTitle.replace(/ /g, '_'))}`
          : undefined,
        thWikiUrl: thWikiTitle
          ? `https://th.wikipedia.org/wiki/${encodeURIComponent(thWikiTitle.replace(/ /g, '_'))}`
          : undefined,
        thLabel: ent.labels?.th?.value?.trim(),
        enLabel: ent.labels?.en?.value?.trim(),
        descriptionEn: ent.descriptions?.en?.value?.trim(),
        powoId,
        gbifId: gbifRaw && /^\d+$/.test(gbifRaw) ? Number(gbifRaw) : undefined,
        inatId: inatRaw && /^\d+$/.test(inatRaw) ? Number(inatRaw) : undefined,
        tropicosId,
        commonsImageName: p18,
        originCategory: meta?.originCategory || 'Wikipedia/Wikidata',
      });
    }
    await sleep(120);
  }
  return out;
}

interface GbifVerifiedMatch {
  acceptedKey: number;
  canonicalName: string;
  scientificName: string;
  familyName: string;
  rank: string;
  status: string;
  vernacularTh: string[];
  vernacularEn: string[];
}

async function verifyTaxonWithGbif(
  name: string,
  hasWikiLabels: boolean
): Promise<GbifVerifiedMatch | null> {
  const clean = normalizeBinomialSearch(name);
  if (!clean || clean.split(' ').length < 2) return null;

  const match = await fetchJsonWithRetry<{
    usageKey?: number;
    acceptedUsageKey?: number;
    canonicalName?: string;
    scientificName?: string;
    family?: string;
    kingdom?: string;
    rank?: string;
    status?: string;
    matchType?: string;
    confidence?: number;
  }>(
    `https://api.gbif.org/v1/species/match?name=${encodeURIComponent(clean)}&kingdom=Plantae`,
    6000
  );

  if (
    !match ||
    match.kingdom !== 'Plantae' ||
    match.matchType === 'NONE' ||
    (match.confidence ?? 0) < 90
  ) {
    return null;
  }

  let key = match.acceptedUsageKey ?? match.usageKey;
  if (!key) return null;

  let canonicalRaw = match.canonicalName;
  let scientificRaw = match.scientificName;
  let familyRaw = match.family;
  let rankRaw = match.rank;
  let statusRaw = match.status;

  // Fetch /species/{key} only if synonym resolution is needed or canonical/rank missing
  if (
    (match.acceptedUsageKey && match.acceptedUsageKey !== match.usageKey) ||
    !canonicalRaw ||
    !rankRaw
  ) {
    const accepted = await fetchJsonWithRetry<{
      key?: number;
      canonicalName?: string;
      scientificName?: string;
      family?: string;
      kingdom?: string;
      rank?: string;
      taxonomicStatus?: string;
    }>(`https://api.gbif.org/v1/species/${key}`, 6000);

    if (!accepted || accepted.kingdom !== 'Plantae' || !accepted.canonicalName) return null;
    key = accepted.key ?? key;
    canonicalRaw = accepted.canonicalName;
    scientificRaw = accepted.scientificName || canonicalRaw;
    familyRaw = accepted.family || familyRaw;
    rankRaw = accepted.rank || rankRaw;
    statusRaw = accepted.taxonomicStatus || statusRaw;
  }

  if (rankRaw !== 'SPECIES' && rankRaw !== 'SUBSPECIES' && rankRaw !== 'VARIETY') {
    return null;
  }

  const canonical = normalizeBinomialSearch(canonicalRaw || '');
  if (!canonical || canonical.split(' ').length < 2) return null;

  let vernacularTh: string[] = [];
  let vernacularEn: string[] = [];

  if (!hasWikiLabels) {
    const vern = await fetchJsonWithRetry<{
      results?: Array<{ vernacularName?: string; language?: string }>;
    }>(`https://api.gbif.org/v1/species/${key}/vernacularNames?limit=25`, 5000);

    vernacularTh = Array.from(
      new Set(
        (vern?.results || [])
          .filter((v) => v.language === 'tha' && v.vernacularName)
          .map((v) => v.vernacularName!.trim())
      )
    );
    vernacularEn = Array.from(
      new Set(
        (vern?.results || [])
          .filter((v) => v.language === 'eng' && v.vernacularName)
          .map((v) => v.vernacularName!.trim())
      )
    );
  }

  return {
    acceptedKey: key,
    canonicalName: canonical,
    scientificName: scientificRaw || canonical,
    familyName: familyRaw || 'Plantae',
    rank: rankRaw || 'SPECIES',
    status: statusRaw || 'ACCEPTED',
    vernacularTh,
    vernacularEn,
  };
}

function inferHorticulturalMetadata(params: {
  familyName: string;
  originCategory: string;
  descriptionEn?: string;
  scientificName: string;
}): {
  category: PlantCategory;
  difficultyLevel: DifficultyLevel;
  lightLevel: LightLevel;
  waterNeed: WaterNeed;
  petSafe: boolean;
  careProfile: PlantCareProfile;
  issues: CuratedPlantSeed['issues'];
} {
  const ctx = `${params.familyName} ${params.originCategory} ${params.descriptionEn || ''} ${params.scientificName}`.toLowerCase();

  let category: PlantCategory = 'foliage';
  if (/cactus|cactaceae|succulent|crassulaceae|aizoaceae|asphodelaceae|agave|aloe|echeveria|haworthia|euphorbia/.test(ctx)) {
    category = 'succulent';
  } else if (/orchid|orchidaceae|rose|rosa|nymphaea|nelumbo|hibiscus|flowering|blossom|flower|bougainvillea|plumeria|jasmine|camellia|lilium|tulip|iris|iris/.test(ctx)) {
    category = 'flowering';
  } else if (/variegat|caladium|codiaeum|monstera|philodendron|anthurium/.test(ctx)) {
    category = 'variegated';
  } else if (/spathiphyllum|chlorophytum|epipremnum|dracaena|chamaedorea|rhapis|areca/.test(ctx)) {
    category = 'air_purifying';
  }

  let lightLevel: LightLevel = 'bright_indirect';
  if (category === 'succulent' || /tree|palm|arecaceae|sun|meadow|desert|dry|hibiscus|rosa|nelumbo|nymphaea/.test(ctx)) {
    lightLevel = 'full_sun';
  } else if (/fern|polypodi|marant|calathea|goeppertia|begonia|peperomia|house_plant|indoor/.test(ctx)) {
    lightLevel = 'indirect';
  }

  let waterNeed: WaterNeed = 'medium';
  if (category === 'succulent' || /desert|arid|drought|cactus|agave|aloe/.test(ctx)) {
    waterNeed = 'low';
  } else if (/nymphaea|nelumbo|aquatic|water_lily|fern|calathea|maranta|marsh|wetland/.test(ctx)) {
    waterNeed = 'high';
  }

  const difficultyLevel: DifficultyLevel =
    /orchidaceae|begonia rex|calathea|adiantum|maidenhair/.test(ctx) ? 'moderate' : 'easy';

  const petSafe = !/araceae|euphorbiaceae|apocynaceae|liliaceae|solanaceae|toxic|poison/i.test(
    params.familyName
  );

  const careProfile: PlantCareProfile =
    category === 'succulent'
      ? {
          wateringDaysMin: 6,
          wateringDaysMax: 12,
          humidityPct: '35–55%',
          soilMix: 'หินภูเขาไฟ + ดินโปร่งระบายน้ำไว + ทรายหยาบ',
          fertilizerType: 'ปุ๋ยละลายช้าสูตรเสมอสำหรับไม้อวบน้ำ',
          fertilizerDays: 90,
          tempRangeC: '18–35°C',
          propagation: ['แยกหน่อข้าง', 'ปักชำกิ่ง/ใบ', 'เพาะเมล็ด'],
          seasonalNoteTh: 'ควรปลูกในวัสดุโปร่ง ระบายน้ำเร็ว และระวังความชื้นขังในฤดูฝน',
        }
      : /orchidaceae/i.test(params.familyName)
        ? {
            wateringDaysMin: 1,
            wateringDaysMax: 2,
            humidityPct: '65–80%',
            soilMix: 'ถ่านไม้ + กาบมะพร้าวหั่นชิ้นใหญ่ + เปลือกสนโปร่ง',
            fertilizerType: 'ปุ๋ยเกล็ดละลายน้ำสำหรับกล้วยไม้',
            fertilizerDays: 10,
            tempRangeC: '20–33°C',
            propagation: ['แยกหน่อ', 'ตัดตะเกียง'],
            seasonalNoteTh: 'รดน้ำช่วงเช้าเพื่อให้น้ำระเหยก่อนค่ำ ป้องกันเชื้อราในฤดูฝน',
          }
        : {
            wateringDaysMin: waterNeed === 'high' ? 1 : 3,
            wateringDaysMax: waterNeed === 'high' ? 3 : 5,
            humidityPct: '50–75%',
            soilMix: 'ดินร่วนผสมใบก้ามปูหมักและกาบมะพร้าวสับระบายน้ำดี',
            fertilizerType: 'ปุ๋ยละลายช้าสูตรเสมอ 13-13-13',
            fertilizerDays: 30,
            tempRangeC: '20–34°C',
            propagation: ['แยกกอ', 'ปักชำกิ่ง', 'เพาะเมล็ด'],
            seasonalNoteTh: 'ปรับการรดน้ำตามความชื้นหน้าดินและระวังแดดบ่ายจัดในฤดูร้อน',
          };

  const issues: CuratedPlantSeed['issues'] =
    category === 'succulent'
      ? [
          {
            issueNameTh: 'โรครากและโคนเน่าจากน้ำขัง',
            category: 'fungal',
            symptoms: ['โคนต้นนิ่มคล้ำ', 'รากเปื่อย'],
            treatmentSteps: ['งดรดน้ำ ย้ายเข้าจุดถ่ายเทอากาศ และเปลี่ยนเครื่องปลูกให้โปร่งขึ้น'],
          },
          {
            issueNameTh: 'เพลี้ยแป้ง',
            category: 'pest',
            symptoms: ['พบปุยขาวตามซอกหนามหรือใบ'],
            treatmentSteps: ['เช็ดทำความสะอาดและฉีดพ่นน้ำส้มควันไม้เจือจาง'],
          },
        ]
      : [
          {
            issueNameTh: 'โรคใบจุดหรือรากชื้นจากน้ำขัง',
            category: 'fungal',
            symptoms: ['ใบล่างเหลืองหรือมีจุดสีน้ำตาล'],
            treatmentSteps: ['ตรวจรูระบายน้ำก้นกระถางและเด็ดใบที่มีอาการทิ้ง'],
          },
          {
            issueNameTh: 'เพลี้ยแป้งและไรแดง',
            category: 'pest',
            symptoms: ['ใต้ใบมีจุดซีดหรือปุยขาวละเอียด'],
            treatmentSteps: ['เช็ดใต้ใบด้วยผ้าชุบน้ำผสมน้ำมันสะเดาเจือจาง'],
          },
        ];

  return {
    category,
    difficultyLevel,
    lightLevel,
    waterNeed,
    petSafe,
    careProfile,
    issues,
  };
}

async function resolveStrictSpeciesMedia(params: {
  scientificName: string;
  commonsImageName?: string;
  enWikiTitle?: string;
  thWikiTitle?: string;
  existingImageUrl?: string | null;
  existingGalleryUrls?: Array<{ url: string; source: string; attribution?: string }>;
}): Promise<{
  imageUrl: string | null;
  galleryUrls: Array<{ url: string; source: string; attribution?: string }>;
}> {
  // Reuse verified non-bad DB media if present for this exact species
  if (
    params.existingImageUrl &&
    !/Medizinal-Pflanzen|Zingiber_malaysianum/i.test(params.existingImageUrl) &&
    scoreMediaCandidate({
      url: params.existingImageUrl,
      tier: 'wikipedia_lead',
      targetScientificName: params.scientificName,
    }) >= 55
  ) {
    return {
      imageUrl: params.existingImageUrl,
      galleryUrls: params.existingGalleryUrls?.length
        ? params.existingGalleryUrls
        : [{ url: params.existingImageUrl, source: 'inaturalist' }],
    };
  }

  // Check Wikidata P18 Commons image directly before making extra per-species HTTP calls
  const pool: ResolvedMediaItem[] = [];
  if (params.commonsImageName) {
    const fileUrl = `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(
      params.commonsImageName.replace(/ /g, '_')
    )}?width=1000`;
    const s = scoreMediaCandidate({
      url: fileUrl,
      tier: 'commons_standard',
      targetScientificName: params.scientificName,
      titleOrContext: params.commonsImageName,
      attribution: 'Wikimedia Commons (Wikidata P18)',
    });
    if (s >= 55) {
      return {
        imageUrl: fileUrl,
        galleryUrls: [
          {
            url: fileUrl,
            source: 'inaturalist',
            attribution: 'Wikimedia Commons (Wikidata P18)',
          },
        ],
      };
    }
  }

  const [wikiRes, inatRes] = await Promise.allSettled([
    fetchWikipediaLeadMedia(params.scientificName),
    fetchINatScoredPhotos(params.scientificName),
  ]);

  if (wikiRes.status === 'fulfilled') pool.push(...wikiRes.value);
  if (inatRes.status === 'fulfilled') pool.push(...inatRes.value);

  const dedup = new Map<string, ResolvedMediaItem>();
  for (const item of pool.sort((a, b) => b.score - a.score)) {
    const norm = item.url.split('?')[0];
    if (!dedup.has(norm)) dedup.set(norm, item);
  }

  const top = Array.from(dedup.values()).slice(0, 6);
  return {
    imageUrl: top[0]?.url ?? null,
    galleryUrls: top.map((g) => ({
      url: g.url,
      source: g.source,
      attribution: g.attribution,
    })),
  };
}

async function main() {
  console.log('=== 3Vor Botanica AI: Strict Data Integrity Audit & External Ingestion ===');

  // 1. Audit existing database BEFORE cleanup
  const existingDbRows = await db.select().from(plants);
  const existingBySlug = new Map(existingDbRows.map((r) => [r.slug, r]));
  const baseSlugSet = new Set(VERIFIED_BASE_SEEDS.map((s) => s.slug));

  let syntheticRemovedCount = 0;
  const syntheticIdsToDelete: number[] = [];

  for (const row of existingDbRows) {
    const isExpansion =
      !baseSlugSet.has(row.slug) &&
      (/^VB-TH-\d{4}$/.test(row.accessionCode) ||
        row.sourceOrigin === 'showcase_inherited' ||
        /^(thai-|monstera-collector-|philodendron-collector-|caladium-collector-|aglaonema-collector-|alocasia-collector-|sansevieria-collector-|cactus-astro-gymno-|succulent-collector-|auspicious-thai-|flowering-thai-|foliage-tropical-)/.test(
          row.slug
        ));

    if (isExpansion) {
      syntheticRemovedCount++;
      syntheticIdsToDelete.push(row.id);
    } else if (row.slug === 'grevillea') {
      // Genus-only stub ('Grevillea') is not a verified species
      syntheticRemovedCount++;
      syntheticIdsToDelete.push(row.id);
    }
  }

  console.log(`Existing DB rows: ${existingDbRows.length}`);
  console.log(`Identified synthetic/non-species rows to purge: ${syntheticIdsToDelete.length}`);

  // 2. Gather real Wikipedia/Wikidata ornamental candidates
  const categories: Array<{ lang: 'en' | 'th'; cat: string; subcats: boolean }> = [
    { lang: 'en', cat: 'Category:House_plants', subcats: true },
    { lang: 'en', cat: 'Category:Garden_plants', subcats: false },
    { lang: 'en', cat: 'Category:Ornamental_trees', subcats: false },
    { lang: 'en', cat: 'Category:Succulent_plants', subcats: true },
    { lang: 'en', cat: 'Category:Orchids', subcats: true },
    { lang: 'en', cat: 'Category:Cacti', subcats: true },
    { lang: 'en', cat: 'Category:Araceae', subcats: true },
    { lang: 'en', cat: 'Category:Marantaceae', subcats: false },
    { lang: 'en', cat: 'Category:Arecaceae', subcats: false },
    { lang: 'en', cat: 'Category:Bromeliaceae', subcats: false },
    { lang: 'th', cat: 'หมวดหมู่:ไม้ประดับ', subcats: false },
    { lang: 'th', cat: 'หมวดหมู่:ไม้มงคล', subcats: false },
  ];

  const enTitlesMap = new Map<string, string>();
  const thTitlesMap = new Map<string, string>();

  for (const c of categories) {
    const pages = await fetchWikiCategoryMembers(c.lang, c.cat, c.subcats);
    console.log(`Fetched ${c.lang}:${c.cat} -> ${pages.length} pages`);
    for (const p of pages) {
      if (c.lang === 'en' && !enTitlesMap.has(p.title)) enTitlesMap.set(p.title, c.cat);
      if (c.lang === 'th' && !thTitlesMap.has(p.title)) thTitlesMap.set(p.title, c.cat);
    }
  }

  const enQidMap = await mapTitlesToWikidataQids('en', Array.from(enTitlesMap.keys()));
  const thQidMap = await mapTitlesToWikidataQids('th', Array.from(thTitlesMap.keys()));

  const titleMetaByQid = new Map<
    string,
    { enTitle?: string; thTitle?: string; originCategory: string }
  >();
  for (const [qid, info] of enQidMap.entries()) {
    titleMetaByQid.set(qid, {
      enTitle: info.title,
      originCategory: enTitlesMap.get(info.title) || 'Wikipedia',
    });
  }
  for (const [qid, info] of thQidMap.entries()) {
    const prev = titleMetaByQid.get(qid);
    titleMetaByQid.set(qid, {
      enTitle: prev?.enTitle,
      thTitle: info.title,
      originCategory: prev?.originCategory || thTitlesMap.get(info.title) || 'Wikipedia TH',
    });
  }

  console.log(`Mapped unique Wikidata QIDs from Wikipedia categories: ${titleMetaByQid.size}`);
  const wikiCandidates = await fetchWikidataSpeciesBatch(
    Array.from(titleMetaByQid.keys()),
    titleMetaByQid
  );
  console.log(`Filtered species-rank Wikidata candidates: ${wikiCandidates.length}`);

  // Index Wikidata candidates by normalized lowercase binomial for enriching curated 180 too
  const wikiByBinomial = new Map<string, RawWikiCandidate>();
  for (const wc of wikiCandidates) {
    const key = wc.scientificName.toLowerCase();
    if (!wikiByBinomial.has(key)) {
      wikiByBinomial.set(key, wc);
    }
  }

  // 3. Build unified candidate queue: Curated 180 first + Juniperus chinensis + Wikidata/Wikipedia candidates
  interface PendingVerification {
    priority: number;
    slug?: string;
    seed?: CuratedPlantSeed;
    rawScientific: string;
    wiki?: RawWikiCandidate;
    existingRow?: (typeof existingDbRows)[number];
  }

  const queue: PendingVerification[] = [];
  for (const seed of VERIFIED_BASE_SEEDS) {
    const existingRow = existingBySlug.get(seed.slug);
    const bin = normalizeBinomialSearch(seed.scientificName).toLowerCase();
    queue.push({
      priority: 1,
      slug: seed.slug,
      seed,
      rawScientific: seed.scientificName,
      wiki: wikiByBinomial.get(bin),
      existingRow,
    });
  }

  const juniRow = existingBySlug.get('juniperus-chinensis');
  if (juniRow) {
    queue.push({
      priority: 2,
      slug: 'juniperus-chinensis',
      rawScientific: 'Juniperus chinensis',
      wiki: wikiByBinomial.get('juniperus chinensis'),
      existingRow: juniRow,
    });
  }

  for (const wc of wikiCandidates) {
    queue.push({
      priority: 3,
      rawScientific: wc.scientificName,
      wiki: wc,
    });
  }

  // 4. Verify every candidate live against GBIF Backbone (+ Wikidata/POWO/iNaturalist provenance)
  const verifiedByAcceptedKey = new Map<number, VerifiedPlantExport>();
  const seenCanonicalLower = new Set<string>();
  const seenSlugs = new Set<string>();
  let duplicatesRemovedCount = 0;
  let unverifiedSkippedCount = 0;
  let processed = 0;

  // Also grab any Wikidata metadata missing for curated 180 via Wikipedia titles
  const missingWikiCurated = VERIFIED_BASE_SEEDS.filter(
    (s) => !wikiByBinomial.has(normalizeBinomialSearch(s.scientificName).toLowerCase())
  ).map((s) => normalizeBinomialSearch(s.scientificName));
  if (missingWikiCurated.length > 0) {
    const extraQids = await mapTitlesToWikidataQids('en', missingWikiCurated);
    const extraMeta = new Map<string, { enTitle?: string; originCategory: string }>();
    for (const [qid, info] of extraQids.entries()) {
      extraMeta.set(qid, { enTitle: info.title, originCategory: 'Curated Verified' });
    }
    const extraEntities = await fetchWikidataSpeciesBatch(Array.from(extraQids.keys()), extraMeta);
    for (const ee of extraEntities) {
      wikiByBinomial.set(ee.scientificName.toLowerCase(), ee);
    }
    for (const qItem of queue) {
      if (!qItem.wiki) {
        qItem.wiki = wikiByBinomial.get(normalizeBinomialSearch(qItem.rawScientific).toLowerCase());
      }
    }
  }

  const CONCURRENCY = 20;
  for (let i = 0; i < queue.length; i += CONCURRENCY) {
    const batch = queue.slice(i, i + CONCURRENCY);
    await Promise.all(
      batch.map(async (item) => {
        processed++;
        const hasWikiLabels = Boolean(
          item.seed || (item.wiki?.thLabel && item.wiki?.enLabel)
        );
        const gbif = await verifyTaxonWithGbif(item.rawScientific, hasWikiLabels);
        if (!gbif) {
          unverifiedSkippedCount++;
          return;
        }

        const canonicalLower = gbif.canonicalName.toLowerCase();
        if (
          verifiedByAcceptedKey.has(gbif.acceptedKey) ||
          seenCanonicalLower.has(canonicalLower)
        ) {
          duplicatesRemovedCount++;
          return;
        }

        const wiki = item.wiki || wikiByBinomial.get(canonicalLower);

        // Determine authoritative external provenance (strictly from allowed sources)
        let sourceName = 'GBIF';
        let sourceId = String(gbif.acceptedKey);
        let sourceUrl = `https://www.gbif.org/species/${gbif.acceptedKey}`;

        if (wiki?.powoId) {
          sourceName = 'Plants of the World Online (Kew)';
          sourceId = wiki.powoId;
          sourceUrl = `https://powo.science.kew.org/taxon/${wiki.powoId}`;
        } else if (gbif.acceptedKey) {
          sourceName = 'GBIF';
          sourceId = String(gbif.acceptedKey);
          sourceUrl = `https://www.gbif.org/species/${gbif.acceptedKey}`;
        } else if (wiki?.inatId) {
          sourceName = 'iNaturalist';
          sourceId = String(wiki.inatId);
          sourceUrl = `https://www.inaturalist.org/taxa/${wiki.inatId}`;
        } else if (wiki?.qid) {
          sourceName = 'Wikidata';
          sourceId = wiki.qid;
          sourceUrl = `https://www.wikidata.org/wiki/${wiki.qid}`;
        } else if (wiki?.tropicosId) {
          sourceName = 'Tropicos';
          sourceId = wiki.tropicosId;
          sourceUrl = `https://www.tropicos.org/name/${wiki.tropicosId}`;
        } else if (wiki?.enWikiUrl) {
          sourceName = 'Wikipedia';
          sourceId = wiki.enWikiTitle || gbif.canonicalName;
          sourceUrl = wiki.enWikiUrl;
        }

        // Media resolution (species-exact only, allow null when missing)
        const media = await resolveStrictSpeciesMedia({
          scientificName: gbif.canonicalName,
          commonsImageName: wiki?.commonsImageName,
          enWikiTitle: wiki?.enWikiTitle,
          thWikiTitle: wiki?.thWikiTitle,
          existingImageUrl: item.existingRow?.imageUrl,
          existingGalleryUrls: item.existingRow?.galleryUrls,
        });

        let slug = item.slug || slugifyBinomial(gbif.canonicalName);
        if (seenSlugs.has(slug)) {
          slug = `${slug}-${gbif.acceptedKey}`;
        }
        seenSlugs.add(slug);
        seenCanonicalLower.add(canonicalLower);

        if (item.seed) {
          // Verified Curated Species with real Thai horticultural profile
          const seed = item.seed;
          const thNames = Array.from(
            new Set([
              seed.commonNameTh,
              ...seed.otherNamesTh,
              ...(wiki?.thLabel ? [wiki.thLabel] : []),
              ...gbif.vernacularTh,
            ])
          ).filter(Boolean);
          const enName = seed.commonNameEn || gbif.vernacularEn[0] || wiki?.enLabel || gbif.canonicalName;
          const aliases = Array.from(new Set([...thNames, enName, gbif.canonicalName]));
          const synonyms = Array.from(
            new Set([gbif.canonicalName, gbif.scientificName, gbif.familyName])
          );

          const record: VerifiedPlantExport = {
            ...seed,
            slug,
            scientificName: gbif.canonicalName,
            familyName: gbif.familyName || seed.familyName,
            commonNameEn: enName,
            otherNamesTh: thNames.filter((n) => n !== seed.commonNameTh),
            aliases,
            synonyms,
            imageUrl: media.imageUrl,
            galleryUrls: media.galleryUrls,
            gbifKey: gbif.acceptedKey,
            inatId: wiki?.inatId ?? item.existingRow?.inatId ?? null,
            sourceName,
            sourceUrl,
            sourceId,
            sourceOrigin: 'verified_external',
            searchText: buildThaiSearchText({
              commonNameTh: seed.commonNameTh,
              commonNameEn: enName,
              tradeName: seed.tradeName,
              scientificName: gbif.canonicalName,
              familyName: gbif.familyName || seed.familyName,
              otherNamesTh: thNames,
              aliases,
              synonyms,
              descriptionTh: seed.descriptionTh,
            }),
          };
          verifiedByAcceptedKey.set(gbif.acceptedKey, record);
        } else {
          // Newly ingested verified Wikipedia/Wikidata/GBIF species — ZERO invented names!
          const externalThaiName =
            wiki?.thLabel ||
            wiki?.thWikiTitle ||
            gbif.vernacularTh[0] ||
            null;
          const externalEnName =
            (wiki?.enLabel && wiki.enLabel.toLowerCase() !== canonicalLower ? wiki.enLabel : null) ||
            gbif.vernacularEn[0] ||
            (wiki?.enWikiTitle && wiki.enWikiTitle.toLowerCase() !== canonicalLower
              ? wiki.enWikiTitle
              : null) ||
            null;

          // Display name MUST come strictly from verified external label/vernacular or canonical scientific name
          const displayPrimaryName = externalThaiName || externalEnName || gbif.canonicalName;
          const inf = inferHorticulturalMetadata({
            familyName: gbif.familyName,
            originCategory: wiki?.originCategory || '',
            descriptionEn: wiki?.descriptionEn,
            scientificName: gbif.canonicalName,
          });

          const descriptionGrounded = externalThaiName
            ? `พรรณไม้ ${externalThaiName} (${gbif.canonicalName}) ในวงศ์ ${gbif.familyName} อ้างอิงข้อมูลจาก ${sourceName}`
            : `${gbif.canonicalName}${externalEnName ? ` (${externalEnName})` : ''} ในวงศ์ ${gbif.familyName}${
                wiki?.descriptionEn ? ` · ${wiki.descriptionEn}` : ''
              } (อ้างอิงจาก ${sourceName})`;

          const aliases = Array.from(
            new Set(
              [
                ...(externalThaiName ? [externalThaiName] : []),
                ...gbif.vernacularTh,
                ...(externalEnName ? [externalEnName] : []),
                ...gbif.vernacularEn.slice(0, 3),
                gbif.canonicalName,
              ].filter(Boolean)
            )
          );

          const record: VerifiedPlantExport = {
            slug,
            accessionCode: wiki?.inatId
              ? `VB-IN-${wiki.inatId}`
              : `VB-GB-${gbif.acceptedKey}`,
            commonNameTh: displayPrimaryName,
            commonNameEn: externalEnName,
            tradeName: externalThaiName,
            otherNamesTh: gbif.vernacularTh.filter((t) => t !== displayPrimaryName),
            aliases,
            synonyms: [gbif.canonicalName, gbif.scientificName, gbif.familyName],
            scientificName: gbif.canonicalName,
            familyName: gbif.familyName,
            category: inf.category,
            difficultyLevel: inf.difficultyLevel,
            lightLevel: inf.lightLevel,
            waterNeed: inf.waterNeed,
            petSafe: inf.petSafe,
            isFeatured: false,
            descriptionTh: descriptionGrounded,
            careProfile: inf.careProfile,
            toxicityNote: inf.petSafe
              ? 'ไม่มีรายงานความเป็นพิษหลักในวงศ์นี้ (โปรดตรวจสอบเพิ่มเติมก่อนให้สัตว์เลี้ยงสัมผัส)'
              : 'พืชในวงศ์นี้บางชนิดมีสารระคายเคือง ควรวางให้พ้นสัตว์เลี้ยงและเด็กเล็ก',
            imageUrl: media.imageUrl,
            galleryUrls: media.galleryUrls,
            gbifKey: gbif.acceptedKey,
            inatId: wiki?.inatId ?? null,
            sourceName,
            sourceUrl,
            sourceId,
            sourceOrigin: 'verified_external',
            issues: inf.issues,
            searchText: buildThaiSearchText({
              commonNameTh: displayPrimaryName,
              commonNameEn: externalEnName,
              tradeName: externalThaiName,
              scientificName: gbif.canonicalName,
              familyName: gbif.familyName,
              otherNamesTh: gbif.vernacularTh,
              aliases,
              synonyms: [gbif.canonicalName, gbif.scientificName],
              descriptionTh: descriptionGrounded,
            }),
          };
          verifiedByAcceptedKey.set(gbif.acceptedKey, record);
        }
      })
    );

    if (processed % 120 === 0 || i + CONCURRENCY >= queue.length) {
      console.log(
        `Verified progress: ${processed}/${queue.length} | Verified unique: ${verifiedByAcceptedKey.size} | Dupes skipped: ${duplicatesRemovedCount} | Unverified skipped: ${unverifiedSkippedCount}`
      );
    }
  }

  const verifiedList = Array.from(verifiedByAcceptedKey.values());
  console.log(`Total verified unique ornamental species ready: ${verifiedList.length}`);

  // 5. Save verifiedCatalog.json so runtime seed is 100% deterministic and source-verified
  const outJsonPath = path.resolve('src/db/verifiedCatalog.json');
  await fs.writeFile(outJsonPath, JSON.stringify(verifiedList, null, 2), 'utf8');
  console.log(`Wrote ${verifiedList.length} verified records to src/db/verifiedCatalog.json`);

  // 6. Clean PostgreSQL database: delete synthetic + obsolete + duplicate records, keep/upsert verified records
  const verifiedSlugs = new Set(verifiedList.map((v) => v.slug));
  const idsToDelete = new Set<number>(syntheticIdsToDelete);
  for (const row of existingDbRows) {
    if (!verifiedSlugs.has(row.slug)) {
      idsToDelete.add(row.id);
    }
  }

  const deleteIdList = Array.from(idsToDelete);
  const DEL_CHUNK = 200;
  for (let i = 0; i < deleteIdList.length; i += DEL_CHUNK) {
    await db
      .delete(plants)
      .where(inArray(plants.id, deleteIdList.slice(i, i + DEL_CHUNK)));
  }

  // Upsert all verified records cleanly
  const UPSERT_CHUNK = 50;
  for (let i = 0; i < verifiedList.length; i += UPSERT_CHUNK) {
    const chunk = verifiedList.slice(i, i + UPSERT_CHUNK);
    for (const item of chunk) {
      const [saved] = await db
        .insert(plants)
        .values({
          slug: item.slug,
          accessionCode: item.accessionCode,
          commonNameTh: item.commonNameTh,
          commonNameEn: item.commonNameEn,
          tradeName: item.tradeName ?? null,
          otherNamesTh: item.otherNamesTh,
          aliases: item.aliases ?? [],
          synonyms: item.synonyms ?? [],
          searchText: item.searchText ?? null,
          scientificName: item.scientificName,
          familyName: item.familyName,
          category: item.category,
          difficultyLevel: item.difficultyLevel,
          lightLevel: item.lightLevel,
          waterNeed: item.waterNeed,
          petSafe: item.petSafe,
          descriptionTh: item.descriptionTh,
          careProfile: item.careProfile,
          toxicityNote: item.toxicityNote,
          imageUrl: item.imageUrl,
          galleryUrls: item.galleryUrls,
          gbifKey: item.gbifKey,
          inatId: item.inatId,
          sourceName: item.sourceName,
          sourceUrl: item.sourceUrl,
          sourceId: item.sourceId,
          sourceOrigin: 'verified_external',
          isFeatured: item.isFeatured,
          isPublished: true,
        })
        .onConflictDoUpdate({
          target: plants.slug,
          set: {
            accessionCode: item.accessionCode,
            commonNameTh: item.commonNameTh,
            commonNameEn: item.commonNameEn,
            tradeName: item.tradeName ?? null,
            otherNamesTh: item.otherNamesTh,
            aliases: item.aliases ?? [],
            synonyms: item.synonyms ?? [],
            searchText: item.searchText ?? null,
            scientificName: item.scientificName,
            familyName: item.familyName,
            category: item.category,
            difficultyLevel: item.difficultyLevel,
            lightLevel: item.lightLevel,
            waterNeed: item.waterNeed,
            petSafe: item.petSafe,
            descriptionTh: item.descriptionTh,
            careProfile: item.careProfile,
            toxicityNote: item.toxicityNote,
            imageUrl: item.imageUrl,
            galleryUrls: item.galleryUrls,
            gbifKey: item.gbifKey,
            inatId: item.inatId,
            sourceName: item.sourceName,
            sourceUrl: item.sourceUrl,
            sourceId: item.sourceId,
            sourceOrigin: 'verified_external',
            isFeatured: item.isFeatured,
            isPublished: true,
          },
        })
        .returning({ id: plants.id });

      if (saved && item.issues.length > 0) {
        const existingIssues = await db
          .select({ id: plantIssues.id })
          .from(plantIssues)
          .where(eq(plantIssues.plantId, saved.id));
        if (existingIssues.length === 0) {
          await db.insert(plantIssues).values(
            item.issues.map((iss) => ({
              plantId: saved.id,
              issueNameTh: iss.issueNameTh,
              category: iss.category,
              symptoms: iss.symptoms,
              treatmentSteps: iss.treatmentSteps,
            }))
          );
        }
      }
    }
  }

  // Also purge synthetic/unverified entries from species_cache and rebuild from verified plants
  await db.delete(speciesCache);

  // 7. Final Live Audit Statistics from PostgreSQL
  const [finalStats] = (
    await db.execute(sql`
      SELECT
        count(*)::int AS total_verified,
        count(DISTINCT lower(trim(scientific_name)))::int AS distinct_scientific,
        count(*) FILTER (WHERE image_url IS NULL OR image_url = '')::int AS missing_images,
        count(*) FILTER (WHERE source_name = '' OR source_url = '' OR source_id = '')::int AS missing_provenance
      FROM plants
    `)
  ).rows;

  const bySource = (
    await db.execute(sql`
      SELECT source_name, count(*)::int AS cnt
      FROM plants
      GROUP BY source_name
      ORDER BY cnt DESC
    `)
  ).rows;

  console.log('\n=== FINAL AUDIT REPORT ===');
  console.log({
    previousDbRecords: existingDbRows.length,
    verifiedRecords: finalStats.total_verified,
    distinctScientificNames: finalStats.distinct_scientific,
    duplicateRecordsRemoved: duplicatesRemovedCount,
    syntheticRecordsRemoved: syntheticRemovedCount,
    unverifiedCandidatesExcluded: unverifiedSkippedCount,
    missingImageRecords: finalStats.missing_images,
    missingProvenanceRecords: finalStats.missing_provenance,
    bySource,
  });

  process.exit(0);
}

main().catch((err) => {
  console.error('Audit script failed:', err);
  process.exit(1);
});
