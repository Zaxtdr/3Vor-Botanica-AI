import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import { notInArray, sql } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
import { plantIssues, plants, speciesCache, thaiMarketIndex } from '../src/db/schema.ts';
import { VERIFIED_BASE_SEEDS } from '../src/db/seedCatalog.ts';
import {
  resolveThaiMarketCareProfile,
  THAI_MARKET_SEEDS,
  type ThaiMarketSeed,
} from '../src/db/thaiMarketCatalog.ts';
import { buildThaiSearchText, normalizeThaiSearchToken } from '../src/lib/plantText.ts';
import {
  fetchINatScoredPhotos,
  fetchWikipediaLeadMedia,
  normalizeBinomialSearch,
  scoreMediaCandidate,
  type ResolvedMediaItem,
} from '../src/services/plantMedia.service.ts';
import { ensureSpeciesCacheWarmed } from '../src/services/plantScanner.service.ts';
import type {
  DifficultyLevel,
  LightLevel,
  PlantCareProfile,
  PlantCategory,
  WaterNeed,
} from '../src/types/botanica.ts';

const UA = '3VorBotanicaAI/1.0 (https://github.com/3vor-botanica; contact: ryojung2558@gmail.com)';

interface VerifiedCatalogRecord {
  slug: string;
  accessionCode: string;
  commonNameTh: string;
  commonNameEn: string | null;
  tradeName?: string | null;
  otherNamesTh: string[];
  marketNames?: string[];
  nurseryNames?: string[];
  aliases?: string[];
  synonyms?: string[];
  searchText?: string;
  scientificName: string;
  familyName: string;
  category: PlantCategory;
  difficultyLevel: DifficultyLevel;
  lightLevel: LightLevel;
  waterNeed: WaterNeed;
  petSafe: boolean;
  isFeatured: boolean;
  isThaiMarket?: boolean;
  thaiMarketRank?: number;
  marketSegment?: string;
  descriptionTh: string;
  careProfile: PlantCareProfile;
  toxicityNote: string | null;
  imageUrl: string | null;
  galleryUrls: Array<{ url: string; source: string; attribution?: string }>;
  gbifKey: number | null;
  inatId: number | null;
  sourceName: string;
  sourceUrl: string;
  sourceId: string;
  sourceOrigin: string;
  issues: Array<{
    issueNameTh: string;
    category: 'pest' | 'fungal' | 'bacterial' | 'environment';
    symptoms: string[];
    treatmentSteps: string[];
  }>;
}

interface WikiThaiCandidate {
  qid: string;
  scientificName: string;
  thWikiTitle?: string;
  enWikiTitle?: string;
  thLabel?: string;
  enLabel?: string;
  thVernaculars: string[];
  thRedirects: string[];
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

function uniqueStrings(list: Array<string | null | undefined>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const clean = raw?.trim();
    if (!clean) continue;
    const key = normalizeThaiSearchToken(clean);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

function containsThai(text: string | undefined | null): boolean {
  return Boolean(text && /[\u0E00-\u0E7F]/.test(text));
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
        await sleep(700 * (attempt + 1));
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

async function fetchThaiWikiCategoryPages(
  categoryTitle: string,
  includeSubcats = true
): Promise<Array<{ title: string; originCategory: string }>> {
  const out: Array<{ title: string; originCategory: string }> = [];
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
      }>(`https://th.wikipedia.org/w/api.php?${params.toString()}`);

      if (!data?.query?.categorymembers) break;
      for (const m of data.query.categorymembers) {
        if (!m.title) continue;
        if (m.ns === 14 && includeSubcats && depth === 0) {
          if (!/(บทความ|โครง|รายชื่อ|นักพฤกษศาสตร์)/i.test(m.title)) {
            await sleep(100);
            await pullCat(m.title, 1);
          }
        } else if (m.ns === 0) {
          if (!/^(รายชื่อ|หมวดหมู่|ดัชนี)/.test(m.title)) {
            out.push({ title: m.title, originCategory: categoryTitle });
          }
        }
      }
      cmcontinue = data.continue?.cmcontinue;
      if (!cmcontinue) break;
      await sleep(120);
    }
  }

  await pullCat(categoryTitle, 0);
  return out;
}

async function mapThaiTitlesToQidsAndRedirects(
  titles: string[]
): Promise<Map<string, { qid: string; title: string; redirects: string[] }>> {
  const map = new Map<string, { qid: string; title: string; redirects: string[] }>();
  const BATCH = 40;

  for (let i = 0; i < titles.length; i += BATCH) {
    const chunk = titles.slice(i, i + BATCH);
    const params = new URLSearchParams({
      action: 'query',
      prop: 'pageprops|redirects',
      ppprop: 'wikibase_item',
      rdlimit: 'max',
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
            redirects?: Array<{ title?: string }>;
          }
        >;
      };
    }>(`https://th.wikipedia.org/w/api.php?${params.toString()}`);

    for (const page of Object.values(data?.query?.pages || {})) {
      const qid = page.pageprops?.wikibase_item;
      if (qid && page.title && /^Q\d+$/.test(qid)) {
        const redirects = (page.redirects || [])
          .map((r) => r.title || '')
          .filter((t) => containsThai(t) && !/^(รายชื่อ|วงศ์)/.test(t));
        map.set(qid, { qid, title: page.title, redirects });
      }
    }
    await sleep(100);
  }
  return map;
}

async function mapEnTitlesToQids(titles: string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>();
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
      query?: { pages?: Record<string, { title?: string; pageprops?: { wikibase_item?: string } }> };
    }>(`https://en.wikipedia.org/w/api.php?${params.toString()}`);

    for (const page of Object.values(data?.query?.pages || {})) {
      const qid = page.pageprops?.wikibase_item;
      if (qid && page.title && /^Q\d+$/.test(qid)) {
        map.set(qid, page.title);
      }
    }
    await sleep(100);
  }
  return map;
}

function getClaimString(
  claims: Record<string, Array<{ mainsnak?: { datavalue?: { value?: unknown } } }>> | undefined,
  prop: string
): string | undefined {
  const first = claims?.[prop]?.[0]?.mainsnak?.datavalue?.value;
  return typeof first === 'string' ? first.trim() : undefined;
}

function getClaimEntityId(
  claims: Record<string, Array<{ mainsnak?: { datavalue?: { value?: unknown } } }>> | undefined,
  prop: string
): string | undefined {
  const val = claims?.[prop]?.[0]?.mainsnak?.datavalue?.value as { id?: string } | undefined;
  return val?.id;
}

function getClaimThaiVernaculars(
  claims: Record<string, Array<{ mainsnak?: { datavalue?: { value?: unknown } } }>> | undefined
): string[] {
  const out: string[] = [];
  for (const st of claims?.['P1843'] || []) {
    const val = st?.mainsnak?.datavalue?.value as { text?: string; language?: string } | undefined;
    if (val?.language === 'th' && val?.text) {
      out.push(val.text.trim());
    }
  }
  return out;
}

async function fetchWikidataSpecies(
  qids: string[],
  metaByQid: Map<string, { thTitle?: string; enTitle?: string; redirects?: string[]; originCategory: string }>
): Promise<WikiThaiCandidate[]> {
  const out: WikiThaiCandidate[] = [];
  const BATCH = 50;

  for (let i = 0; i < qids.length; i += BATCH) {
    const chunk = qids.slice(i, i + BATCH);
    const params = new URLSearchParams({
      action: 'wbgetentities',
      ids: chunk.join('|'),
      props: 'labels|aliases|claims|sitelinks',
      languages: 'th|en',
      format: 'json',
    });

    const data = await fetchJsonWithRetry<{
      entities?: Record<
        string,
        {
          id?: string;
          labels?: Record<string, { value?: string }>;
          aliases?: Record<string, Array<{ value?: string }>>;
          sitelinks?: Record<string, { title?: string }>;
          claims?: Record<string, Array<{ mainsnak?: { datavalue?: { value?: unknown } } }>>;
        }
      >;
    }>(`https://www.wikidata.org/w/api.php?${params.toString()}`);

    for (const ent of Object.values(data?.entities || {})) {
      if (!ent.id) continue;
      const taxonName = getClaimString(ent.claims, 'P225');
      if (!taxonName) continue;

      const rankId = getClaimEntityId(ent.claims, 'P105');
      const isSpeciesRank =
        rankId === 'Q7432' ||
        rankId === 'Q68947' ||
        rankId === 'Q767728' ||
        (!rankId && /^[A-Z][a-z]+ [a-z-]+$/.test(taxonName));
      if (!isSpeciesRank) continue;

      const binomial = normalizeBinomialSearch(taxonName);
      if (!binomial || binomial.split(' ').length < 2) continue;

      const meta = metaByQid.get(ent.id);
      const thWikiTitle = ent.sitelinks?.thwiki?.title || meta?.thTitle;
      const enWikiTitle = ent.sitelinks?.enwiki?.title || meta?.enTitle;
      const thLabel = ent.labels?.th?.value;
      const thAliases = (ent.aliases?.th || []).map((a) => a.value || '').filter(Boolean);
      const p1843Th = getClaimThaiVernaculars(ent.claims);

      const gbifRaw = getClaimString(ent.claims, 'P846');
      const inatRaw = getClaimString(ent.claims, 'P3151');
      const powoId = getClaimString(ent.claims, 'P5037');
      const tropicosId = getClaimString(ent.claims, 'P960');
      const commonsImageName = getClaimString(ent.claims, 'P18');

      out.push({
        qid: ent.id,
        scientificName: binomial,
        thWikiTitle,
        enWikiTitle,
        thLabel: containsThai(thLabel) ? thLabel : undefined,
        enLabel: ent.labels?.en?.value,
        thVernaculars: uniqueStrings([thLabel, thWikiTitle, ...p1843Th, ...thAliases]),
        thRedirects: uniqueStrings(meta?.redirects || []),
        powoId,
        gbifId: gbifRaw && /^\d+$/.test(gbifRaw) ? Number(gbifRaw) : undefined,
        inatId: inatRaw && /^\d+$/.test(inatRaw) ? Number(inatRaw) : undefined,
        tropicosId,
        commonsImageName,
        originCategory: meta?.originCategory || 'th.wikipedia.org',
      });
    }
    await sleep(100);
  }
  return out;
}

interface VerifiedGbifMatch {
  acceptedKey: number;
  canonicalName: string;
  scientificName: string;
  familyName: string;
  vernacularTh: string[];
  vernacularEn: string[];
}

async function verifyTaxonWithGbif(rawScientific: string): Promise<VerifiedGbifMatch | null> {
  const binomial = normalizeBinomialSearch(rawScientific);
  if (!binomial || binomial.split(' ').length < 2) return null;

  const matchUrl = `https://api.gbif.org/v1/species/match?name=${encodeURIComponent(
    binomial
  )}&kingdom=Plantae&strict=false`;

  const match = await fetchJsonWithRetry<{
    usageKey?: number;
    acceptedUsageKey?: number;
    scientificName?: string;
    canonicalName?: string;
    family?: string;
    rank?: string;
    status?: string;
    matchType?: string;
    kingdom?: string;
    confidence?: number;
  }>(matchUrl);

  if (!match || match.matchType === 'NONE') return null;
  if (match.kingdom && match.kingdom !== 'Plantae') return null;
  if (match.rank && !['SPECIES', 'SUBSPECIES', 'VARIETY', 'FORM'].includes(match.rank)) {
    return null;
  }
  if ((match.confidence ?? 0) < 82) return null;

  let acceptedKey = match.acceptedUsageKey || match.usageKey;
  let canonicalName = normalizeBinomialSearch(match.canonicalName || binomial);
  let scientificName = match.scientificName || canonicalName;
  let familyName = match.family || 'Plantae';

  if (match.acceptedUsageKey && match.acceptedUsageKey !== match.usageKey) {
    const acceptedDetail = await fetchJsonWithRetry<{
      key?: number;
      canonicalName?: string;
      scientificName?: string;
      family?: string;
      kingdom?: string;
    }>(`https://api.gbif.org/v1/species/${match.acceptedUsageKey}`);
    if (acceptedDetail?.key && (!acceptedDetail.kingdom || acceptedDetail.kingdom === 'Plantae')) {
      acceptedKey = acceptedDetail.key;
      canonicalName = normalizeBinomialSearch(acceptedDetail.canonicalName || canonicalName);
      scientificName = acceptedDetail.scientificName || scientificName;
      familyName = acceptedDetail.family || familyName;
    }
  }

  if (!acceptedKey || !canonicalName || canonicalName.split(' ').length < 2) return null;

  const vernRes = await fetchJsonWithRetry<{
    results?: Array<{ vernacularName?: string; language?: string }>;
  }>(`https://api.gbif.org/v1/species/${acceptedKey}/vernacularNames?limit=40`);

  const vernacularTh: string[] = [];
  const vernacularEn: string[] = [];
  for (const v of vernRes?.results || []) {
    const vn = v.vernacularName?.trim();
    if (!vn) continue;
    if (v.language === 'tha' || v.language === 'th' || containsThai(vn)) {
      if (!vernacularTh.includes(vn)) vernacularTh.push(vn);
    } else if (v.language === 'eng' || v.language === 'en') {
      if (!vernacularEn.includes(vn)) vernacularEn.push(vn);
    }
  }

  return {
    acceptedKey,
    canonicalName,
    scientificName,
    familyName,
    vernacularTh,
    vernacularEn,
  };
}

async function resolveStrictSpeciesMedia(params: {
  scientificName: string;
  commonsImageName?: string;
  existingImageUrl?: string | null;
  existingGalleryUrls?: Array<{ url: string; source: string; attribution?: string }>;
}): Promise<{
  imageUrl: string | null;
  galleryUrls: Array<{ url: string; source: string; attribution?: string }>;
}> {
  if (
    params.existingImageUrl &&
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

  if (params.commonsImageName) {
    const fileUrl = `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(
      params.commonsImageName.replace(/ /g, '_')
    )}?width=1000`;
    const score = scoreMediaCandidate({
      url: fileUrl,
      tier: 'commons_standard',
      targetScientificName: params.scientificName,
      titleOrContext: params.commonsImageName,
      attribution: 'Wikimedia Commons (Wikidata P18)',
    });
    if (score >= 55) {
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

  const pool: ResolvedMediaItem[] = [];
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

function inferCategoryFromThaiOrigin(originCategory: string, binomial: string): {
  category: PlantCategory;
  lightLevel: LightLevel;
  waterNeed: WaterNeed;
  difficultyLevel: DifficultyLevel;
  petSafe: boolean;
  marketSegment: string;
} {
  const ctx = `${originCategory} ${binomial}`.toLowerCase();
  if (/กระบองเพชร|cactus|succulent|euphorbia|adenium|agave|aloe/.test(ctx)) {
    return {
      category: 'succulent',
      lightLevel: 'full_sun',
      waterNeed: 'low',
      difficultyLevel: 'easy',
      petSafe: false,
      marketSegment: 'แคคตัสและไม้อวบน้ำ',
    };
  }
  if (/ไม้มงคล|auspicious|ว่าน/.test(ctx)) {
    return {
      category: 'auspicious',
      lightLevel: 'bright_indirect',
      waterNeed: 'medium',
      difficultyLevel: 'easy',
      petSafe: true,
      marketSegment: 'ไม้มงคลไทย',
    };
  }
  if (/ไม้ดอก|กล้วยไม้|orchid|hibiscus|ixora|plumeria|bougainvillea|rosa|jasminum/.test(ctx)) {
    return {
      category: 'flowering',
      lightLevel: 'full_sun',
      waterNeed: 'medium',
      difficultyLevel: 'easy',
      petSafe: true,
      marketSegment: 'ไม้ดอกและไม้เลื้อยไทย',
    };
  }
  if (/ไม้น้ำ|บัว|lotus|nymphaea|nelumbo/.test(ctx)) {
    return {
      category: 'flowering',
      lightLevel: 'full_sun',
      waterNeed: 'high',
      difficultyLevel: 'easy',
      petSafe: true,
      marketSegment: 'ไม้น้ำและสวนน้ำ',
    };
  }
  if (/เฟิร์น|fern|ปาล์ม|palm|ไม้คลุมดิน/.test(ctx)) {
    return {
      category: 'foliage',
      lightLevel: 'indirect',
      waterNeed: 'medium',
      difficultyLevel: 'easy',
      petSafe: true,
      marketSegment: 'ไม้ใบ เฟิร์น และปาล์ม',
    };
  }
  return {
    category: 'foliage',
    lightLevel: 'bright_indirect',
    waterNeed: 'medium',
    difficultyLevel: 'easy',
    petSafe: true,
    marketSegment: 'ไม้ประดับและไม้ยืนต้นไทย',
  };
}

async function main() {
  console.log('=== 3Vor Botanica AI: Thai Market First Index Ingestion ===');

  const catalogPath = path.resolve(process.cwd(), 'src/db/verifiedCatalog.json');
  const existingCatalog = JSON.parse(
    await fs.readFile(catalogPath, 'utf8')
  ) as VerifiedCatalogRecord[];

  const byCanonical = new Map<string, VerifiedCatalogRecord>();
  const byGbifKey = new Map<number, VerifiedCatalogRecord>();
  const slugSet = new Set<string>();

  for (const item of existingCatalog) {
    const key = normalizeBinomialSearch(item.scientificName).toLowerCase();
    item.marketNames = item.marketNames || [];
    item.nurseryNames = item.nurseryNames || [];
    item.isThaiMarket = Boolean(item.isThaiMarket);
    item.thaiMarketRank = item.thaiMarketRank ?? 0;
    byCanonical.set(key, item);
    if (item.gbifKey) byGbifKey.set(item.gbifKey, item);
    slugSet.add(item.slug);
  }

  console.log(`Loaded existing verified catalog: ${existingCatalog.length} species`);

  // Mark all curated 180 Thai plants as verified Thai Market entries with market/nursery aliases
  const baseSlugSet = new Set(VERIFIED_BASE_SEEDS.map((s) => s.slug));
  for (const rec of existingCatalog) {
    if (baseSlugSet.has(rec.slug) || rec.slug === 'juniperus-chinensis') {
      rec.isThaiMarket = true;
      rec.thaiMarketRank = Math.max(rec.thaiMarketRank ?? 0, rec.isFeatured ? 970 : 860);
      rec.marketNames = uniqueStrings([
        ...(rec.marketNames || []),
        rec.tradeName,
        rec.commonNameTh,
        ...(rec.otherNamesTh || []).slice(0, 2),
      ]);
      rec.nurseryNames = uniqueStrings([
        ...(rec.nurseryNames || []),
        ...(rec.aliases || []).filter((a) => containsThai(a)).slice(0, 3),
      ]);
      rec.marketSegment = rec.marketSegment || 'ไม้กระถางและไม้สะสมยอดนิยม';
      rec.searchText = buildThaiSearchText(rec);
    }
  }

  // Step 1: Lookup Wikidata metadata for all THAI_MARKET_SEEDS
  const marketBinomials = uniqueStrings(THAI_MARKET_SEEDS.map((s) => s.scientificName));
  const marketQids = await mapEnTitlesToQids(marketBinomials);
  const marketWikiMeta = new Map<string, { enTitle?: string; originCategory: string }>();
  for (const [qid, enTitle] of marketQids.entries()) {
    marketWikiMeta.set(qid, { enTitle, originCategory: 'Thai Market Seed' });
  }
  const marketWikiEntities = await fetchWikidataSpecies(Array.from(marketQids.keys()), marketWikiMeta);
  const wikiByCanonical = new Map<string, WikiThaiCandidate>();
  for (const ent of marketWikiEntities) {
    wikiByCanonical.set(ent.scientificName.toLowerCase(), ent);
  }

  // Step 2: Verify and merge/add every THAI_MARKET_SEEDS entry
  let marketMergedCount = 0;
  let marketAddedCount = 0;
  let marketUnverifiedCount = 0;

  async function processThaiMarketSeed(seed: ThaiMarketSeed) {
    const gbif = await verifyTaxonWithGbif(seed.scientificName);
    if (!gbif) {
      marketUnverifiedCount++;
      console.warn(`Could not verify Thai market seed via GBIF: ${seed.scientificName}`);
      return;
    }

    const canonLower = gbif.canonicalName.toLowerCase();
    const wiki =
      wikiByCanonical.get(canonLower) ||
      wikiByCanonical.get(normalizeBinomialSearch(seed.scientificName).toLowerCase());

    const existing = byGbifKey.get(gbif.acceptedKey) || byCanonical.get(canonLower);

    const allOtherTh = uniqueStrings([
      seed.commonNameTh,
      ...seed.otherNamesTh,
      ...(wiki?.thVernaculars || []),
      ...(wiki?.thRedirects || []),
      ...gbif.vernacularTh,
      ...(existing?.otherNamesTh || []),
    ]).filter((n) => normalizeThaiSearchToken(n) !== normalizeThaiSearchToken(seed.commonNameTh));

    const allMarketNames = uniqueStrings([
      ...(seed.marketNames || []),
      ...(existing?.marketNames || []),
      existing?.tradeName,
    ]);
    const allNurseryNames = uniqueStrings([
      ...(seed.nurseryNames || []),
      ...(existing?.nurseryNames || []),
    ]);
    const allAliases = uniqueStrings([
      seed.commonNameTh,
      ...allOtherTh,
      ...allMarketNames,
      ...allNurseryNames,
      ...seed.aliases,
      ...(existing?.aliases || []),
      seed.commonNameEn,
      gbif.canonicalName,
    ]);
    const allSynonyms = uniqueStrings([
      ...(existing?.synonyms || []),
      gbif.canonicalName,
      gbif.scientificName,
      seed.scientificName,
      gbif.familyName,
    ]);

    let sourceName = existing?.sourceName || 'GBIF';
    let sourceId = existing?.sourceId || String(gbif.acceptedKey);
    let sourceUrl = existing?.sourceUrl || `https://www.gbif.org/species/${gbif.acceptedKey}`;
    if (wiki?.powoId) {
      sourceName = 'Plants of the World Online (Kew)';
      sourceId = wiki.powoId;
      sourceUrl = `https://powo.science.kew.org/taxon/${wiki.powoId}`;
    }

    if (existing) {
      existing.commonNameTh = seed.commonNameTh;
      existing.commonNameEn = existing.commonNameEn || seed.commonNameEn || gbif.vernacularEn[0] || null;
      existing.tradeName = seed.marketNames[0] || existing.tradeName || seed.commonNameTh;
      existing.otherNamesTh = allOtherTh;
      existing.marketNames = allMarketNames;
      existing.nurseryNames = allNurseryNames;
      existing.aliases = allAliases;
      existing.synonyms = allSynonyms;
      existing.isThaiMarket = true;
      existing.thaiMarketRank = Math.max(existing.thaiMarketRank ?? 0, seed.thaiMarketRank);
      existing.marketSegment = seed.marketSegment;
      existing.isFeatured = existing.isFeatured || seed.isFeatured;
      existing.descriptionTh = seed.descriptionTh;
      existing.careProfile = resolveThaiMarketCareProfile(seed.category, seed.careProfile);
      existing.sourceName = sourceName;
      existing.sourceUrl = sourceUrl;
      existing.sourceId = sourceId;
      existing.gbifKey = gbif.acceptedKey;
      existing.inatId = existing.inatId ?? wiki?.inatId ?? null;
      if (!existing.imageUrl) {
        const media = await resolveStrictSpeciesMedia({
          scientificName: gbif.canonicalName,
          commonsImageName: wiki?.commonsImageName,
        });
        existing.imageUrl = media.imageUrl;
        existing.galleryUrls = media.galleryUrls;
      }
      existing.searchText = buildThaiSearchText(existing);
      marketMergedCount++;
      return;
    }

    // New verified Thai Market species
    const media = await resolveStrictSpeciesMedia({
      scientificName: gbif.canonicalName,
      commonsImageName: wiki?.commonsImageName,
    });

    let slug = slugifyBinomial(gbif.canonicalName);
    if (slugSet.has(slug)) {
      slug = `${slug}-${gbif.acceptedKey}`;
    }
    slugSet.add(slug);

    const careProfile = resolveThaiMarketCareProfile(seed.category, seed.careProfile);
    const created: VerifiedCatalogRecord = {
      slug,
      accessionCode: `VB-TH-${gbif.acceptedKey}`,
      commonNameTh: seed.commonNameTh,
      commonNameEn: seed.commonNameEn || gbif.vernacularEn[0] || wiki?.enLabel || null,
      tradeName: seed.marketNames[0] || seed.commonNameTh,
      otherNamesTh: allOtherTh,
      marketNames: allMarketNames,
      nurseryNames: allNurseryNames,
      aliases: allAliases,
      synonyms: allSynonyms,
      scientificName: gbif.canonicalName,
      familyName: gbif.familyName,
      category: seed.category,
      difficultyLevel: seed.difficultyLevel,
      lightLevel: seed.lightLevel,
      waterNeed: seed.waterNeed,
      petSafe: seed.petSafe,
      isFeatured: seed.isFeatured,
      isThaiMarket: true,
      thaiMarketRank: seed.thaiMarketRank,
      marketSegment: seed.marketSegment,
      descriptionTh: seed.descriptionTh,
      careProfile,
      toxicityNote: seed.petSafe
        ? 'ปลอดภัยต่อสัตว์เลี้ยงเมื่อปลูกประดับทั่วไป (ควรสังเกตอาการหากสัตว์เลี้ยงเคี้ยวใบปริมาณมาก)'
        : 'พืชชนิดนี้มีน้ำยางหรือสารระคายเคือง ควรวางให้พ้นสัตว์เลี้ยงและเด็กเล็ก',
      imageUrl: media.imageUrl,
      galleryUrls: media.galleryUrls,
      gbifKey: gbif.acceptedKey,
      inatId: wiki?.inatId ?? null,
      sourceName,
      sourceUrl,
      sourceId,
      sourceOrigin: 'verified_external',
      issues: [
        {
          issueNameTh: 'เพลี้ยแป้งและเพลี้ยหอย',
          category: 'pest',
          symptoms: ['พบคราบขาวหรือจุดเกาะตามซอกใบและยอดอ่อน', 'ใบหงิกงอหรือโตช้าลง'],
          treatmentSteps: [
            'ฉีดพ่นน้ำเปล่าแรงๆ ล้างตัวเพลี้ยออกก่อนในเบื้องต้น',
            'ใช้น้ำส้มควันไม้หรือไวท์ออยล์ผสมน้ำฉีดพ่นใต้ใบทุก 5-7 วัน',
          ],
        },
        {
          issueNameTh: 'โรครากเน่าโคนเน่าจากน้ำขัง',
          category: 'fungal',
          symptoms: ['ใบเหลืองร่วงผิดปกติทั้งที่ดินยังแฉะ', 'โคนต้นนิ่มหรือมีกลิ่นอับ'],
          treatmentSteps: [
            'งดรดน้ำชั่วคราวและตรวจรูระบายน้ำก้นกระถางหรือระดับดินแปลง',
            'ใช้เชื้อราไตรโคเดอร์มาราดโคนต้นและเปลี่ยนเครื่องปลูกที่โปร่งขึ้น',
          ],
        },
      ],
    };
    created.searchText = buildThaiSearchText(created);
    byCanonical.set(canonLower, created);
    byGbifKey.set(gbif.acceptedKey, created);
    marketAddedCount++;
  }

  for (let i = 0; i < THAI_MARKET_SEEDS.length; i += 10) {
    await Promise.all(THAI_MARKET_SEEDS.slice(i, i + 10).map(processThaiMarketSeed));
  }
  console.log(
    `THAI_MARKET_SEEDS processed -> Merged: ${marketMergedCount} | Added new verified: ${marketAddedCount} | Unverified: ${marketUnverifiedCount}`
  );

  // Step 3: Harvest Thai Wikipedia ornamental & native Thai plant categories
  const thaiWikiCategories = [
    { cat: 'หมวดหมู่:ไม้ประดับ', subcats: true },
    { cat: 'หมวดหมู่:ไม้ดอกไม้ประดับ', subcats: true },
    { cat: 'หมวดหมู่:ไม้ตัดดอก', subcats: false },
    { cat: 'หมวดหมู่:ไม้มงคล', subcats: true },
    { cat: 'หมวดหมู่:ไม้ยืนต้น', subcats: true },
    { cat: 'หมวดหมู่:ไม้ต้นที่พบในประเทศไทย', subcats: false },
    { cat: 'หมวดหมู่:ไม้พุ่ม', subcats: true },
    { cat: 'หมวดหมู่:ไม้พุ่มรอเลื้อย', subcats: false },
    { cat: 'หมวดหมู่:ไม้เลื้อย', subcats: false },
    { cat: 'หมวดหมู่:ไม้เลื้อยเนื้อแข็ง', subcats: false },
    { cat: 'หมวดหมู่:ไม้ล้มลุก', subcats: false },
    { cat: 'หมวดหมู่:ไม้น้ำ', subcats: false },
    { cat: 'หมวดหมู่:ปาล์ม', subcats: false },
    { cat: 'หมวดหมู่:เฟิร์น', subcats: false },
    { cat: 'หมวดหมู่:กล้วยไม้', subcats: false },
    { cat: 'หมวดหมู่:กระบองเพชร', subcats: false },
    { cat: 'หมวดหมู่:พรรณไม้ในวรรณคดี', subcats: false },
    { cat: 'หมวดหมู่:สมุนไพรไทย', subcats: false },
  ];

  const thPageOrigin = new Map<string, string>();
  for (const c of thaiWikiCategories) {
    const pages = await fetchThaiWikiCategoryPages(c.cat, c.subcats);
    console.log(`Thai Wiki ${c.cat} -> ${pages.length} pages`);
    for (const p of pages) {
      if (!thPageOrigin.has(p.title)) thPageOrigin.set(p.title, p.originCategory);
    }
  }

  const thQidInfo = await mapThaiTitlesToQidsAndRedirects(Array.from(thPageOrigin.keys()));
  const thMetaByQid = new Map<
    string,
    { thTitle?: string; redirects?: string[]; originCategory: string }
  >();
  for (const [qid, info] of thQidInfo.entries()) {
    thMetaByQid.set(qid, {
      thTitle: info.title,
      redirects: info.redirects,
      originCategory: thPageOrigin.get(info.title) || 'th.wikipedia.org',
    });
  }

  const thWikiCandidates = await fetchWikidataSpecies(
    Array.from(thMetaByQid.keys()),
    thMetaByQid
  );
  console.log(`Thai Wikipedia species-rank Wikidata taxa: ${thWikiCandidates.length}`);

  let wikiEnrichedExisting = 0;
  let wikiAddedNew = 0;

  const CONC = 15;
  for (let i = 0; i < thWikiCandidates.length; i += CONC) {
    await Promise.all(
      thWikiCandidates.slice(i, i + CONC).map(async (wc) => {
        const gbif = await verifyTaxonWithGbif(wc.scientificName);
        if (!gbif) return;

        const canonLower = gbif.canonicalName.toLowerCase();
        const existing = byGbifKey.get(gbif.acceptedKey) || byCanonical.get(canonLower);
        const thaiVernaculars = uniqueStrings([
          ...wc.thVernaculars,
          ...wc.thRedirects,
          ...gbif.vernacularTh,
        ]).filter(containsThai);

        if (existing) {
          const prevDisplayIsEnglish = !containsThai(existing.commonNameTh);
          if (prevDisplayIsEnglish && thaiVernaculars[0]) {
            existing.commonNameTh = thaiVernaculars[0];
          }
          existing.otherNamesTh = uniqueStrings([
            ...(existing.otherNamesTh || []),
            ...thaiVernaculars,
          ]).filter((t) => normalizeThaiSearchToken(t) !== normalizeThaiSearchToken(existing.commonNameTh));
          existing.marketNames = uniqueStrings([
            ...(existing.marketNames || []),
            ...thaiVernaculars.slice(0, 3),
          ]);
          existing.aliases = uniqueStrings([
            ...(existing.aliases || []),
            ...thaiVernaculars,
          ]);
          existing.isThaiMarket = true;
          existing.thaiMarketRank = Math.max(existing.thaiMarketRank ?? 0, 740);
          existing.marketSegment = existing.marketSegment || 'พรรณไม้ไทยและไม้ประดับ';
          if (prevDisplayIsEnglish && thaiVernaculars[0]) {
            existing.descriptionTh = `${thaiVernaculars[0]} (${gbif.canonicalName}) ในวงศ์ ${gbif.familyName} พรรณไม้ที่พบและนิยมปลูกในประเทศไทย อ้างอิงข้อมูลจาก ${existing.sourceName}`;
          }
          if (!existing.imageUrl && wc.commonsImageName) {
            const media = await resolveStrictSpeciesMedia({
              scientificName: gbif.canonicalName,
              commonsImageName: wc.commonsImageName,
            });
            existing.imageUrl = media.imageUrl;
            existing.galleryUrls = media.galleryUrls;
          }
          existing.searchText = buildThaiSearchText(existing);
          wikiEnrichedExisting++;
          return;
        }

        // Only add newly discovered Thai Wikipedia taxa if they actually carry a Thai name
        const primaryTh = thaiVernaculars[0];
        if (!primaryTh) return;

        let sourceName = 'GBIF';
        let sourceId = String(gbif.acceptedKey);
        let sourceUrl = `https://www.gbif.org/species/${gbif.acceptedKey}`;
        if (wc.powoId) {
          sourceName = 'Plants of the World Online (Kew)';
          sourceId = wc.powoId;
          sourceUrl = `https://powo.science.kew.org/taxon/${wc.powoId}`;
        } else if (wc.thWikiTitle) {
          sourceName = 'Wikipedia';
          sourceId = wc.thWikiTitle;
          sourceUrl = `https://th.wikipedia.org/wiki/${encodeURIComponent(wc.thWikiTitle)}`;
        }

        const inf = inferCategoryFromThaiOrigin(wc.originCategory, gbif.canonicalName);
        const media = await resolveStrictSpeciesMedia({
          scientificName: gbif.canonicalName,
          commonsImageName: wc.commonsImageName,
        });

        let slug = slugifyBinomial(gbif.canonicalName);
        if (slugSet.has(slug)) {
          slug = `${slug}-${gbif.acceptedKey}`;
        }
        slugSet.add(slug);

        const careProfile = resolveThaiMarketCareProfile(inf.category);
        const rec: VerifiedCatalogRecord = {
          slug,
          accessionCode: `VB-THW-${gbif.acceptedKey}`,
          commonNameTh: primaryTh,
          commonNameEn:
            (wc.enLabel && wc.enLabel.toLowerCase() !== canonLower ? wc.enLabel : null) ||
            gbif.vernacularEn[0] ||
            null,
          tradeName: thaiVernaculars[1] || primaryTh,
          otherNamesTh: thaiVernaculars.slice(1),
          marketNames: thaiVernaculars.slice(0, 3),
          nurseryNames: wc.thRedirects.slice(0, 3),
          aliases: uniqueStrings([...thaiVernaculars, gbif.canonicalName]),
          synonyms: uniqueStrings([gbif.canonicalName, gbif.scientificName, gbif.familyName]),
          scientificName: gbif.canonicalName,
          familyName: gbif.familyName,
          category: inf.category,
          difficultyLevel: inf.difficultyLevel,
          lightLevel: inf.lightLevel,
          waterNeed: inf.waterNeed,
          petSafe: inf.petSafe,
          isFeatured: false,
          isThaiMarket: true,
          thaiMarketRank: 720,
          marketSegment: inf.marketSegment,
          descriptionTh: `${primaryTh} (${gbif.canonicalName}) วงศ์ ${gbif.familyName} อ้างอิงจากสารานุกรมพฤกษศาสตร์ ${sourceName}`,
          careProfile,
          toxicityNote: inf.petSafe
            ? 'ไม่มีรายงานความเป็นพิษรุนแรงทั่วไป (โปรดตรวจสอบก่อนให้สัตว์เลี้ยงสัมผัส)'
            : 'พืชในกลุ่มนี้อาจมีสารระคายเคือง ควรวางให้พ้นสัตว์เลี้ยงและเด็กเล็ก',
          imageUrl: media.imageUrl,
          galleryUrls: media.galleryUrls,
          gbifKey: gbif.acceptedKey,
          inatId: wc.inatId ?? null,
          sourceName,
          sourceUrl,
          sourceId,
          sourceOrigin: 'verified_external',
          issues: [
            {
              issueNameTh: 'ศัตรูพืชและเชื้อราในสภาพอากาศร้อนชื้น',
              category: 'environment',
              symptoms: ['ใบเหลืองหรือมีจุดเชื้อราช่วงฝนตกชุก'],
              treatmentSteps: [
                'ตัดแต่งกิ่งให้โปร่งและวางในจุดที่อากาศถ่ายเทสะดวก',
                'ระวังอย่าให้วัสดุปลูกชื้นแฉะขังน้ำต่อเนื่อง',
              ],
            },
          ],
        };
        rec.searchText = buildThaiSearchText(rec);
        byCanonical.set(canonLower, rec);
        byGbifKey.set(gbif.acceptedKey, rec);
        wikiAddedNew++;
      })
    );
  }

  console.log(
    `Thai Wikipedia harvest -> Enriched existing: ${wikiEnrichedExisting} | Added new verified Thai species: ${wikiAddedNew}`
  );

  // Deduplicate final list cleanly by canonical lowercase
  const finalCatalog = Array.from(byCanonical.values());
  await fs.writeFile(catalogPath, JSON.stringify(finalCatalog, null, 2), 'utf8');
  console.log(`Saved ${finalCatalog.length} verified records to src/db/verifiedCatalog.json`);

  // Step 4: Remove any obsolete rows not in finalCatalog & bulk upsert into Cloud SQL PostgreSQL
  const finalSlugs = finalCatalog.map((c) => c.slug);
  if (finalSlugs.length > 0) {
    await db.delete(plants).where(notInArray(plants.slug, finalSlugs));
  }
  const UPSERT_CHUNK = 50;
  const slugToPlantId = new Map<string, number>();

  for (let i = 0; i < finalCatalog.length; i += UPSERT_CHUNK) {
    const chunk = finalCatalog.slice(i, i + UPSERT_CHUNK);
    const savedRows = await db
      .insert(plants)
      .values(
        chunk.map((item) => ({
          slug: item.slug,
          accessionCode: item.accessionCode,
          commonNameTh: item.commonNameTh,
          commonNameEn: item.commonNameEn,
          tradeName: item.tradeName ?? null,
          otherNamesTh: item.otherNamesTh || [],
          marketNames: item.marketNames || [],
          nurseryNames: item.nurseryNames || [],
          aliases: item.aliases ?? [],
          synonyms: item.synonyms ?? [],
          searchText: item.searchText ?? buildThaiSearchText(item),
          scientificName: item.scientificName,
          familyName: item.familyName,
          category: item.category,
          difficultyLevel: item.difficultyLevel,
          lightLevel: item.lightLevel,
          waterNeed: item.waterNeed,
          petSafe: item.petSafe,
          isThaiMarket: Boolean(item.isThaiMarket),
          thaiMarketRank: item.thaiMarketRank ?? 0,
          descriptionTh: item.descriptionTh,
          careProfile: item.careProfile,
          toxicityNote: item.toxicityNote,
          imageUrl: item.imageUrl,
          galleryUrls: item.galleryUrls || [],
          gbifKey: item.gbifKey,
          inatId: item.inatId,
          sourceName: item.sourceName,
          sourceUrl: item.sourceUrl,
          sourceId: item.sourceId,
          sourceOrigin: 'verified_external',
          isFeatured: item.isFeatured,
          isPublished: true,
        }))
      )
      .onConflictDoUpdate({
        target: plants.slug,
        set: {
          commonNameTh: sql`excluded.common_name_th`,
          commonNameEn: sql`excluded.common_name_en`,
          tradeName: sql`excluded.trade_name`,
          otherNamesTh: sql`excluded.other_names_th`,
          marketNames: sql`excluded.market_names`,
          nurseryNames: sql`excluded.nursery_names`,
          aliases: sql`excluded.aliases`,
          synonyms: sql`excluded.synonyms`,
          searchText: sql`excluded.search_text`,
          scientificName: sql`excluded.scientific_name`,
          familyName: sql`excluded.family_name`,
          category: sql`excluded.category`,
          difficultyLevel: sql`excluded.difficulty_level`,
          lightLevel: sql`excluded.light_level`,
          waterNeed: sql`excluded.water_need`,
          petSafe: sql`excluded.pet_safe`,
          isThaiMarket: sql`excluded.is_thai_market`,
          thaiMarketRank: sql`excluded.thai_market_rank`,
          descriptionTh: sql`excluded.description_th`,
          careProfile: sql`excluded.care_profile`,
          toxicityNote: sql`excluded.toxicity_note`,
          imageUrl: sql`coalesce(excluded.image_url, plants.image_url)`,
          galleryUrls: sql`excluded.gallery_urls`,
          gbifKey: sql`excluded.gbif_key`,
          inatId: sql`excluded.inat_id`,
          sourceName: sql`excluded.source_name`,
          sourceUrl: sql`excluded.source_url`,
          sourceId: sql`excluded.source_id`,
          sourceOrigin: 'verified_external',
          isFeatured: sql`excluded.is_featured`,
          isPublished: true,
        },
      })
      .returning({ id: plants.id, slug: plants.slug });

    for (const row of savedRows) {
      slugToPlantId.set(row.slug, row.id);
    }
  }

  // Insert issues for newly inserted plants lacking issues
  const existingIssuesPlantIds = new Set(
    (await db.select({ plantId: plantIssues.plantId }).from(plantIssues))
      .map((r) => r.plantId)
      .filter((id): id is number => id !== null)
  );
  const newIssues: Array<{
    plantId: number;
    issueNameTh: string;
    category: string;
    symptoms: string[];
    treatmentSteps: string[];
  }> = [];
  for (const item of finalCatalog) {
    const pid = slugToPlantId.get(item.slug);
    if (!pid || existingIssuesPlantIds.has(pid)) continue;
    for (const iss of item.issues || []) {
      newIssues.push({
        plantId: pid,
        issueNameTh: iss.issueNameTh,
        category: iss.category,
        symptoms: iss.symptoms,
        treatmentSteps: iss.treatmentSteps,
      });
    }
  }
  for (let i = 0; i < newIssues.length; i += 100) {
    await db.insert(plantIssues).values(newIssues.slice(i, i + 100));
  }

  // Step 5: Rebuild dedicated thai_market_index table cleanly
  await db.delete(thaiMarketIndex);
  const indexRows: Array<{
    plantId: number;
    scientificName: string;
    marketTerm: string;
    normalizedTerm: string;
    termType: string;
    marketSegment: string;
    priority: number;
    sourceName: string;
    sourceUrl: string;
    sourceId: string;
  }> = [];

  for (const item of finalCatalog) {
    if (!item.isThaiMarket) continue;
    const pid = slugToPlantId.get(item.slug);
    if (!pid) continue;

    const basePriority = item.thaiMarketRank ?? 700;
    const seenTermForPlant = new Set<string>();

    const pushTerm = (term: string | null | undefined, termType: string, weight: number) => {
      const clean = term?.trim();
      if (!clean) return;
      const norm = normalizeThaiSearchToken(clean);
      if (!norm || seenTermForPlant.has(norm)) return;
      seenTermForPlant.add(norm);
      indexRows.push({
        plantId: pid,
        scientificName: item.scientificName,
        marketTerm: clean,
        normalizedTerm: norm,
        termType,
        marketSegment: item.marketSegment || 'ไม้ประดับตลาดไทย',
        priority: basePriority + weight,
        sourceName: item.sourceName,
        sourceUrl: item.sourceUrl,
        sourceId: item.sourceId,
      });
    };

    pushTerm(item.commonNameTh, 'common_th', 50);
    pushTerm(item.tradeName, 'market_name', 45);
    for (const m of item.marketNames || []) pushTerm(m, 'market_name', 40);
    for (const n of item.nurseryNames || []) pushTerm(n, 'nursery_name', 35);
    for (const o of item.otherNamesTh || []) pushTerm(o, 'alternative_th', 30);
    for (const a of item.aliases || []) pushTerm(a, 'alias', 20);
  }

  for (let i = 0; i < indexRows.length; i += 150) {
    await db.insert(thaiMarketIndex).values(indexRows.slice(i, i + 150));
  }

  // Refresh species_cache with updated Thai names & care guides
  await db.delete(speciesCache);
  await ensureSpeciesCacheWarmed();

  const [stats] = (
    await db.execute(sql`
      SELECT
        count(*)::int AS total_species,
        count(*) FILTER (WHERE is_thai_market = true)::int AS thai_market_species,
        count(DISTINCT lower(trim(scientific_name)))::int AS distinct_scientific,
        count(*) FILTER (WHERE source_name = '' OR source_url = '' OR source_id = '')::int AS missing_provenance,
        count(*) FILTER (WHERE image_url IS NULL OR image_url = '')::int AS missing_images
      FROM plants
    `)
  ).rows;
  const [idxStats] = (
    await db.execute(sql`SELECT count(*)::int AS total_market_terms FROM thai_market_index`)
  ).rows;

  console.log('\n=== THAI MARKET INDEX REPORT ===');
  console.log({ stats, idxStats });
  process.exit(0);
}

main().catch((err) => {
  console.error('Thai Market ingestion failed:', err);
  process.exit(1);
});
