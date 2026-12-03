import { eq, isNull, like, or } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { plants } from '../db/schema.ts';
import type { EncyclopediaSource } from '../types/botanica.ts';

export type MediaTier =
  | 'local'
  | 'wikipedia_lead'
  | 'commons_featured'
  | 'commons_quality'
  | 'commons_standard'
  | 'inat_hq'
  | 'gbif_fallback';

export interface ResolvedMediaItem {
  url: string;
  source: EncyclopediaSource;
  attribution?: string;
  score: number;
  tier: MediaTier;
  width?: number;
  height?: number;
}

const mediaCache = new Map<string, { items: ResolvedMediaItem[]; expiresAt: number }>();
const CACHE_TTL_MS = 30 * 60 * 1000;

const REJECT_TEXT_REGEX =
  /(?:^|[^a-z0-9])(herbarium|specimen|voucher|holotype|isotype|lectotype|syntype|neotype|paratype|exsiccat|pressed|mounted|barcode|microscope|micrograph|pollen|spore|seed_coat|cross_section|transection|cladogram|phylogeny|distribution_map|range_map|world_map|locator_map|diagram|schematic|flowchart|botanical_illustration|illustration|drawing|engraving|watercolor|watercolour|wellcome|lithograph|woodcut|medizinal-pflanzen|k%c3%b6hler|köhler|koehler|curtis.*botanical|thomé|logo|icon|symbol|flag|stamp|seal|placeholder|no_image|nybg|kew_herbarium|smithsonian_herbarium|naturalis_herbarium)(?:$|[^a-z0-9])/i;

const NON_PLANT_SUBJECT_REGEX =
  /\b(insect|beetle|bee|honeybee|bumblebee|wasp|butterfly|moth|spider|ant|aphid|mealybug|caterpillar|larva|pupa|gall|bird|hummingbird|sunbird|squirrel|snail|slug|frog)\b/i;

const SHOWCASE_POSITIVE_REGEX =
  /\b(blossom|bloom|flower|flowers|foliage|leaf|leaves|plant|houseplant|garden|potted|pot|variegated|cultivar|ornamental|greenhouse|botanical_garden|kirstenbosch)\b/i;

const LOW_APPEAL_REGEX =
  /\b(wilted|withered|dead|rotten|rotting|dried|decayed|night_flash|blurry|obscured|damage|diseased)\b/i;

const REJECT_EXT_REGEX = /\.(svg|pdf|tif|tiff|gif)(\?|$)/i;

function normalizeWikiTitle(scientificName: string): string {
  const tokens = scientificName
    .replace(/[×✕]/g, ' ')
    .replace(/['"].*?['"]/g, '')
    .trim()
    .split(/\s+/)
    .slice(0, 2);
  return tokens.join('_');
}

function normalizeBinomialSearch(scientificName: string): string {
  return scientificName
    .replace(/[×✕]/g, ' ')
    .replace(/['"].*?['"]/g, '')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .join(' ');
}

/**
 * Computes an aesthetic showcase quality score (0-110), returning -1 for
 * herbarium sheets, scientific diagrams, tiny thumbnails, or cluttered/bad images.
 */
export function scoreMediaCandidate(input: {
  url: string;
  tier: MediaTier;
  titleOrContext?: string;
  attribution?: string;
  width?: number;
  height?: number;
  isFeatured?: boolean;
  isQuality?: boolean;
  isValued?: boolean;
}): number {
  const url = (input.url || '').trim();
  if (!url || (!url.startsWith('http') && !url.startsWith('/'))) return -1;
  if (REJECT_EXT_REGEX.test(url)) return -1;

  // Reject tiny iNaturalist or Wikimedia thumbnails
  if (/\/(square|small|thumb)\./i.test(url)) return -1;
  const thumbWidthMatch = url.match(/\/(\d{2,4})px-/);
  if (thumbWidthMatch && Number(thumbWidthMatch[1]) < 420) return -1;

  let decodedUrl = url;
  try {
    decodedUrl = decodeURIComponent(url);
  } catch {
    // keep raw url if malformed percent-encoding
  }
  const combinedText = `${decodedUrl} ${input.titleOrContext || ''} ${input.attribution || ''}`;
  if (REJECT_TEXT_REGEX.test(combinedText)) return -1;

  const w = input.width ?? 0;
  const h = input.height ?? 0;
  if (w > 0 && w < 420) return -1;
  if (h > 0 && h < 320) return -1;
  if (w > 0 && h > 0) {
    const ratio = w / h;
    if (ratio < 0.45 || ratio > 2.25) return -1;
  }

  let score = 0;
  switch (input.tier) {
    case 'local':
      score = 105;
      break;
    case 'wikipedia_lead':
      score = 86;
      break;
    case 'commons_featured':
      score = 92;
      break;
    case 'commons_quality':
      score = 84;
      break;
    case 'commons_standard':
      score = 72;
      break;
    case 'inat_hq':
      score = 58;
      break;
    case 'gbif_fallback':
      score = 34;
      break;
  }

  if (input.isFeatured) score = Math.max(score, 92);
  else if (input.isQuality) score = Math.max(score, 84);
  else if (input.isValued) score = Math.max(score, 79);

  // Resolution bonus
  if (w >= 1200 && h >= 900) score += 7;
  else if (w >= 800 && h >= 600) score += 4;
  else if (w > 0 && w < 600) score -= 12;

  // Framing bonus (portrait 3:4 to gentle landscape 4:3 works best for cards)
  if (w > 0 && h > 0) {
    const ratio = w / h;
    if (ratio >= 0.68 && ratio <= 1.5) score += 5;
    else if (ratio > 1.75 || ratio < 0.58) score -= 8;
  }

  if (SHOWCASE_POSITIVE_REGEX.test(combinedText)) score += 4;
  if (NON_PLANT_SUBJECT_REGEX.test(combinedText)) score -= 42;
  if (LOW_APPEAL_REGEX.test(combinedText)) score -= 22;

  // Penalize un-upgraded iNaturalist medium crops slightly vs large
  if (input.tier === 'inat_hq' && /\/medium\./i.test(url)) {
    score -= 10;
  }

  return score;
}

export async function fetchWikipediaLeadMedia(
  scientificName: string
): Promise<ResolvedMediaItem[]> {
  const title = normalizeWikiTitle(scientificName);
  if (!title) return [];

  const results: ResolvedMediaItem[] = [];
  for (const lang of ['en', 'th']) {
    try {
      const res = await fetch(
        `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`,
        {
          signal: AbortSignal.timeout(4500),
          headers: {
            Accept: 'application/json',
            'User-Agent': '3VorBotanicaAI/1.0 (https://github.com/3vor-botanica)',
          },
        }
      );
      if (!res.ok) continue;
      const data = (await res.json()) as {
        title?: string;
        thumbnail?: { source?: string; width?: number; height?: number };
        originalimage?: { source?: string; width?: number; height?: number };
      };

      // Prefer a high-res scaled thumb (or originalimage when reasonable size)
      let url = data.originalimage?.source || data.thumbnail?.source;
      const width = data.originalimage?.width ?? data.thumbnail?.width;
      const height = data.originalimage?.height ?? data.thumbnail?.height;

      // Upgrade small Wikipedia /320px- thumbnails if originalimage wasn't present
      if (url && /\/\d{2,3}px-/.test(url) && !data.originalimage?.source) {
        url = url.replace(/\/\d{2,3}px-/, '/960px-');
      }

      if (!url) continue;

      const score = scoreMediaCandidate({
        url,
        tier: 'wikipedia_lead',
        titleOrContext: data.title || title,
        attribution: `Wikipedia Lead (${lang}.wikipedia.org)`,
        width,
        height,
      });

      if (score >= 48) {
        results.push({
          url,
          source: 'inaturalist',
          attribution: `Wikipedia (${lang}.wikipedia.org)`,
          score,
          tier: 'wikipedia_lead',
          width,
          height,
        });
      }
    } catch {
      // Try next wiki language
    }
  }
  return results;
}

export async function fetchWikimediaCommonsShowcase(
  scientificName: string,
  limit = 6
): Promise<ResolvedMediaItem[]> {
  const clean = normalizeBinomialSearch(scientificName);
  if (!clean) return [];

  try {
    const params = new URLSearchParams({
      action: 'query',
      format: 'json',
      generator: 'search',
      gsrnamespace: '6',
      gsrsearch: clean,
      gsrlimit: String(limit),
      prop: 'imageinfo',
      iiprop: 'url|size|mime|extmetadata',
      iiurlwidth: '1200',
    });

    const res = await fetch(`https://commons.wikimedia.org/w/api.php?${params.toString()}`, {
      signal: AbortSignal.timeout(5500),
      headers: {
        Accept: 'application/json',
        'User-Agent': '3VorBotanicaAI/1.0 (https://github.com/3vor-botanica)',
      },
    });
    if (!res.ok) return [];

    const data = (await res.json()) as {
      query?: {
        pages?: Record<
          string,
          {
            title?: string;
            imageinfo?: Array<{
              url?: string;
              thumburl?: string;
              width?: number;
              height?: number;
              mime?: string;
              extmetadata?: {
                Categories?: { value?: string };
                ImageDescription?: { value?: string };
                Artist?: { value?: string };
              };
            }>;
          }
        >;
      };
    };

    const candidates: ResolvedMediaItem[] = [];
    for (const page of Object.values(data.query?.pages || {})) {
      const info = page.imageinfo?.[0];
      if (!info) continue;
      if (info.mime && !/^image\/(jpeg|png|webp)$/i.test(info.mime)) continue;

      const url = info.thumburl || info.url;
      if (!url) continue;

      const cats = info.extmetadata?.Categories?.value || '';
      const desc = (info.extmetadata?.ImageDescription?.value || '').replace(/<[^>]+>/g, ' ');
      const artist = (info.extmetadata?.Artist?.value || '').replace(/<[^>]+>/g, ' ').trim();

      const isFeatured = /Featured pictures/i.test(cats);
      const isQuality = /Quality images/i.test(cats);
      const isValued = /Valued images/i.test(cats);

      const tier: MediaTier = isFeatured
        ? 'commons_featured'
        : isQuality
          ? 'commons_quality'
          : 'commons_standard';

      const score = scoreMediaCandidate({
        url,
        tier,
        titleOrContext: `${page.title || ''} ${desc} ${cats}`,
        attribution: artist || 'Wikimedia Commons',
        width: info.width,
        height: info.height,
        isFeatured,
        isQuality,
        isValued,
      });

      if (score >= 50) {
        candidates.push({
          url,
          source: 'inaturalist',
          attribution: artist
            ? `${artist} · Wikimedia Commons`
            : 'Wikimedia Commons',
          score,
          tier,
          width: info.width,
          height: info.height,
        });
      }
    }

    return candidates.sort((a, b) => b.score - a.score);
  } catch {
    return [];
  }
}

export async function fetchINatScoredPhotos(
  scientificName: string
): Promise<ResolvedMediaItem[]> {
  const binomial = normalizeBinomialSearch(scientificName);
  if (!binomial) return [];

  try {
    const params = new URLSearchParams({
      q: binomial,
      taxon_id: '47126',
      per_page: '3',
    });
    const res = await fetch(`https://api.inaturalist.org/v1/taxa?${params.toString()}`, {
      signal: AbortSignal.timeout(4500),
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      results?: Array<{
        default_photo?: {
          large_url?: string;
          medium_url?: string;
          url?: string;
          attribution?: string;
          original_dimensions?: { width?: number; height?: number };
        };
      }>;
    };

    const out: ResolvedMediaItem[] = [];
    for (const row of data.results || []) {
      const photo = row.default_photo;
      if (!photo) continue;
      // Upgrade medium to large when possible for crisp card rendering
      const rawUrl = photo.large_url || photo.medium_url || photo.url;
      if (!rawUrl) continue;
      const upgradedUrl = rawUrl.replace(/\/(square|small|medium)\./i, '/large.');
      const dims = photo.original_dimensions;

      const score = scoreMediaCandidate({
        url: upgradedUrl,
        tier: 'inat_hq',
        attribution: photo.attribution || 'iNaturalist',
        width: dims?.width,
        height: dims?.height,
      });

      if (score >= 45) {
        out.push({
          url: upgradedUrl,
          source: 'inaturalist',
          attribution: photo.attribution || 'iNaturalist Community',
          score,
          tier: 'inat_hq',
          width: dims?.width,
          height: dims?.height,
        });
      }
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Resolves and ranks showcase images across Wikipedia Lead -> Wikimedia Commons Featured/Quality -> HQ iNaturalist.
 * Returns ranked list sorted by quality score descending.
 */
export async function resolveShowcaseGallery(
  scientificName: string
): Promise<ResolvedMediaItem[]> {
  const cacheKey = normalizeBinomialSearch(scientificName).toLowerCase();
  if (!cacheKey) return [];

  const cached = mediaCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.items;
  }

  const [wikiRes, commonsRes, inatRes] = await Promise.allSettled([
    fetchWikipediaLeadMedia(scientificName),
    fetchWikimediaCommonsShowcase(scientificName, 6),
    fetchINatScoredPhotos(scientificName),
  ]);

  const pool: ResolvedMediaItem[] = [];
  if (wikiRes.status === 'fulfilled') pool.push(...wikiRes.value);
  if (commonsRes.status === 'fulfilled') pool.push(...commonsRes.value);
  if (inatRes.status === 'fulfilled') pool.push(...inatRes.value);

  // Deduplicate by normalized path (ignoring ?utm_source query variations)
  const dedup = new Map<string, ResolvedMediaItem>();
  for (const item of pool.sort((a, b) => b.score - a.score)) {
    const normKey = item.url.split('?')[0];
    if (!dedup.has(normKey)) {
      dedup.set(normKey, item);
    }
  }

  const sorted = Array.from(dedup.values()).slice(0, 8);
  mediaCache.set(cacheKey, { items: sorted, expiresAt: Date.now() + CACHE_TTL_MS });
  return sorted;
}

export async function resolveFallbackPhoto(
  scientificName: string
): Promise<ResolvedMediaItem | null> {
  const gallery = await resolveShowcaseGallery(scientificName);
  return gallery[0] ?? null;
}

let hydrationPromise: Promise<void> | null = null;

/**
 * Backfills missing photos AND upgrades lower-resolution iNaturalist/GBIF photos
 * on DB records to Wikipedia Lead / Wikimedia Commons Featured showcase photography.
 */
export async function upgradePlantShowcaseMedia(batchLimit = 30): Promise<void> {
  if (hydrationPromise) return hydrationPromise;

  hydrationPromise = (async () => {
    try {
      const missingFirst = await db
        .select({
          id: plants.id,
          scientificName: plants.scientificName,
          imageUrl: plants.imageUrl,
          sourceOrigin: plants.sourceOrigin,
        })
        .from(plants)
        .where(isNull(plants.imageUrl))
        .limit(batchLimit);

      const candidates =
        missingFirst.length > 0
          ? missingFirst
          : await db
              .select({
                id: plants.id,
                scientificName: plants.scientificName,
                imageUrl: plants.imageUrl,
                sourceOrigin: plants.sourceOrigin,
              })
              .from(plants)
              .where(
                or(
                  like(plants.imageUrl, '%Medizinal-Pflanzen%'),
                  like(plants.imageUrl, '%gbif%')
                )
              )
              .limit(12);

      const toProcess = candidates.filter(
        (c) =>
          !c.imageUrl ||
          /Medizinal-Pflanzen/i.test(c.imageUrl) ||
          (c.sourceOrigin !== 'showcase_upgraded' && !c.imageUrl.startsWith('/src/'))
      );

      if (toProcess.length === 0) return;

      await Promise.allSettled(
        toProcess.map(async (row) => {
          const gallery = await resolveShowcaseGallery(row.scientificName);
          const best = gallery[0];
          if (best) {
            await db
              .update(plants)
              .set({
                imageUrl: best.url,
                galleryUrls: gallery.slice(0, 6).map((g) => ({
                  url: g.url,
                  source: g.source,
                  attribution: g.attribution,
                })),
                sourceOrigin: 'showcase_upgraded',
              })
              .where(eq(plants.id, row.id));
          }
        })
      );
    } catch (err) {
      console.error('Showcase media upgrade warning:', err);
    } finally {
      hydrationPromise = null;
    }
  })();

  return hydrationPromise;
}

export const hydrateMissingPlantImages = upgradePlantShowcaseMedia;
