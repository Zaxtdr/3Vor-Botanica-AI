import { isNull, like, or, sql } from 'drizzle-orm';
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
  /(?:^|[^a-z0-9])(herbarium|specimen|voucher|holotype|isotype|lectotype|syntype|neotype|paratype|exsiccat|pressed|mounted|barcode|microscope|micrograph|pollen|spore|seed_coat|cross_section|transection|cladogram|phylogeny|distribution_map|range_map|world_map|locator_map|diagram|schematic|flowchart|botanical_illustration|botanical_magazine|bot\._mag|flore_des_serres|exotic_flora|plantae_asiaticae|flora_graeca|flora_danica|addisonia|gartenflora|lindenia|paxton|reichenbachia|les_plantes_a_feuillage|die_pflanzenwelt|berthe_hoola|naturalis_biodiversity|illustration|drawing|engraving|watercolor|watercolour|wellcome|artwork|lithograph|woodcut|medizinal-pflanzen|k%c3%b6hler|köhler|koehler|curtis|thomé|blanco1|bhl\d|logo|icon|symbol|flag|stamp|stamps|seal|placeholder|no_image|nybg|kew_herbarium|smithsonian_herbarium|naturalis_herbarium|scan_sheet|blurry|out_of_focus|underexposed|overexposed)(?:$|[^a-z0-9])/i;

const NON_PLANT_SUBJECT_REGEX =
  /\b(insect|beetle|bee|honeybee|bumblebee|wasp|butterfly|moth|spider|ant|aphid|mealybug|caterpillar|larva|pupa|gall|bird|hummingbird|sunbird|squirrel|snail|slug|frog|lizard|gecko|human|person|portrait|building|signpost|pomegranate_juice|stamp|stamps)\b/i;

const SHOWCASE_POSITIVE_REGEX =
  /\b(blossom|bloom|flower|flowers|foliage|leaf|leaves|plant|houseplant|garden|potted|pot|variegated|cultivar|ornamental|greenhouse|botanical_garden|kirstenbosch|conservatory|floral|indoor_plant)\b/i;

const LOW_APPEAL_REGEX =
  /\b(wilted|withered|dead|rotten|rotting|dried|decayed|night_flash|blurry|obscured|damage|diseased|dark_shadow|bark_only|soil_only|dead_leaf|stump)\b/i;

const REJECT_EXT_REGEX = /\.(svg|pdf|tif|tiff|gif)(\?|$)/i;

const KNOWN_BAD_URLS_REGEX =
  /(Medizinal-Pflanzen|Zingiber_malaysianum|Pomegranate_Juice|Hierbabuena|ArmenianStamps|Guatemala-1376|Tree1\.JPG|Unk_desert_flower|Westcoastlady|Flinker_Heinrich|Babai\.jpg|Moimoi\.JPG|Eat267\.jpg|Forra%C3%A7ao|Blanco1\.|Naturalis_Biodiversity_Center|GH0306|AM_AK289761)/i;

const GENUS_SYNONYMS: Record<string, string[]> = {
  calathea: ['goeppertia', 'calathea', 'maranta', 'ctenanthe', 'stromanthe'],
  goeppertia: ['goeppertia', 'calathea'],
  sansevieria: ['sansevieria', 'dracaena'],
  dracaena: ['dracaena', 'sansevieria', 'pleomele'],
  epipremnum: ['epipremnum', 'pothos', 'scindapsus', 'money_plant'],
  nelumbo: ['nelumbo', 'lotus'],
  nymphaea: ['nymphaea', 'waterlily', 'water_lily'],
  dendrobium: ['dendrobium', 'orchid'],
  phalaenopsis: ['phalaenopsis', 'orchid'],
  rosa: ['rosa', 'rose'],
  hibiscus: ['hibiscus'],
  adenium: ['adenium'],
  monstera: ['monstera'],
  philodendron: ['philodendron'],
  thaumatophyllum: ['thaumatophyllum', 'philodendron'],
  aglaonema: ['aglaonema'],
  caladium: ['caladium'],
  anthurium: ['anthurium'],
  syngonium: ['syngonium'],
  alocasia: ['alocasia', 'colocasia', 'xanthosoma'],
  colocasia: ['colocasia', 'alocasia'],
  codiaeum: ['codiaeum', 'croton'],
  plumeria: ['plumeria'],
  bougainvillea: ['bougainvillea'],
  euphorbia: ['euphorbia'],
  zamioculcas: ['zamioculcas'],
  ficus: ['ficus'],
  begonia: ['begonia'],
  hoya: ['hoya'],
  platycerium: ['platycerium'],
  nephrolepis: ['nephrolepis', 'fern'],
  peperomia: ['peperomia'],
  maranta: ['maranta', 'calathea', 'stromanthe', 'ctenanthe'],
  gymnocalycium: ['gymnocalycium', 'cactus'],
  astrophytum: ['astrophytum', 'cactus'],
  mammillaria: ['mammillaria', 'cactus'],
  haworthia: ['haworthia', 'haworthiopsis'],
  echeveria: ['echeveria'],
  agave: ['agave'],
  spathiphyllum: ['spathiphyllum', 'peace_lily'],
  ocimum: ['ocimum', 'rosmarinus', 'salvia', 'lavandula', 'mentha', 'thymus'],
  urceolina: ['urceolina', 'eucharis'],
  kroenleinia: ['kroenleinia', 'echinocactus'],
  magnolia: ['magnolia', 'michelia'],
  kumara: ['kumara', 'aloe'],
  combretum: ['combretum', 'quisqualis'],
  cupressus: ['cupressus', 'hesperocyparis'],
  chrysalidocarpus: ['chrysalidocarpus', 'dypsis'],
  dypsis: ['dypsis', 'chrysalidocarpus'],
  coleus: ['coleus', 'plectranthus', 'solenostemon'],
};

const NON_TAXON_CAPITALIZED_WORDS = new Set([
  'img', 'dsc', 'dcim', 'pxl', 'photo', 'image', 'picture', 'garden', 'botanical',
  'flower', 'plant', 'leaf', 'leaves', 'green', 'white', 'pink', 'red', 'yellow',
  'purple', 'variegata', 'variegated', 'hybrid', 'cultivar', 'potted', 'indoor',
  'closeup', 'close', 'macro', 'flora', 'thai', 'thailand', 'bangkok', 'chiang',
  'kew', 'royal', 'national', 'park', 'wikimedia', 'commons', 'wikipedia', 'file',
  'starr', 'cult', 'hort', 'kirstenbosch', 'conservatory', 'greenhouse', 'tropical',
  'asian', 'chinese', 'african', 'mexican', 'american', 'australian', 'japanese',
  'money', 'peace', 'swiss', 'golden', 'silver', 'giant', 'sacred', 'living',
  'painted', 'wild', 'trees', 'fleurs', 'blossoms', 'spotted', 'potted',
]);

const IGNORE_SPECIES_TOKENS = new Set([
  'var', 'subsp', 'cv', 'flower', 'flowers', 'leaf', 'leaves', 'plant', 'plants',
  'fruit', 'tree', 'vine', 'bush', 'garden', 'park', 'closeup', 'macro', 'zoom',
  'cultivar', 'hybrid', 'spec', 'spp', 'fence', 'habitat', 'habitus', 'flor',
  'folio', 'foliage', 'in', 'at', 'of', 'and', 'from', 'the',
]);

export function normalizeBinomialSearch(scientificName: string): string {
  return scientificName
    .replace(/[×✕]/g, ' ')
    .replace(/['"].*?['"]/g, '')
    .replace(/\b(var\.|subsp\.|f\.|cv\.)\b.*$/i, '')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .join(' ');
}

function normalizeWikiTitle(scientificName: string): string {
  const clean = normalizeBinomialSearch(scientificName);
  if (!clean) return '';
  return clean.split(/\s+/).join('_');
}

function getAcceptedGenera(targetScientificName?: string): Set<string> {
  const set = new Set<string>();
  if (!targetScientificName) return set;
  const clean = normalizeBinomialSearch(targetScientificName).toLowerCase();
  const genus = clean.split(/\s+/)[0];
  if (!genus) return set;
  set.add(genus);
  for (const syn of GENUS_SYNONYMS[genus] || []) {
    set.add(syn);
  }
  return set;
}

/**
 * Prevents cross-species mismatches such as Zingiber_malaysianum.jpg appearing for Syngonium,
 * or Platycerium_grande appearing for Platycerium coronarium.
 */
function hasWrongSpeciesInFilename(
  decodedUrl: string,
  titleOrContext: string,
  targetScientificName?: string
): boolean {
  if (!targetScientificName) return false;
  if (decodedUrl.startsWith('/src/') || decodedUrl.includes('inaturalist')) return false;
  const acceptedGenera = getAcceptedGenera(targetScientificName);
  if (acceptedGenera.size === 0) return false;

  const targetLower = normalizeBinomialSearch(targetScientificName).toLowerCase();
  const targetTokens = targetLower.split(/\s+/);
  const targetGenus = targetTokens[0] || '';
  const targetSpecies = targetTokens[1] || '';
  const filename = decodedUrl.split('/').pop()?.split('?')[0] || '';
  const filenameLower = filename.toLowerCase();
  const contextLower = `${filenameLower} ${titleOrContext.toLowerCase()}`;

  // If the filename itself contains a binomial pattern "Othergenus_species" that is NOT accepted
  const binomialMatch = filename.match(/(?:^|[^a-zA-Z])([A-Z][a-z]{3,})[_\s.-]([a-z]{3,})(?:[^a-zA-Z]|$)/);
  if (binomialMatch) {
    const foundGenus = binomialMatch[1].toLowerCase();
    const foundSpecies = binomialMatch[2].toLowerCase();
    if (!NON_TAXON_CAPITALIZED_WORDS.has(foundGenus)) {
      if (!acceptedGenera.has(foundGenus)) {
        const hasTargetInText = Array.from(acceptedGenera).some((g) =>
          contextLower.includes(g)
        );
        if (!hasTargetInText || !filenameLower.includes(targetGenus)) {
          return true;
        }
      } else if (
        targetSpecies &&
        foundSpecies !== targetSpecies &&
        foundSpecies.length >= 4 &&
        !IGNORE_SPECIES_TOKENS.has(foundSpecies) &&
        !foundSpecies.startsWith(targetSpecies.slice(0, 5)) &&
        !targetSpecies.startsWith(foundSpecies.slice(0, 5))
      ) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Computes an aesthetic showcase quality score (0-120), returning -1 for
 * herbarium sheets, scientific diagrams, tiny thumbnails, wrong-species files, or dark/blurry photos.
 */
export function scoreMediaCandidate(input: {
  url: string;
  tier: MediaTier;
  targetScientificName?: string;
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
  if (KNOWN_BAD_URLS_REGEX.test(url)) return -1;

  // Reject tiny iNaturalist or Wikimedia filename thumbnails (avoid matching thumb.wikimedia.org host)
  if (/\/(square|small|thumb)\.(jpe?g|png|webp|gif)(\?|$)/i.test(url)) return -1;
  const thumbWidthMatch = url.match(/\/(\d{2,4})px-/);
  if (thumbWidthMatch && Number(thumbWidthMatch[1]) < 450) return -1;

  let decodedUrl = url;
  try {
    decodedUrl = decodeURIComponent(url);
  } catch {
    // keep raw url if malformed percent-encoding
  }

  const titleAndMeta = `${input.titleOrContext || ''} ${input.attribution || ''}`;
  const combinedText = `${decodedUrl} ${titleAndMeta}`;

  if (REJECT_TEXT_REGEX.test(combinedText)) return -1;
  if (
    hasWrongSpeciesInFilename(
      decodedUrl,
      titleAndMeta,
      input.targetScientificName
    )
  ) {
    return -1;
  }

  const w = input.width ?? 0;
  const h = input.height ?? 0;
  if (w > 0 && w < 460) return -1;
  if (h > 0 && h < 340) return -1;
  if (w > 0 && h > 0) {
    const ratio = w / h;
    if (ratio < 0.48 || ratio > 2.15) return -1;
  }

  // Strictly prioritize Wikipedia Lead & Wikimedia Commons over iNaturalist & GBIF fallback
  let score = 0;
  switch (input.tier) {
    case 'local':
      score = 110;
      break;
    case 'wikipedia_lead':
      score = 95;
      break;
    case 'commons_featured':
      score = 94;
      break;
    case 'commons_quality':
      score = 88;
      break;
    case 'commons_standard':
      score = 76;
      break;
    case 'inat_hq':
      score = 60;
      break;
    case 'gbif_fallback':
      score = 28;
      break;
  }

  if (input.isFeatured) score = Math.max(score, 95);
  else if (input.isQuality) score = Math.max(score, 88);
  else if (input.isValued) score = Math.max(score, 82);

  // Bonus if target genus explicitly appears in filename or title
  if (input.targetScientificName) {
    const accepted = getAcceptedGenera(input.targetScientificName);
    const filenameLower = decodedUrl.split('/').pop()?.toLowerCase() || '';
    if (Array.from(accepted).some((g) => filenameLower.includes(g))) {
      score += 6;
    }
  }

  // Sharpness & resolution bonus
  if (w >= 1200 && h >= 900) score += 7;
  else if (w >= 800 && h >= 600) score += 4;
  else if (w > 0 && w < 640) score -= 14;

  // Card portrait/editorial framing bonus (4:5 to 4:3)
  if (w > 0 && h > 0) {
    const ratio = w / h;
    if (ratio >= 0.7 && ratio <= 1.45) score += 5;
    else if (ratio > 1.7 || ratio < 0.6) score -= 9;
  }

  if (SHOWCASE_POSITIVE_REGEX.test(combinedText)) score += 4;
  if (NON_PLANT_SUBJECT_REGEX.test(combinedText)) score -= 50;
  if (LOW_APPEAL_REGEX.test(combinedText)) score -= 35;

  // Penalize non-large iNaturalist fallback URLs
  if (input.tier === 'inat_hq' && /\/medium\./i.test(url)) {
    score -= 12;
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
        description?: string;
        thumbnail?: { source?: string; width?: number; height?: number };
        originalimage?: { source?: string; width?: number; height?: number };
      };

      let url = data.thumbnail?.source || data.originalimage?.source;
      const width = data.originalimage?.width ?? data.thumbnail?.width;
      const height = data.originalimage?.height ?? data.thumbnail?.height;

      if (url && /\/\d{2,4}px-/.test(url)) {
        url = url.replace(/\/\d{2,4}px-/, '/800px-');
      }
      if (url) {
        url = url.split('?')[0];
      }
      if (!url) continue;

      const score = scoreMediaCandidate({
        url,
        tier: 'wikipedia_lead',
        targetScientificName: scientificName,
        titleOrContext: `${data.title || title} ${data.description || ''}`,
        attribution: `Wikipedia Lead (${lang}.wikipedia.org)`,
        width,
        height,
      });

      if (score >= 55) {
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
      // Try next Wikipedia edition
    }
  }
  return results;
}

export async function fetchWikimediaCommonsShowcase(
  scientificName: string,
  limit = 8
): Promise<ResolvedMediaItem[]> {
  const clean = normalizeBinomialSearch(scientificName);
  if (!clean) return [];
  const acceptedGenera = getAcceptedGenera(scientificName);

  try {
    const params = new URLSearchParams({
      action: 'query',
      format: 'json',
      generator: 'search',
      gsrnamespace: '6',
      gsrsearch: `"${clean}" -herbarium -specimen -map -diagram`,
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

      const rawUrl = info.thumburl || info.url;
      const url = rawUrl && rawUrl.includes('wikimedia.org/') ? rawUrl.split('?')[0] : rawUrl;
      if (!url) continue;

      const cats = info.extmetadata?.Categories?.value || '';
      const desc = (info.extmetadata?.ImageDescription?.value || '').replace(/<[^>]+>/g, ' ');
      const artist = (info.extmetadata?.Artist?.value || '').replace(/<[^>]+>/g, ' ').trim();
      const pageTitleLower = (page.title || '').toLowerCase();
      const urlLower = url.toLowerCase();

      // Ensure the Commons file itself relates to the target genus or accepted synonym
      const matchesGenus = Array.from(acceptedGenera).some(
        (g) =>
          pageTitleLower.includes(g) ||
          urlLower.includes(g) ||
          desc.toLowerCase().includes(g) ||
          cats.toLowerCase().includes(g)
      );
      if (!matchesGenus) continue;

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
        targetScientificName: scientificName,
        titleOrContext: `${page.title || ''} ${desc} ${cats}`,
        attribution: artist || 'Wikimedia Commons',
        width: info.width,
        height: info.height,
        isFeatured,
        isQuality,
        isValued,
      });

      if (score >= 55) {
        candidates.push({
          url,
          source: 'inaturalist',
          attribution: artist ? `${artist} · Wikimedia Commons` : 'Wikimedia Commons',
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
  const acceptedGenera = getAcceptedGenera(scientificName);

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
        name?: string;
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
      const taxonGenus = (row.name || '').toLowerCase().split(/\s+/)[0];
      if (acceptedGenera.size > 0 && taxonGenus && !acceptedGenera.has(taxonGenus)) {
        continue;
      }
      const photo = row.default_photo;
      if (!photo) continue;
      const rawUrl = photo.large_url || photo.medium_url || photo.url;
      if (!rawUrl) continue;
      const upgradedUrl = rawUrl.replace(/\/(square|small|medium)\./i, '/large.');
      const dims = photo.original_dimensions;

      const score = scoreMediaCandidate({
        url: upgradedUrl,
        tier: 'inat_hq',
        targetScientificName: scientificName,
        titleOrContext: row.name,
        attribution: photo.attribution || 'iNaturalist',
        width: dims?.width,
        height: dims?.height,
      });

      if (score >= 48) {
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
 * Strictly used as a fallback ONLY when Wikipedia Lead, Wikimedia Commons,
 * and iNaturalist fail to supply showcase images. Herbariums and diagrams are still rejected.
 */
export async function fetchGbifFallbackMedia(
  scientificName: string
): Promise<ResolvedMediaItem[]> {
  const binomial = normalizeBinomialSearch(scientificName);
  if (!binomial) return [];

  try {
    const matchRes = await fetch(
      `https://api.gbif.org/v1/species/match?name=${encodeURIComponent(binomial)}`,
      { signal: AbortSignal.timeout(4000), headers: { Accept: 'application/json' } }
    );
    if (!matchRes.ok) return [];
    const matchData = (await matchRes.json()) as { usageKey?: number; genus?: string };
    if (!matchData.usageKey) return [];

    const occRes = await fetch(
      `https://api.gbif.org/v1/occurrence/search?taxonKey=${matchData.usageKey}&mediaType=StillImage&limit=8`,
      { signal: AbortSignal.timeout(4500), headers: { Accept: 'application/json' } }
    );
    if (!occRes.ok) return [];
    const occData = (await occRes.json()) as {
      results?: Array<{
        basisOfRecord?: string;
        media?: Array<{
          identifier?: string;
          creator?: string;
          rightsHolder?: string;
        }>;
      }>;
    };

    const out: ResolvedMediaItem[] = [];
    for (const occ of occData.results || []) {
      // Strictly reject preserved herbarium specimens from GBIF
      if (occ.basisOfRecord === 'PRESERVED_SPECIMEN' || occ.basisOfRecord === 'FOSSIL_SPECIMEN') {
        continue;
      }
      for (const m of occ.media || []) {
        if (!m.identifier) continue;
        const score = scoreMediaCandidate({
          url: m.identifier,
          tier: 'gbif_fallback',
          targetScientificName: scientificName,
          attribution: m.rightsHolder || m.creator || 'GBIF Human Observation',
        });
        if (score >= 20) {
          out.push({
            url: m.identifier,
            source: 'gbif',
            attribution: m.rightsHolder || m.creator || 'GBIF Human Observation',
            score,
            tier: 'gbif_fallback',
          });
        }
      }
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Resolves and ranks showcase images across:
 * 1) Wikipedia Lead
 * 2) Wikimedia Commons Featured / Quality / Standard
 * 3) HQ iNaturalist
 * 4) GBIF Human Observations (strictly fallback when < 2 results found)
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
    fetchWikimediaCommonsShowcase(scientificName, 8),
    fetchINatScoredPhotos(scientificName),
  ]);

  const pool: ResolvedMediaItem[] = [];
  if (wikiRes.status === 'fulfilled') pool.push(...wikiRes.value);
  if (commonsRes.status === 'fulfilled') pool.push(...commonsRes.value);
  if (inatRes.status === 'fulfilled') pool.push(...inatRes.value);

  // Use GBIF ONLY as fallback if top tiers yield fewer than 2 valid images for this exact species
  if (pool.length < 2) {
    const gbifFallback = await fetchGbifFallbackMedia(scientificName);
    pool.push(...gbifFallback);
  }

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
 * Cleans up known invalid botanical plate images and upgrades missing/GBIF-only
 * photos strictly for that exact verified species without modifying sourceOrigin.
 */
export async function upgradePlantShowcaseMedia(batchLimit = 24): Promise<void> {
  if (hydrationPromise) return hydrationPromise;

  hydrationPromise = (async () => {
    try {
      // Clear any known invalid / mismatched botanical-plate or non-plant images
      await db
        .update(plants)
        .set({ imageUrl: null, galleryUrls: [] })
        .where(
          sql`${plants.imageUrl} ~* '(Medizinal-Pflanzen|Zingiber_malaysianum|Pomegranate_Juice|Hierbabuena|ArmenianStamps|Guatemala-1376|Tree1\\.JPG|Blanco1\\.|Naturalis_Biodiversity_Center|GH0306|AM_AK289761)'`
        );

      const candidates = await db
        .select({
          id: plants.id,
          scientificName: plants.scientificName,
          imageUrl: plants.imageUrl,
        })
        .from(plants)
        .where(
          or(
            isNull(plants.imageUrl),
            like(plants.imageUrl, '%gbif%')
          )
        )
        .limit(batchLimit * 4);

      if (candidates.length === 0) return;

      // Group strictly by exact species binomial (never cross-clone to other species)
      const byBinomial = new Map<string, string>();
      for (const c of candidates) {
        const key = normalizeBinomialSearch(c.scientificName).toLowerCase();
        if (key && !byBinomial.has(key)) {
          byBinomial.set(key, c.scientificName);
        }
        if (byBinomial.size >= batchLimit) break;
      }

      await Promise.allSettled(
        Array.from(byBinomial.entries()).map(async ([binomialLower, sampleScientific]) => {
          const gallery = await resolveShowcaseGallery(sampleScientific);
          const best = gallery[0];
          if (!best) return;

          const galleryJson = gallery.slice(0, 6).map((g) => ({
            url: g.url,
            source: g.source,
            attribution: g.attribution,
          }));

          await db
            .update(plants)
            .set({
              imageUrl: best.url,
              galleryUrls: galleryJson,
            })
            .where(
              sql`lower(trim(${plants.scientificName})) = ${binomialLower} and (${plants.imageUrl} is null or ${plants.imageUrl} like '%gbif%')`
            );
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
