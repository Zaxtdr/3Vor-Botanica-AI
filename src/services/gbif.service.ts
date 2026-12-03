import type { GbifTaxonSummary } from '../types/botanica.ts';

const GBIF_API_BASE = 'https://api.gbif.org/v1';
const GBIF_BACKBONE_DATASET_KEY = 'd7dddbf4-2cf0-4f39-9b2a-bb099caae36c';
const CACHE_TTL_MS = 15 * 60 * 1000;

interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

const searchCache = new Map<string, CacheEntry<GbifSearchSpeciesItem[]>>();
const detailCache = new Map<number, CacheEntry<GbifTaxonSummary>>();

export interface GbifSearchSpeciesItem {
  usageKey: number;
  scientificName: string;
  canonicalName: string;
  authorship: string | null;
  rank: string;
  family: string | null;
  genus: string | null;
  vernacularNamesTh: string[];
  vernacularNamesEn: string[];
}

interface GbifRawSpecies {
  key?: number;
  usageKey?: number;
  acceptedKey?: number;
  scientificName?: string;
  canonicalName?: string;
  authorship?: string;
  rank?: string;
  taxonomicStatus?: string;
  status?: string;
  kingdom?: string;
  phylum?: string;
  class?: string;
  order?: string;
  family?: string;
  genus?: string;
  species?: string;
  publishedIn?: string;
  vernacularNames?: Array<{ vernacularName?: string; language?: string }>;
}

async function fetchGbifJson<T>(path: string): Promise<T> {
  const response = await fetch(`${GBIF_API_BASE}${path}`, {
    signal: AbortSignal.timeout(6500),
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) {
    throw new Error(`GBIF API error (${response.status})`);
  }
  return (await response.json()) as T;
}

export async function searchGbifSpecies(
  query: string,
  limit = 10
): Promise<GbifSearchSpeciesItem[]> {
  const cleanQuery = query.trim();
  if (!cleanQuery) return [];

  const cacheKey = `${cleanQuery.toLowerCase()}::${limit}`;
  const cached = searchCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const params = new URLSearchParams({
    q: cleanQuery,
    datasetKey: GBIF_BACKBONE_DATASET_KEY,
    highertaxonKey: '6', // Kingdom Plantae
    status: 'ACCEPTED',
    limit: String(limit),
  });

  const payload = await fetchGbifJson<{ results?: GbifRawSpecies[] }>(
    `/species/search?${params.toString()}`
  );

  const seenCanonical = new Set<string>();
  const items: GbifSearchSpeciesItem[] = [];

  for (const row of payload.results || []) {
    const key = row.key ?? row.usageKey;
    const canonical = (row.canonicalName || row.scientificName || '').trim();
    if (!key || !canonical) continue;

    const norm = canonical.toLowerCase();
    if (seenCanonical.has(norm)) continue;
    seenCanonical.add(norm);

    const vernaculars = row.vernacularNames || [];
    const thNames = Array.from(
      new Set(
        vernaculars
          .filter((v) => v.language === 'tha' && v.vernacularName)
          .map((v) => v.vernacularName!.trim())
      )
    );
    const enNames = Array.from(
      new Set(
        vernaculars
          .filter((v) => v.language === 'eng' && v.vernacularName)
          .map((v) => v.vernacularName!.trim())
      )
    );

    items.push({
      usageKey: key,
      scientificName: row.scientificName || canonical,
      canonicalName: canonical,
      authorship: row.authorship || null,
      rank: row.rank || 'SPECIES',
      family: row.family || null,
      genus: row.genus || null,
      vernacularNamesTh: thNames,
      vernacularNamesEn: enNames,
    });
  }

  searchCache.set(cacheKey, { data: items, expiresAt: Date.now() + CACHE_TTL_MS });
  return items;
}

export async function matchGbifSpecies(
  scientificName: string
): Promise<{ usageKey: number; canonicalName: string } | null> {
  const clean = scientificName.trim();
  if (!clean) return null;

  try {
    const params = new URLSearchParams({
      name: clean,
      kingdom: 'Plantae',
    });
    const match = await fetchGbifJson<{
      usageKey?: number;
      acceptedUsageKey?: number;
      canonicalName?: string;
      matchType?: string;
      kingdom?: string;
    }>(`/species/match?${params.toString()}`);

    if (!match || match.matchType === 'NONE' || match.kingdom !== 'Plantae') {
      return null;
    }

    const usageKey = match.acceptedUsageKey ?? match.usageKey;
    if (!usageKey || !match.canonicalName) return null;
    return { usageKey, canonicalName: match.canonicalName };
  } catch {
    return null;
  }
}

export async function getGbifTaxonDetail(usageKey: number): Promise<GbifTaxonSummary | null> {
  const cached = detailCache.get(usageKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  try {
    const [taxonRes, vernacularRes, descRes, occThRes] = await Promise.allSettled([
      fetchGbifJson<GbifRawSpecies>(`/species/${usageKey}`),
      fetchGbifJson<{
        results?: Array<{ vernacularName?: string; language?: string }>;
      }>(`/species/${usageKey}/vernacularNames?limit=40`),
      fetchGbifJson<{
        results?: Array<{ description?: string; language?: string }>;
      }>(`/species/${usageKey}/descriptions?limit=10`),
      fetchGbifJson<{
        count?: number;
        results?: Array<{
          media?: Array<{ identifier?: string; rightsHolder?: string; publisher?: string }>;
          extensions?: Record<
            string,
            Array<Record<string, string | undefined>>
          >;
        }>;
      }>(`/occurrence/search?taxonKey=${usageKey}&mediaType=StillImage&country=TH&limit=5`),
    ]);

    if (taxonRes.status !== 'fulfilled') return null;
    const taxon = taxonRes.value;
    const key = taxon.key ?? usageKey;

    const vernacularList =
      vernacularRes.status === 'fulfilled' ? vernacularRes.value.results || [] : [];
    const thNames = Array.from(
      new Set(
        vernacularList
          .filter((v) => v.language === 'tha' && v.vernacularName)
          .map((v) => v.vernacularName!.trim())
      )
    );
    const enNames = Array.from(
      new Set(
        vernacularList
          .filter((v) => v.language === 'eng' && v.vernacularName)
          .map((v) => v.vernacularName!.trim())
      )
    ).slice(0, 5);

    const rawDescriptions =
      descRes.status === 'fulfilled' ? descRes.value.results || [] : [];
    const descriptions = rawDescriptions
      .map((d) => (d.description || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim())
      .filter((d) => d.length > 25)
      .slice(0, 3);

    const mediaUrls: Array<{ url: string; attribution?: string }> = [];
    let thOccurrencesCount = 0;

    const isValidShowcaseGbifMedia = (url: string, attribution?: string, basisOfRecord?: string) => {
      if (!url || !url.startsWith('http')) return false;
      if (basisOfRecord && /PRESERVED_SPECIMEN|FOSSIL_SPECIMEN|MATERIAL_SAMPLE/i.test(basisOfRecord)) {
        return false;
      }
      const text = `${url} ${attribution || ''}`;
      if (/\b(herbarium|specimen|voucher|barcode|holotype|isotype|pressed|kew|nybg|naturalis|museum)\b/i.test(text)) {
        return false;
      }
      return true;
    };

    if (occThRes.status === 'fulfilled') {
      thOccurrencesCount = occThRes.value.count ?? 0;
      for (const occ of occThRes.value.results || []) {
        const occTyped = occ as typeof occ & { basisOfRecord?: string };
        for (const m of occ.media || []) {
          const attr = m.rightsHolder || m.publisher || 'GBIF Occurrence';
          if (m.identifier && isValidShowcaseGbifMedia(m.identifier, attr, occTyped.basisOfRecord)) {
            mediaUrls.push({
              url: m.identifier,
              attribution: attr,
            });
          }
        }
        const extMedia = occ.extensions?.['http://rs.gbif.org/terms/1.0/Multimedia'] || [];
        for (const m of extMedia) {
          const url = m['http://purl.org/dc/terms/identifier'];
          const attr =
            m['http://purl.org/dc/terms/rightsHolder'] ||
            m['http://purl.org/dc/terms/publisher'] ||
            'GBIF Occurrence';
          if (url && isValidShowcaseGbifMedia(url, attr, occTyped.basisOfRecord)) {
            mediaUrls.push({
              url,
              attribution: attr,
            });
          }
        }
      }
    }

    // If no Thailand media found, fetch global human-observation occurrence images (no pressed specimens)
    if (mediaUrls.length === 0) {
      try {
        const globalOcc = await fetchGbifJson<{
          results?: Array<{
            basisOfRecord?: string;
            media?: Array<{ identifier?: string; rightsHolder?: string; publisher?: string }>;
          }>;
        }>(`/occurrence/search?taxonKey=${key}&mediaType=StillImage&basisOfRecord=HUMAN_OBSERVATION&limit=5`);
        for (const occ of globalOcc.results || []) {
          for (const m of occ.media || []) {
            const attr = m.rightsHolder || m.publisher || 'GBIF Occurrence';
            if (m.identifier && isValidShowcaseGbifMedia(m.identifier, attr, occ.basisOfRecord)) {
              mediaUrls.push({
                url: m.identifier,
                attribution: attr,
              });
            }
          }
        }
      } catch {
        // Ignore fallback media failure
      }
    }

    const dedupMedia = Array.from(
      new Map(mediaUrls.map((m) => [m.url, m])).values()
    ).slice(0, 5);

    const summary: GbifTaxonSummary = {
      usageKey: key,
      scientificName: taxon.scientificName || taxon.canonicalName || '',
      canonicalName: taxon.canonicalName || taxon.scientificName || '',
      authorship: taxon.authorship || null,
      rank: taxon.rank || 'SPECIES',
      taxonomicStatus: taxon.taxonomicStatus || taxon.status || 'ACCEPTED',
      kingdom: taxon.kingdom || 'Plantae',
      phylum: taxon.phylum || null,
      className: taxon.class || null,
      order: taxon.order || null,
      family: taxon.family || null,
      genus: taxon.genus || null,
      species: taxon.species || null,
      publishedIn: taxon.publishedIn || null,
      vernacularNamesTh: thNames,
      vernacularNamesEn: enNames,
      descriptions,
      thailandOccurrencesCount: thOccurrencesCount,
      mediaUrls: dedupMedia,
      gbifUrl: `https://www.gbif.org/species/${key}`,
    };

    detailCache.set(usageKey, { data: summary, expiresAt: Date.now() + CACHE_TTL_MS });
    return summary;
  } catch {
    return null;
  }
}
