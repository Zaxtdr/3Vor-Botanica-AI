import type { INatTaxonSummary } from '../types/botanica.ts';

const INAT_API_BASE = 'https://api.inaturalist.org/v1';
const PLANTAE_TAXON_ID = 47126;
const CACHE_TTL_MS = 15 * 60 * 1000;

interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

const searchCache = new Map<string, CacheEntry<INatSearchItem[]>>();
const detailCache = new Map<number, CacheEntry<INatTaxonSummary>>();

export interface INatSearchItem {
  id: number;
  name: string;
  rank: string;
  preferredCommonNameTh: string | null;
  englishCommonName: string | null;
  observationsCount: number;
  wikipediaUrl: string | null;
  defaultPhotoUrl: string | null;
}

interface INatRawTaxon {
  id?: number;
  name?: string;
  rank?: string;
  preferred_common_name?: string;
  english_common_name?: string;
  observations_count?: number;
  wikipedia_url?: string;
  wikipedia_summary?: string;
  default_photo?: {
    large_url?: string;
    medium_url?: string;
    square_url?: string;
    url?: string;
    attribution?: string;
    original_dimensions?: { width?: number; height?: number };
  };
  taxon_photos?: Array<{
    photo?: {
      large_url?: string;
      medium_url?: string;
      attribution?: string;
      original_dimensions?: { width?: number; height?: number };
    };
  }>;
  ancestors?: Array<{
    rank?: string;
    name?: string;
    preferred_common_name?: string;
  }>;
}

function stripHtmlTags(raw?: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned || null;
}

async function fetchINatJson<T>(path: string): Promise<T> {
  const response = await fetch(`${INAT_API_BASE}${path}`, {
    signal: AbortSignal.timeout(6500),
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) {
    throw new Error(`iNaturalist API error (${response.status})`);
  }
  return (await response.json()) as T;
}

export async function searchINatTaxa(
  query: string,
  limit = 12
): Promise<INatSearchItem[]> {
  const cleanQuery = query.trim();
  if (!cleanQuery) return [];

  const cacheKey = `${cleanQuery.toLowerCase()}::${limit}`;
  const cached = searchCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const params = new URLSearchParams({
    q: cleanQuery,
    taxon_id: String(PLANTAE_TAXON_ID),
    locale: 'th',
    rank: 'species,subspecies,variety,hybrid',
    per_page: String(limit),
  });

  const payload = await fetchINatJson<{ results?: INatRawTaxon[] }>(
    `/taxa?${params.toString()}`
  );

  const items: INatSearchItem[] = [];
  for (const row of payload.results || []) {
    if (!row.id || !row.name) continue;
    const thaiName =
      row.preferred_common_name &&
      row.preferred_common_name.toLowerCase() !==
        (row.english_common_name || '').toLowerCase()
        ? row.preferred_common_name
        : /[\u0E00-\u0E7F]/.test(row.preferred_common_name || '')
          ? row.preferred_common_name || null
          : null;

    items.push({
      id: row.id,
      name: row.name,
      rank: row.rank || 'species',
      preferredCommonNameTh: thaiName,
      englishCommonName: row.english_common_name || row.preferred_common_name || null,
      observationsCount: row.observations_count ?? 0,
      wikipediaUrl: row.wikipedia_url || null,
      defaultPhotoUrl: (() => {
        const raw =
          row.default_photo?.large_url ||
          row.default_photo?.medium_url ||
          row.default_photo?.url ||
          null;
        return raw ? raw.replace(/\/(square|small|medium)\./i, '/large.') : null;
      })(),
    });
  }

  searchCache.set(cacheKey, { data: items, expiresAt: Date.now() + CACHE_TTL_MS });
  return items;
}

export async function getINatTaxonDetail(
  taxonId: number
): Promise<INatTaxonSummary | null> {
  const cached = detailCache.get(taxonId);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  try {
    const payload = await fetchINatJson<{ results?: INatRawTaxon[] }>(
      `/taxa/${taxonId}?locale=th`
    );
    const taxon = payload.results?.[0];
    if (!taxon || !taxon.id || !taxon.name) return null;

    const thaiName =
      taxon.preferred_common_name &&
      /[\u0E00-\u0E7F]/.test(taxon.preferred_common_name)
        ? taxon.preferred_common_name
        : null;

    const photos: Array<{ url: string; attribution?: string }> = [];
    for (const tp of taxon.taxon_photos || []) {
      const raw = tp.photo?.large_url || tp.photo?.medium_url;
      if (raw) {
        photos.push({
          url: raw.replace(/\/(square|small|medium)\./i, '/large.'),
          attribution: tp.photo?.attribution || 'iNaturalist Community',
        });
      }
    }
    if (photos.length === 0 && (taxon.default_photo?.large_url || taxon.default_photo?.medium_url)) {
      const raw = taxon.default_photo.large_url || taxon.default_photo.medium_url!;
      photos.push({
        url: raw.replace(/\/(square|small|medium)\./i, '/large.'),
        attribution: taxon.default_photo.attribution || 'iNaturalist Community',
      });
    }

    const ancestors = (taxon.ancestors || [])
      .filter((a) => a.rank && a.name)
      .map((a) => ({
        rank: a.rank!,
        name: a.name!,
        commonName: a.preferred_common_name || null,
      }));

    const summary: INatTaxonSummary = {
      id: taxon.id,
      name: taxon.name,
      rank: taxon.rank || 'species',
      preferredCommonNameTh: thaiName,
      englishCommonName:
        taxon.english_common_name || (!thaiName ? taxon.preferred_common_name || null : null),
      observationsCount: taxon.observations_count ?? 0,
      wikipediaUrl: taxon.wikipedia_url || null,
      wikipediaSummary: stripHtmlTags(taxon.wikipedia_summary),
      defaultPhotoUrl: taxon.default_photo?.medium_url || photos[0]?.url || null,
      photos: photos.slice(0, 6),
      ancestors,
      inatUrl: `https://www.inaturalist.org/taxa/${taxon.id}`,
    };

    detailCache.set(taxonId, { data: summary, expiresAt: Date.now() + CACHE_TTL_MS });
    return summary;
  } catch {
    return null;
  }
}

export async function findINatTaxonByScientificName(
  scientificName: string
): Promise<INatTaxonSummary | null> {
  const binomial = scientificName.trim().split(/\s+/).slice(0, 2).join(' ');
  if (!binomial) return null;

  const hits = await searchINatTaxa(binomial, 3);
  const exact =
    hits.find((h) => h.name.toLowerCase() === binomial.toLowerCase()) || hits[0];
  if (!exact) return null;

  return getINatTaxonDetail(exact.id);
}
