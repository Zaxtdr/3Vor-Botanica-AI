import { and, asc, desc, eq, ilike, or } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { plantIssues, plants } from '../db/schema.ts';
import { ensurePlantsSeeded } from '../db/seed.ts';
import type {
  EncyclopediaSearchItem,
  EncyclopediaSearchResponse,
  EncyclopediaSource,
  EncyclopediaTaxonDetail,
  PlantRecord,
} from '../types/botanica.ts';
import {
  getGbifTaxonDetail,
  matchGbifSpecies,
  searchGbifSpecies,
  type GbifSearchSpeciesItem,
} from './gbif.service.ts';
import {
  findINatTaxonByScientificName,
  getINatTaxonDetail,
  searchINatTaxa,
  type INatSearchItem,
} from './inaturalist.service.ts';
import {
  curateAndTranslateSearchBatch,
  enrichAndCachePlantProfile,
  type RawExternalSearchCandidate,
} from './plantLocalization.service.ts';
import {
  resolveShowcaseGallery,
  scoreMediaCandidate,
  upgradePlantShowcaseMedia,
  type ResolvedMediaItem,
} from './plantMedia.service.ts';

function normalizeBinomialKey(name: string): string {
  return name
    .replace(/[×✕]/g, ' ')
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .slice(0, 2)
    .join(' ');
}

function formatBinomialDisplay(name: string): string {
  const parts = name.replace(/[×✕]/g, ' ').trim().split(/\s+/).slice(0, 2);
  if (parts.length === 0 || !parts[0]) return name.trim();
  const genus = parts[0].charAt(0).toUpperCase() + parts[0].slice(1).toLowerCase();
  const species = parts[1] ? parts[1].toLowerCase() : '';
  return species ? `${genus} ${species}` : genus;
}

function mapLocalPlantToSearchItem(plant: PlantRecord): EncyclopediaSearchItem {
  const fallbackUrls = (plant.galleryUrls || [])
    .map((g) => g.url)
    .filter((u) => u && u !== plant.imageUrl);

  return {
    id: `local:${plant.slug}`,
    slug: plant.slug,
    gbifKey: plant.gbifKey ?? undefined,
    inatId: plant.inatId ?? undefined,
    accessionCode: plant.accessionCode,
    commonNameTh: plant.commonNameTh,
    commonNameEn: plant.commonNameEn,
    scientificName: plant.scientificName,
    canonicalName: formatBinomialDisplay(plant.scientificName),
    familyName: plant.familyName,
    rank: 'SPECIES',
    imageUrl: plant.imageUrl,
    fallbackUrls,
    summaryTh: plant.descriptionTh,
    category: plant.category,
    lightLevel: plant.lightLevel,
    waterNeed: plant.waterNeed,
    difficultyLevel: plant.difficultyLevel,
    petSafe: plant.petSafe,
    sources: ['local'],
    localPlant: plant,
  };
}

export async function searchUnifiedEncyclopedia(params: {
  q?: string;
  category?: string;
  light?: string;
  water?: string;
  petSafe?: boolean;
  source?: 'all' | 'local' | 'external';
}): Promise<EncyclopediaSearchResponse> {
  await ensurePlantsSeeded();
  await upgradePlantShowcaseMedia();

  const q = (params.q || '').trim();
  const sourceMode = params.source || 'all';
  const hasLocalOnlyFilters =
    Boolean(params.category && params.category !== 'all') ||
    Boolean(params.light && params.light !== 'all') ||
    Boolean(params.water && params.water !== 'all') ||
    Boolean(params.petSafe);

  const isDefaultAllBrowse =
    !q &&
    (!params.category || params.category === 'all') &&
    (!params.light || params.light === 'all') &&
    (!params.water || params.water === 'all') &&
    !params.petSafe;

  const isCategoryBrowse =
    !q &&
    Boolean(params.category && params.category !== 'all') &&
    (!params.light || params.light === 'all') &&
    (!params.water || params.water === 'all') &&
    !params.petSafe;

  // 1. Query local Thai catalog (30 featured on "All", 30 per category, or filtered search)
  let localRows: PlantRecord[] = [];
  if (sourceMode !== 'external') {
    const conditions = [eq(plants.isPublished, true)];
    if (isDefaultAllBrowse) {
      conditions.push(eq(plants.isFeatured, true));
    }
    if (params.category && params.category !== 'all') {
      conditions.push(eq(plants.category, params.category));
    }
    if (params.light && params.light !== 'all') {
      conditions.push(eq(plants.lightLevel, params.light));
    }
    if (params.water && params.water !== 'all') {
      conditions.push(eq(plants.waterNeed, params.water));
    }
    if (params.petSafe) {
      conditions.push(eq(plants.petSafe, true));
    }
    if (q) {
      const pattern = `%${q}%`;
      const cond = or(
        ilike(plants.commonNameTh, pattern),
        ilike(plants.commonNameEn, pattern),
        ilike(plants.scientificName, pattern),
        ilike(plants.familyName, pattern),
        ilike(plants.descriptionTh, pattern)
      );
      if (cond) conditions.push(cond);
    }

    const rowLimit = isDefaultAllBrowse || isCategoryBrowse ? 30 : 60;

    localRows = (await db
      .select()
      .from(plants)
      .where(and(...conditions))
      .orderBy(desc(plants.isFeatured), asc(plants.id))
      .limit(rowLimit)) as PlantRecord[];

    // On default "All Categories" browse, interleave across all 6 categories (5 each = 30)
    if (isDefaultAllBrowse && localRows.length > 0) {
      const catOrder = [
        'variegated',
        'foliage',
        'air_purifying',
        'auspicious',
        'succulent',
        'flowering',
      ];
      const buckets = new Map<string, PlantRecord[]>();
      for (const c of catOrder) buckets.set(c, []);
      for (const r of localRows) {
        const list = buckets.get(r.category) ?? [];
        list.push(r);
        buckets.set(r.category, list);
      }
      const interleaved: PlantRecord[] = [];
      for (let round = 0; round < 6; round++) {
        for (const c of catOrder) {
          const item = buckets.get(c)?.[round];
          if (item) interleaved.push(item);
        }
      }
      if (interleaved.length > 0) {
        localRows = interleaved.slice(0, 30);
      }
    }
  }

  const mergedByBinomial = new Map<string, EncyclopediaSearchItem>();
  for (const row of localRows) {
    const item = mapLocalPlantToSearchItem(row);
    mergedByBinomial.set(normalizeBinomialKey(row.scientificName), item);
  }

  let inatResults: INatSearchItem[] = [];
  let gbifResults: GbifSearchSpeciesItem[] = [];

  // 2. For active text searches, query iNaturalist + GBIF, filter for ornamental/useful plants,
  //    score showcase images (Wikipedia Lead -> Wikimedia Commons Featured -> HQ iNaturalist),
  //    and translate all titles & descriptions into engaging Thai.
  if (sourceMode !== 'local' && !hasLocalOnlyFilters && q.length >= 2) {
    const [inatRes, gbifRes] = await Promise.allSettled([
      searchINatTaxa(q, 8),
      searchGbifSpecies(q, 8),
    ]);

    if (inatRes.status === 'fulfilled') inatResults = inatRes.value;
    if (gbifRes.status === 'fulfilled') gbifResults = gbifRes.value;

    const rawExternalMap = new Map<
      string,
      RawExternalSearchCandidate & {
        inatId?: number;
        gbifKey?: number;
        inatPhotoUrl: string | null;
        imageUrl: string | null;
        fallbackUrls: string[];
        observationsCount?: number;
        sources: EncyclopediaSource[];
      }
    >();

    for (const inat of inatResults) {
      const key = normalizeBinomialKey(inat.name);
      if (mergedByBinomial.has(key)) {
        const existing = mergedByBinomial.get(key)!;
        existing.inatId = inat.id;
        existing.observationsCount = inat.observationsCount;
        if (!existing.sources.includes('inaturalist')) existing.sources.push('inaturalist');
        continue;
      }
      rawExternalMap.set(key, {
        canonicalName: inat.name,
        scientificName: inat.name,
        familyName: 'Plantae',
        rawCommonNameTh: inat.preferredCommonNameTh,
        rawCommonNameEn: inat.englishCommonName,
        inatId: inat.id,
        inatPhotoUrl: inat.defaultPhotoUrl,
        imageUrl: null,
        fallbackUrls: [],
        observationsCount: inat.observationsCount,
        sources: ['inaturalist'],
      });
    }

    for (const gbif of gbifResults) {
      const key = normalizeBinomialKey(gbif.canonicalName);
      if (mergedByBinomial.has(key)) {
        const existing = mergedByBinomial.get(key)!;
        existing.gbifKey = gbif.usageKey;
        if (!existing.sources.includes('gbif')) existing.sources.push('gbif');
        continue;
      }
      const existingExt = rawExternalMap.get(key);
      if (existingExt) {
        existingExt.gbifKey = gbif.usageKey;
        if (gbif.family) existingExt.familyName = gbif.family;
        if (!existingExt.rawCommonNameTh && gbif.vernacularNamesTh[0]) {
          existingExt.rawCommonNameTh = gbif.vernacularNamesTh[0];
        }
        if (!existingExt.sources.includes('gbif')) existingExt.sources.push('gbif');
      } else {
        rawExternalMap.set(key, {
          canonicalName: gbif.canonicalName,
          scientificName: gbif.scientificName,
          familyName: gbif.family || 'Plantae',
          rawCommonNameTh: gbif.vernacularNamesTh[0] || null,
          rawCommonNameEn: gbif.vernacularNamesEn[0] || null,
          gbifKey: gbif.usageKey,
          inatPhotoUrl: null,
          imageUrl: null,
          fallbackUrls: [],
          sources: ['gbif'],
        });
      }
    }

    const externalCandidates = Array.from(rawExternalMap.values()).slice(0, 8);
    if (externalCandidates.length > 0) {
      // Run Gemini Thai lifestyle curation AND scored showcase image ranking in parallel
      const [curatedMap] = await Promise.all([
        curateAndTranslateSearchBatch(externalCandidates),
        Promise.allSettled(
          externalCandidates.map(async (ext) => {
            const ranked = await resolveShowcaseGallery(ext.canonicalName);
            const combined: ResolvedMediaItem[] = [...ranked];

            if (ext.inatPhotoUrl) {
              const inatScore = scoreMediaCandidate({
                url: ext.inatPhotoUrl,
                tier: 'inat_hq',
                attribution: 'iNaturalist',
              });
              if (inatScore >= 45) {
                combined.push({
                  url: ext.inatPhotoUrl,
                  source: 'inaturalist',
                  score: inatScore,
                  tier: 'inat_hq',
                });
              }
            }

            combined.sort((a, b) => b.score - a.score);
            const uniqueUrls = Array.from(new Set(combined.map((c) => c.url)));
            ext.imageUrl = uniqueUrls[0] ?? null;
            ext.fallbackUrls = uniqueUrls.slice(1, 4);
          })
        ),
      ]);

      for (const ext of externalCandidates) {
        const key = normalizeBinomialKey(ext.canonicalName);
        const curated = curatedMap.get(key);

        // Filter out non-ornamental / non-useful wild taxa for everyday Thai users
        if (curated && !curated.isOrnamentalOrUsefulForThaiUser) {
          continue;
        }

        // Prefer entries that actually have showcase imagery (hide low-appeal photo-less GBIF stubs when curated)
        mergedByBinomial.set(key, {
          id: ext.inatId ? `inat:${ext.inatId}` : `gbif:${ext.gbifKey}`,
          inatId: ext.inatId,
          gbifKey: ext.gbifKey,
          accessionCode: ext.inatId ? `iNat-${ext.inatId}` : `GBIF-${ext.gbifKey}`,
          commonNameTh:
            curated?.commonNameTh ||
            ext.rawCommonNameTh ||
            ext.rawCommonNameEn ||
            ext.canonicalName,
          commonNameEn: curated?.commonNameEn || ext.rawCommonNameEn,
          scientificName: ext.scientificName,
          canonicalName: formatBinomialDisplay(ext.canonicalName),
          familyName: ext.familyName,
          rank: 'SPECIES',
          imageUrl: ext.imageUrl,
          fallbackUrls: ext.fallbackUrls,
          summaryTh:
            curated?.summaryTh ||
            `พรรณไม้ประดับที่ช่วยเพิ่มความสดชื่นและมีชีวิตชีวาให้กับบ้านและสวนในเมืองไทย`,
          category: curated?.category || 'foliage',
          lightLevel: curated?.lightLevel || 'bright_indirect',
          waterNeed: curated?.waterNeed || 'medium',
          difficultyLevel: curated?.difficultyLevel || 'moderate',
          petSafe: curated?.petSafe ?? false,
          sources: ext.sources,
          observationsCount: ext.observationsCount,
          localPlant: null,
        });
      }
    }
  }

  // Prioritize items with verified showcase photos first so the catalog grid looks inspiring immediately
  const ordered = Array.from(mergedByBinomial.values()).sort((a, b) => {
    const aHas = a.imageUrl ? 1 : 0;
    const bHas = b.imageUrl ? 1 : 0;
    return bHas - aHas;
  });

  return {
    items: ordered,
    sourceCounts: {
      local: localRows.length,
      inaturalist: inatResults.length,
      gbif: gbifResults.length,
    },
  };
}

export async function getUnifiedTaxonDetail(params: {
  slug?: string;
  gbifKey?: number;
  inatId?: number;
  scientificName?: string;
}): Promise<EncyclopediaTaxonDetail | null> {
  await ensurePlantsSeeded();
  await upgradePlantShowcaseMedia();

  // 1. Check PostgreSQL cache first (curated & AI-enriched Thai records)
  let localPlant: PlantRecord | null = null;
  if (params.slug) {
    const [found] = await db
      .select()
      .from(plants)
      .where(eq(plants.slug, params.slug))
      .limit(1);
    if (found) {
      const issues = await db
        .select()
        .from(plantIssues)
        .where(eq(plantIssues.plantId, found.id));
      localPlant = { ...(found as PlantRecord), issues: issues as PlantRecord['issues'] };
    }
  } else if (params.scientificName) {
    const binomial = normalizeBinomialKey(params.scientificName);
    const [found] = await db
      .select()
      .from(plants)
      .where(ilike(plants.scientificName, `%${binomial}%`))
      .limit(1);
    if (found) {
      const issues = await db
        .select()
        .from(plantIssues)
        .where(eq(plantIssues.plantId, found.id));
      localPlant = { ...(found as PlantRecord), issues: issues as PlantRecord['issues'] };
    }
  }

  const targetScientific = params.scientificName || localPlant?.scientificName || '';

  // 2. Fetch Wikipedia/Commons showcase gallery + iNaturalist + GBIF metadata in parallel
  const showcasePromise = targetScientific
    ? resolveShowcaseGallery(targetScientific)
    : Promise.resolve([]);

  const inatPromise = params.inatId
    ? getINatTaxonDetail(params.inatId)
    : localPlant?.inatId
      ? getINatTaxonDetail(localPlant.inatId)
      : targetScientific
        ? findINatTaxonByScientificName(targetScientific)
        : Promise.resolve(null);

  const gbifPromise = (async () => {
    if (params.gbifKey) return getGbifTaxonDetail(params.gbifKey);
    if (localPlant?.gbifKey) return getGbifTaxonDetail(localPlant.gbifKey);
    if (!targetScientific) return null;
    const matched = await matchGbifSpecies(targetScientific);
    return matched ? getGbifTaxonDetail(matched.usageKey) : null;
  })();

  const [showcaseRes, inatRes, gbifRes] = await Promise.allSettled([
    showcasePromise,
    inatPromise,
    gbifPromise,
  ]);
  const showcaseMedia = showcaseRes.status === 'fulfilled' ? showcaseRes.value : [];
  let inatDetail = inatRes.status === 'fulfilled' ? inatRes.value : null;
  let gbifDetail = gbifRes.status === 'fulfilled' ? gbifRes.value : null;

  if (!inatDetail && gbifDetail?.canonicalName) {
    inatDetail = await findINatTaxonByScientificName(gbifDetail.canonicalName);
  }
  if (!gbifDetail && inatDetail?.name) {
    const matched = await matchGbifSpecies(inatDetail.name);
    if (matched) gbifDetail = await getGbifTaxonDetail(matched.usageKey);
  }

  if (!localPlant && !inatDetail && !gbifDetail) {
    return null;
  }

  const canonicalName =
    gbifDetail?.canonicalName ||
    inatDetail?.name ||
    localPlant?.scientificName ||
    targetScientific;

  // 3. Score and rank ALL gallery candidates:
  //    Local studio asset -> Wikipedia Lead -> Wikimedia Commons Featured/Quality -> HQ iNaturalist -> GBIF Fallback
  const scoredGallery: Array<{
    url: string;
    source: EncyclopediaSource;
    attribution?: string;
    score: number;
  }> = [];

  if (localPlant?.imageUrl) {
    const isLocalAsset = localPlant.imageUrl.startsWith('/src/');
    const score = isLocalAsset
      ? 105
      : scoreMediaCandidate({
          url: localPlant.imageUrl,
          tier: localPlant.imageUrl.includes('wikimedia') ? 'wikipedia_lead' : 'inat_hq',
          attribution: '3Vor Botanica AI',
        });
    if (score >= 45) {
      scoredGallery.push({
        url: localPlant.imageUrl,
        source: 'local',
        attribution: isLocalAsset ? '3Vor Botanica Studio' : 'Wikimedia Commons',
        score,
      });
    }
  }

  for (const s of showcaseMedia) {
    scoredGallery.push({
      url: s.url,
      source: s.source,
      attribution: s.attribution,
      score: s.score,
    });
  }

  for (const p of inatDetail?.photos || []) {
    const s = scoreMediaCandidate({
      url: p.url,
      tier: 'inat_hq',
      attribution: p.attribution,
    });
    if (s >= 45) {
      scoredGallery.push({
        url: p.url,
        source: 'inaturalist',
        attribution: p.attribution,
        score: s,
      });
    }
  }

  // Only add GBIF photos as fallback when higher-tier showcase photos are scarce (< 2)
  if (scoredGallery.length < 2) {
    for (const m of gbifDetail?.mediaUrls || []) {
      const s = scoreMediaCandidate({
        url: m.url,
        tier: 'gbif_fallback',
        attribution: m.attribution,
      });
      if (s >= 30) {
        scoredGallery.push({
          url: m.url,
          source: 'gbif',
          attribution: m.attribution,
          score: s,
        });
      }
    }
  }

  scoredGallery.sort((a, b) => b.score - a.score);

  const dedupMap = new Map<
    string,
    { url: string; source: EncyclopediaSource; attribution?: string }
  >();
  for (const item of scoredGallery) {
    const norm = item.url.split('?')[0];
    if (!dedupMap.has(norm)) {
      dedupMap.set(norm, {
        url: item.url,
        source: item.source,
        attribution: item.attribution,
      });
    }
  }

  const dedupGallery = Array.from(dedupMap.values()).slice(0, 8);
  const primaryImageUrl = dedupGallery[0]?.url ?? null;

  const familyName =
    localPlant?.familyName ||
    gbifDetail?.family ||
    inatDetail?.ancestors.find((a) => a.rank === 'family')?.name ||
    'Plantae';

  // 4. Cache enriched Thai care profile in PostgreSQL when first viewed
  if (!localPlant) {
    localPlant = await enrichAndCachePlantProfile({
      canonicalName,
      scientificName: gbifDetail?.scientificName || canonicalName,
      familyName,
      rawCommonNameTh:
        inatDetail?.preferredCommonNameTh || gbifDetail?.vernacularNamesTh[0] || null,
      rawCommonNameEn:
        inatDetail?.englishCommonName || gbifDetail?.vernacularNamesEn[0] || null,
      rawReferenceSummary:
        inatDetail?.wikipediaSummary || gbifDetail?.descriptions[0] || null,
      imageUrl: primaryImageUrl,
      galleryUrls: dedupGallery,
      gbifKey: gbifDetail?.usageKey ?? null,
      inatId: inatDetail?.id ?? null,
    });
  }

  const sources: EncyclopediaSource[] = ['local'];
  if (inatDetail) sources.push('inaturalist');
  if (gbifDetail) sources.push('gbif');

  const thaiNames = Array.from(
    new Set([
      localPlant.commonNameTh,
      ...(localPlant.otherNamesTh || []),
      ...(inatDetail?.preferredCommonNameTh ? [inatDetail.preferredCommonNameTh] : []),
      ...(gbifDetail?.vernacularNamesTh || []),
    ])
  );

  return {
    id: `local:${localPlant.slug}`,
    commonNameTh: localPlant.commonNameTh,
    commonNameEn: localPlant.commonNameEn,
    thaiNames,
    scientificName: gbifDetail?.scientificName || localPlant.scientificName,
    canonicalName,
    authorship: gbifDetail?.authorship || null,
    familyName: localPlant.familyName,
    rank: gbifDetail?.rank || inatDetail?.rank.toUpperCase() || 'SPECIES',
    summaryTh: localPlant.descriptionTh,
    sources,
    gallery: dedupGallery,
    localPlant,
    gbif: gbifDetail,
    inaturalist: inatDetail,
  };
}
