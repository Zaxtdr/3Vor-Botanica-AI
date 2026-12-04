import { and, asc, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { plantIssues, plants, thaiMarketIndex } from '../db/schema.ts';
import {
  catalogSeedToPlantRecord,
  ensurePlantsSeeded,
  findCatalogPlantFallback,
  isTransientDbUnavailableError,
  loadVerifiedCatalog,
} from '../db/seed.ts';
import {
  computeFuzzyTermScore,
  normalizeThaiSearchToken,
  stripThaiMarks,
} from '../lib/plantText.ts';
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
  type ResolvedMediaItem,
} from './plantMedia.service.ts';

const SIGNATURE_HOMEPAGE_SLUGS: string[] = [
  'monstera-thai-constellation',
  'ficus-lyrata',
  'philodendron-billietiae',
  'alocasia-frydek',
  'anthurium-clarinervium',
  'spathiphyllum-wallisii',
  'epipremnum-aureum-marble',
  'zamioculcas-zamiifolia',
  'aglaonema-siam-aurora',
  'calathea-orbifolia',
  'philodendron-pink-princess',
  'monstera-adansonii',
  'alocasia-reginula',
  'anthurium-crystallinum',
  'ficus-elastica-tineke',
  'dracaena-trifasciata',
  'philodendron-gloriosum',
  'alocasia-cuprea',
  'caladium-bicolor-thai',
  'peperomia-obtusifolia',
  'dypsis-lutescens',
  'anthurium-andraeanum',
  'echeveria-elegans',
  'haworthia-cooperi',
  'gardenia-jasminoides',
  'jasminum-sambac',
  'hibiscus-rosa-sinensis',
  'plumeria-rubra',
  'epipremnum-pinnatum',
  'astrophytum-asterias',
];

const SIGNATURE_RANK_BY_SLUG = new Map<string, number>(
  SIGNATURE_HOMEPAGE_SLUGS.map((slug, idx) => [slug, SIGNATURE_HOMEPAGE_SLUGS.length - idx])
);

const THAI_BOTANICAL_SYNONYMS: Array<[RegExp, string]> = [
  [/เดซี่|เดซี|daisy/i, 'Bellis'],
  [/มอนสเตอร่า|มอนสเตอรา|ไทคอน|อัลโบ้|เดลิซิโอซา/i, 'Monstera'],
  [/ฟิโล|ฟิลโล|ก้านส้ม|บิลลี่|เบอร์ลมาร์กซ์|หูช้าง/i, 'Philodendron'],
  [/บอนสี|ชายชล|อิเหนา|ฮกหลง|เมืองเกาะเกร็ด/i, 'Caladium bicolor'],
  [/อโลคาเซีย|อโรคาเซีย|แก้วหน้าม้า|ฟรายเด็ก|ดราก้อนสเกล/i, 'Alocasia'],
  [/โคโลคาเซีย|บอนดำ|แบล็คเมจิก/i, 'Colocasia'],
  [/เงินไหลมา|ออมเงิน|ออมทอง|ออมนาค/i, 'Syngonium podophyllum'],
  [/อโกลนีมา|แก้วกาญจนา|บัลลังก์|รวยรายวัน|แสงเงินแสงทอง/i, 'Aglaonema'],
  [/หน้าวัว/i, 'Anthurium'],
  [/ลิ้นมังกร|ดาบพระอินทร์/i, 'Dracaena trifasciata'],
  [/กวักมรกต|กวกมรกต/i, 'Zamioculcas zamiifolia'],
  [/ยิมโน|ด่าง|lb2178|t-rex/i, 'Gymnocalycium mihanovichii'],
  [/แอสโตร|วีไทป์|ซูเปอร์คาบูโตะ/i, 'Astrophytum asterias'],
  [/แมมมิลลาเรีย|แมมขนแกะ|แมมนิ้วทอง/i, 'Mammillaria'],
  [/ฮาโวเทีย|ม้าเวียน/i, 'Haworthia'],
  [/กุหลาบหิน/i, 'Echeveria'],
  [/ชวนชม|เพชรบ้านนา|ยักษ์ญี่ปุ่น/i, 'Adenium obesum'],
  [/โป๊ยเซียน/i, 'Euphorbia milii'],
  [/โกสน/i, 'Codiaeum variegatum'],
  [/ชบา/i, 'Hibiscus rosa-sinensis'],
  [/ลีลาวดี|ลั่นทม/i, 'Plumeria'],
  [/เฟื่องฟ้า/i, 'Bougainvillea'],
  [/พุดซ้อน|พุดพิชญา|พุดศุภโชค|พุดสุภโชค/i, 'Gardenia jasminoides'],
  [/บัวหลวง|บัวฉัตร|สัตตบงกช/i, 'Nelumbo nucifera'],
  [/บัวผัน|บัวฝรั่ง|มังคลอุบล/i, 'Nymphaea'],
  [/กุหลาบ|มาโซระ|มิยาบิ|จูเลียต/i, 'Rosa'],
  [/กล้วยไม้|ช้างกระ|แวนด้า|แคทลียา|ฟาแลน|รองเท้านารี|เอื้อง/i, 'Dendrobium'],
  [/ยางอินเดีย/i, 'Ficus elastica'],
  [/ไทรใบสัก|ไทใบสัก/i, 'Ficus lyrata'],
  [/คล้า|แววมยุรา/i, 'Goeppertia'],
  [/บีโกเนีย/i, 'Begonia'],
  [/โฮย่า/i, 'Hoya'],
  [/ชายผ้าสีดา|เฟิร์น/i, 'Platycerium'],
  [/เดหลี|เดลี/i, 'Spathiphyllum'],
  [/พลูด่าง|ราชินีหินอ่อน/i, 'Epipremnum aureum'],
  [/เปปเปอร์โรเมีย/i, 'Peperomia'],
  [/วาสนา/i, 'Dracaena'],
  [/เสน่ห์จันทร์|ว่าน/i, 'Homalomena'],
  [/โรสแมรี่/i, 'Salvia rosmarinus'],
  [/ลาเวนเดอร์/i, 'Lavandula'],
  [/สนหอม|หลิวหอม|หลิวทอง/i, 'Melaleuca'],
  [/สนเกรวิลเลีย|เกรวิลเลีย|ซิลเวอร์โอ๊ก/i, 'Grevillea'],
  [/สนฉัตร/i, 'Araucaria heterophylla'],
  [/สนเลมอน|โกลด์เครสต์/i, 'Cupressus macrocarpa'],
  [/สนบลู/i, 'Hesperocyparis arizonica'],
  [/สนมังกร/i, 'Juniperus chinensis'],
  [/ล่ำซำ|หูหนู/i, 'Diospyros buxifolia'],
  [/หูกระจง|แผ่บารมี/i, 'Terminalia ivorensis'],
  [/แคนา/i, 'Dolichandrone serrulata'],
  [/ปีบ|กาสะลอง/i, 'Millingtonia hortensis'],
  [/คุณนายตื่นสาย|แพรเซี่ยงไฮ้/i, 'Portulaca'],
  [/ทองอุไร|เหลืองอุไร/i, 'Tecoma stans'],
  [/พุดเศรษฐีสยาม|พุดกังหัน/i, 'Tabernaemontana pachysiphon'],
  [/พุดน้ำบุศย์/i, 'Gardenia carinata'],
  [/คริสติน่า/i, 'Syzygium myrtifolium'],
  [/พยับหมอก/i, 'Plumbago auriculata'],
  [/กระดุมทอง/i, 'Sphagneticola trilobata'],
  [/หนวดปลาดุก/i, 'Ophiopogon japonicus'],
  [/พวงคราม/i, 'Petrea volubilis'],
  [/เล็บมือนาง/i, 'Combretum indicum'],
  [/มังกรคาบแก้ว/i, 'Clerodendrum thomsoniae'],
  [/ชมพูพันธุ์ทิพย์/i, 'Tabebuia rosea'],
  [/เหลืองปรีดียาธร/i, 'Tabebuia aurea'],
  [/แก้วเจ้าจอม/i, 'Guaiacum officinale'],
  [/มะกอกโอลีฟ|โอลีฟ/i, 'Olea europaea'],
  [/ปาล์มหางกระรอก/i, 'Wodyetia bifurcata'],
  [/ปาล์มแชมเปญ/i, 'Hyophorbe lagenicaulis'],
  [/หมากเหลือง/i, 'Chrysalidocarpus lutescens'],
  [/จั๋ง/i, 'Rhapis excelsa'],
  [/เข็ม/i, 'Ixora chinensis'],
  [/รวยไม่เลิก/i, 'Ledebouria socialis'],
  [/หนุมานนั่งแท่น/i, 'Jatropha podagrica'],
  [/นางกวัก/i, 'Alocasia cucullata'],
  [/เคราฤาษี|หนวดฤาษี/i, 'Tillandsia usneoides'],
  [/แว่นแก้ว/i, 'Hydrocotyle umbellata'],
];

const FUZZY_QUERY_ALIASES: Array<[RegExp, string[]]> = [
  [/เดซี่|เดซี|daisy/i, ['daisy', 'เดซี่', 'bellis', 'เยอบีร่า', 'เบญจมาศ', 'กระดุมทอง']],
  [/มอนสเตอร|monstera/i, ['monstera', 'มอนสเตอร่า', 'พลูฉลุ']],
  [/ฟิโล|philodendron/i, ['philodendron', 'ฟิโลเดนดรอน']],
  [/อโลคา|อโรคา|alocasia/i, ['alocasia', 'อโลคาเซีย', 'บอนกระดาด', 'นางกวัก']],
  [/fiddle|ไทรใบสัก/i, ['ficus lyrata', 'ไทรใบสัก', 'fiddle leaf fig']],
  [/peace\s*lily|เดหลี/i, ['spathiphyllum', 'peace lily', 'เดหลี']],
  [/pothos|พลูด่าง/i, ['epipremnum', 'pothos', 'พลูด่าง']],
  [/zz\s*plant|กวักมรกต/i, ['zamioculcas', 'zz plant', 'กวักมรกต']],
];

function escapeLikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, '\\$&');
}

function expandThaiQueryForExternalApis(q: string): string {
  const trimmed = q.trim();
  if (!trimmed) return '';
  if (/^[a-z0-9\s.'-]+$/i.test(trimmed)) return trimmed;
  for (const [pattern, scientific] of THAI_BOTANICAL_SYNONYMS) {
    if (pattern.test(trimmed)) {
      return scientific;
    }
  }
  return trimmed;
}

interface FuzzyDirectoryEntry {
  id: number;
  slug: string;
  category: string;
  lightLevel: string;
  waterNeed: string;
  difficultyLevel: string;
  petSafe: boolean;
  isThaiMarket: boolean;
  isFeatured: boolean;
  thaiMarketRank: number;
  hasImage: boolean;
  terms: string[];
}

let fuzzyDirectoryCache: { entries: FuzzyDirectoryEntry[]; expiresAt: number } | null = null;
const FUZZY_CACHE_TTL_MS = 10 * 60 * 1000;

export function invalidateSearchDirectoryCache(): void {
  fuzzyDirectoryCache = null;
}

async function getFuzzyDirectory(): Promise<FuzzyDirectoryEntry[]> {
  if (fuzzyDirectoryCache && fuzzyDirectoryCache.expiresAt > Date.now()) {
    return fuzzyDirectoryCache.entries;
  }

  const [plantRows, marketRows] = await Promise.all([
    db
      .select({
        id: plants.id,
        slug: plants.slug,
        category: plants.category,
        lightLevel: plants.lightLevel,
        waterNeed: plants.waterNeed,
        difficultyLevel: plants.difficultyLevel,
        petSafe: plants.petSafe,
        isThaiMarket: plants.isThaiMarket,
        isFeatured: plants.isFeatured,
        thaiMarketRank: plants.thaiMarketRank,
        imageUrl: plants.imageUrl,
        commonNameTh: plants.commonNameTh,
        commonNameEn: plants.commonNameEn,
        tradeName: plants.tradeName,
        scientificName: plants.scientificName,
        otherNamesTh: plants.otherNamesTh,
        marketNames: plants.marketNames,
        nurseryNames: plants.nurseryNames,
        aliases: plants.aliases,
        synonyms: plants.synonyms,
      })
      .from(plants)
      .where(eq(plants.isPublished, true)),
    db
      .select({
        plantId: thaiMarketIndex.plantId,
        marketTerm: thaiMarketIndex.marketTerm,
      })
      .from(thaiMarketIndex),
  ]);

  const extraTermsByPlant = new Map<number, string[]>();
  for (const m of marketRows) {
    const list = extraTermsByPlant.get(m.plantId) ?? [];
    list.push(m.marketTerm);
    extraTermsByPlant.set(m.plantId, list);
  }

  const entries: FuzzyDirectoryEntry[] = plantRows.map((p) => {
    const terms = Array.from(
      new Set(
        [
          p.commonNameTh,
          p.commonNameEn || '',
          p.tradeName || '',
          p.scientificName,
          ...(p.otherNamesTh || []),
          ...(p.marketNames || []),
          ...(p.nurseryNames || []),
          ...(p.aliases || []),
          ...(p.synonyms || []).slice(0, 4),
          ...(extraTermsByPlant.get(p.id) || []),
        ]
          .map((t) => t.trim())
          .filter(Boolean)
      )
    );

    return {
      id: p.id,
      slug: p.slug,
      category: p.category,
      lightLevel: p.lightLevel,
      waterNeed: p.waterNeed,
      difficultyLevel: p.difficultyLevel,
      petSafe: p.petSafe,
      isThaiMarket: p.isThaiMarket,
      isFeatured: p.isFeatured,
      thaiMarketRank: p.thaiMarketRank,
      hasImage: Boolean(p.imageUrl),
      terms,
    };
  });

  fuzzyDirectoryCache = {
    entries,
    expiresAt: Date.now() + FUZZY_CACHE_TTL_MS,
  };
  return entries;
}

async function runFuzzyPlantLookup(
  q: string,
  filters: {
    category?: string;
    light?: string;
    water?: string;
    difficulty?: string;
    petSafe?: boolean;
    thaiMarketOnly?: boolean;
  },
  excludeIds: Set<number>,
  maxResults: number
): Promise<number[]> {
  const trimmed = q.trim();
  if (trimmed.length < 2) return [];

  const directory = await getFuzzyDirectory();
  const expandedQueries = [trimmed];
  for (const [pat, extra] of FUZZY_QUERY_ALIASES) {
    if (pat.test(trimmed)) {
      expandedQueries.push(...extra);
    }
  }
  const strippedMain = stripThaiMarks(trimmed);
  if (strippedMain && !expandedQueries.includes(strippedMain)) {
    expandedQueries.push(strippedMain);
  }

  const scored: Array<{ id: number; score: number }> = [];
  for (const entry of directory) {
    if (excludeIds.has(entry.id)) continue;
    if (filters.category && filters.category !== 'all' && entry.category !== filters.category) continue;
    if (filters.light && filters.light !== 'all' && entry.lightLevel !== filters.light) continue;
    if (filters.water && filters.water !== 'all' && entry.waterNeed !== filters.water) continue;
    if (filters.difficulty && filters.difficulty !== 'all' && entry.difficultyLevel !== filters.difficulty) continue;
    if (filters.petSafe && !entry.petSafe) continue;
    if (filters.thaiMarketOnly && !entry.isThaiMarket) continue;

    let best = 0;
    for (const term of entry.terms) {
      for (const eqQuery of expandedQueries) {
        const s = computeFuzzyTermScore(eqQuery, term);
        if (s > best) best = s;
        if (best >= 0.99) break;
      }
      if (best >= 0.99) break;
    }

    if (best >= 0.56) {
      const rankBonus =
        (entry.hasImage ? 0.04 : 0) +
        (entry.isFeatured ? 0.03 : 0) +
        (entry.isThaiMarket ? 0.02 : 0);
      scored.push({ id: entry.id, score: best + rankBonus });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, maxResults).map((s) => s.id);
}

function normalizeBinomialKey(name: string): string {
  return name
    .replace(/[×✕]/g, ' ')
    .replace(/['"].*?['"]/g, '')
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .slice(0, 2)
    .join(' ');
}

function formatBinomialDisplay(name: string): string {
  const parts = name
    .replace(/[×✕]/g, ' ')
    .replace(/['"].*?['"]/g, '')
    .trim()
    .split(/\s+/)
    .slice(0, 2);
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
    tradeName: plant.tradeName ?? null,
    marketNames: plant.marketNames || [],
    nurseryNames: plant.nurseryNames || [],
    aliases: plant.aliases || [],
    synonyms: plant.synonyms || [],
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
    isThaiMarket: Boolean(plant.isThaiMarket),
    sources: ['local'],
    sourceName: plant.sourceName,
    sourceUrl: plant.sourceUrl,
    sourceId: plant.sourceId,
    localPlant: plant,
  };
}

function searchVerifiedCatalogFallback(params: {
  q: string;
  category?: string;
  light?: string;
  water?: string;
  difficulty?: string;
  petSafe?: boolean;
  thaiMarketOnly?: boolean;
  limit: number;
  offset: number;
}): { rows: PlantRecord[]; totalCount: number } {
  const catalog = loadVerifiedCatalog();
  const qLower = params.q.trim().toLowerCase();
  const tokens = qLower.split(/\s+/).filter(Boolean);
  const isDefaultAllBrowse =
    !qLower &&
    (!params.category || params.category === 'all') &&
    (!params.light || params.light === 'all') &&
    (!params.water || params.water === 'all') &&
    (!params.difficulty || params.difficulty === 'all') &&
    !params.petSafe &&
    !params.thaiMarketOnly;

  const filtered = catalog
    .map((seed, idx) => ({ seed, id: idx + 1 }))
    .filter(({ seed }) => {
      if (params.category && params.category !== 'all' && seed.category !== params.category) return false;
      if (params.light && params.light !== 'all' && seed.lightLevel !== params.light) return false;
      if (params.water && params.water !== 'all' && seed.waterNeed !== params.water) return false;
      if (params.difficulty && params.difficulty !== 'all' && seed.difficultyLevel !== params.difficulty) return false;
      if (params.petSafe && !seed.petSafe) return false;
      if (params.thaiMarketOnly && !seed.isThaiMarket) return false;
      if (tokens.length > 0) {
        const hay = `${seed.commonNameTh} ${seed.commonNameEn || ''} ${seed.tradeName || ''} ${seed.scientificName} ${seed.familyName} ${(seed.otherNamesTh || []).join(' ')} ${(seed.marketNames || []).join(' ')} ${(seed.nurseryNames || []).join(' ')} ${(seed.aliases || []).join(' ')} ${seed.searchText || ''}`.toLowerCase();
        if (!tokens.every((t) => hay.includes(t))) {
          const score = computeFuzzyTermScore(qLower, `${seed.commonNameTh} ${seed.scientificName}`);
          if (score < 0.6) return false;
        }
      }
      return true;
    });

  filtered.sort((a, b) => {
    if (isDefaultAllBrowse) {
      const aSig = SIGNATURE_RANK_BY_SLUG.get(a.seed.slug) ?? 0;
      const bSig = SIGNATURE_RANK_BY_SLUG.get(b.seed.slug) ?? 0;
      if (aSig !== bSig) return bSig - aSig;
    }
    const aFeat = Boolean(a.seed.isFeatured);
    const bFeat = Boolean(b.seed.isFeatured);
    if (aFeat !== bFeat) return aFeat ? -1 : 1;
    const aMarket = Boolean(a.seed.isThaiMarket);
    const bMarket = Boolean(b.seed.isThaiMarket);
    if (aMarket !== bMarket) return aMarket ? -1 : 1;
    const aRank = a.seed.thaiMarketRank ?? 0;
    const bRank = b.seed.thaiMarketRank ?? 0;
    if (aRank !== bRank) return bRank - aRank;
    return a.id - b.id;
  });

  return {
    rows: filtered
      .slice(params.offset, params.offset + params.limit)
      .map(({ seed, id }) => catalogSeedToPlantRecord(seed, id)),
    totalCount: filtered.length,
  };
}

export async function searchUnifiedEncyclopedia(params: {
  q?: string;
  category?: string;
  light?: string;
  water?: string;
  difficulty?: string;
  petSafe?: boolean;
  thaiMarketOnly?: boolean;
  source?: 'all' | 'local' | 'external';
  limit?: number;
  offset?: number;
}): Promise<EncyclopediaSearchResponse> {
  const syncedNow = await ensurePlantsSeeded();
  if (syncedNow) {
    invalidateSearchDirectoryCache();
  }

  const q = (params.q || '').trim();
  const sourceMode = params.source || 'all';
  const limit = Math.min(Math.max(Number(params.limit) || 30, 1), 60);
  const offset = Math.max(Number(params.offset) || 0, 0);

  const hasLocalOnlyFilters =
    Boolean(params.category && params.category !== 'all') ||
    Boolean(params.light && params.light !== 'all') ||
    Boolean(params.water && params.water !== 'all') ||
    Boolean(params.difficulty && params.difficulty !== 'all') ||
    Boolean(params.petSafe) ||
    Boolean(params.thaiMarketOnly);

  const isDefaultAllBrowse = !q && !hasLocalOnlyFilters;

  const baseConditions = [eq(plants.isPublished, true)];
  if (params.category && params.category !== 'all') {
    baseConditions.push(eq(plants.category, params.category));
  }
  if (params.light && params.light !== 'all') {
    baseConditions.push(eq(plants.lightLevel, params.light));
  }
  if (params.water && params.water !== 'all') {
    baseConditions.push(eq(plants.waterNeed, params.water));
  }
  if (params.difficulty && params.difficulty !== 'all') {
    baseConditions.push(eq(plants.difficultyLevel, params.difficulty));
  }
  if (params.petSafe) {
    baseConditions.push(eq(plants.petSafe, true));
  }
  if (params.thaiMarketOnly) {
    baseConditions.push(eq(plants.isThaiMarket, true));
  }

  let localRows: PlantRecord[] = [];
  let totalLocalCount = 0;
  let dbUnavailable = false;

  if (sourceMode !== 'external') {
    try {
      // Dedicated Thai Market Index lookup FIRST when searching
      const marketPriorityByPlantId = new Map<number, number>();
      if (q) {
        const normQ = normalizeThaiSearchToken(q);
        if (normQ) {
          const escapedNormQ = escapeLikePattern(normQ);
          const idxMatches = await db
            .select({
              plantId: thaiMarketIndex.plantId,
              normalizedTerm: thaiMarketIndex.normalizedTerm,
              priority: thaiMarketIndex.priority,
            })
            .from(thaiMarketIndex)
            .where(ilike(thaiMarketIndex.normalizedTerm, `%${escapedNormQ}%`))
            .orderBy(desc(thaiMarketIndex.priority))
            .limit(200);

          for (const m of idxMatches) {
            const exactBoost =
              m.normalizedTerm === normQ
                ? 5000
                : m.normalizedTerm.startsWith(normQ)
                  ? 2000
                  : 0;
            const score = m.priority + exactBoost;
            const prev = marketPriorityByPlantId.get(m.plantId) ?? 0;
            if (score > prev) marketPriorityByPlantId.set(m.plantId, score);
          }
        }

        const tokens = q
          .toLowerCase()
          .split(/\s+/)
          .map((t) => t.trim())
          .filter((t) => t.length > 0)
          .slice(0, 5);

        const matchedIds = Array.from(marketPriorityByPlantId.keys());
        const textTokenConds = tokens
          .map((token) => {
            const pattern = `%${escapeLikePattern(token)}%`;
            return or(
              ilike(plants.searchText, pattern),
              ilike(plants.commonNameTh, pattern),
              ilike(plants.tradeName, pattern),
              ilike(plants.commonNameEn, pattern),
              ilike(plants.scientificName, pattern),
              ilike(plants.familyName, pattern)
            );
          })
          .filter((c): c is NonNullable<typeof c> => Boolean(c));

        if (matchedIds.length > 0 && textTokenConds.length > 0) {
          const combined = or(inArray(plants.id, matchedIds), and(...textTokenConds));
          if (combined) baseConditions.push(combined);
        } else if (matchedIds.length > 0) {
          baseConditions.push(inArray(plants.id, matchedIds));
        } else {
          for (const c of textTokenConds) baseConditions.push(c);
        }
      }

      const [countRow] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(plants)
        .where(and(...baseConditions));
      totalLocalCount = countRow?.count ?? 0;

      if (isDefaultAllBrowse && offset === 0) {
        const featuredRows = (await db
          .select()
          .from(plants)
          .where(and(...baseConditions, eq(plants.isFeatured, true)))
          .orderBy(desc(plants.thaiMarketRank), asc(plants.id))
          .limit(80)) as PlantRecord[];

        const signatureRows: PlantRecord[] = [];
        const nonSignatureRows: PlantRecord[] = [];
        for (const row of featuredRows) {
          if (SIGNATURE_RANK_BY_SLUG.has(row.slug)) {
            signatureRows.push(row);
          } else {
            nonSignatureRows.push(row);
          }
        }
        signatureRows.sort(
          (a, b) =>
            (SIGNATURE_RANK_BY_SLUG.get(b.slug) ?? 0) -
            (SIGNATURE_RANK_BY_SLUG.get(a.slug) ?? 0)
        );

        const ordered = [...signatureRows, ...nonSignatureRows];
        localRows = ordered.slice(0, limit);
      } else if (isDefaultAllBrowse && offset >= 30) {
        localRows = (await db
          .select()
          .from(plants)
          .where(and(...baseConditions, eq(plants.isFeatured, false)))
          .orderBy(
            desc(plants.isThaiMarket),
            desc(plants.thaiMarketRank),
            sql`case when ${plants.imageUrl} is not null then 0 else 1 end`,
            asc(plants.id)
          )
          .limit(limit)
          .offset(Math.max(0, offset - 30))) as PlantRecord[];
      } else if (q) {
        const qExact = q.toLowerCase();
        const qEscaped = escapeLikePattern(qExact);
        const qLower = `%${qEscaped}%`;
        const qPrefix = `${qEscaped}%`;
        const matchedIdList = Array.from(marketPriorityByPlantId.keys());

        const orderClauses = [
          sql`case
            when lower(${plants.commonNameTh}) = ${qExact} then 10
            when lower(coalesce(${plants.tradeName}, '')) = ${qExact} then 9
            when lower(${plants.commonNameTh}) like ${qPrefix} then 8
            when lower(${plants.commonNameTh}) like ${qLower} then 7
            when lower(coalesce(${plants.tradeName}, '')) like ${qLower} then 6
            when lower(coalesce(${plants.commonNameEn}, '')) like ${qLower} or lower(${plants.scientificName}) like ${qLower} then 4
            else 1
          end desc`,
          ...(matchedIdList.length > 0
            ? [
                sql`case when ${plants.id} in (${sql.join(
                  matchedIdList.map((id) => sql`${id}`),
                  sql`, `
                )}) then 1 else 0 end desc`,
              ]
            : []),
          desc(plants.isFeatured),
          desc(plants.isThaiMarket),
          desc(plants.thaiMarketRank),
          sql`case when ${plants.imageUrl} is not null then 0 else 1 end`,
          asc(plants.id),
        ];

        localRows = (await db
          .select()
          .from(plants)
          .where(and(...baseConditions))
          .orderBy(...orderClauses)
          .limit(limit)
          .offset(offset)) as PlantRecord[];

        if (offset === 0 && localRows.length < 12) {
          const alreadyIds = new Set(localRows.map((r) => r.id));
          const fuzzyIds = await runFuzzyPlantLookup(
            q,
            {
              category: params.category,
              light: params.light,
              water: params.water,
              difficulty: params.difficulty,
              petSafe: params.petSafe,
              thaiMarketOnly: params.thaiMarketOnly,
            },
            alreadyIds,
            Math.max(1, limit - localRows.length)
          );
          if (fuzzyIds.length > 0) {
            const fuzzyRows = (await db
              .select()
              .from(plants)
              .where(inArray(plants.id, fuzzyIds))) as PlantRecord[];
            const fuzzyOrder = new Map(fuzzyIds.map((id, idx) => [id, idx]));
            fuzzyRows.sort(
              (a, b) => (fuzzyOrder.get(a.id) ?? 999) - (fuzzyOrder.get(b.id) ?? 999)
            );
            localRows = [...localRows, ...fuzzyRows].slice(0, limit);
            totalLocalCount = Math.max(totalLocalCount, localRows.length);
          }
        }
      } else {
        localRows = (await db
          .select()
          .from(plants)
          .where(and(...baseConditions))
          .orderBy(
            desc(plants.isFeatured),
            desc(plants.isThaiMarket),
            desc(plants.thaiMarketRank),
            sql`case when ${plants.imageUrl} is not null then 0 else 1 end`,
            asc(plants.id)
          )
          .limit(limit)
          .offset(offset)) as PlantRecord[];
      }
    } catch (error) {
      if (isTransientDbUnavailableError(error)) {
        dbUnavailable = true;
        console.warn('[Encyclopedia Search] Database temporarily unavailable; serving verified catalog snapshot.');
        const fallback = searchVerifiedCatalogFallback({
          q,
          category: params.category,
          light: params.light,
          water: params.water,
          difficulty: params.difficulty,
          petSafe: params.petSafe,
          thaiMarketOnly: params.thaiMarketOnly,
          limit,
          offset,
        });
        localRows = fallback.rows;
        totalLocalCount = fallback.totalCount;
      } else {
        throw new Error('Database query failed. Please try again later.', { cause: error });
      }
    }
  }

  // Hydrate missing images on-the-fly for visible results if needed (only when DB is reachable)
  const rowsMissingImages = dbUnavailable ? [] : localRows.filter((r) => !r.imageUrl).slice(0, 6);
  if (rowsMissingImages.length > 0) {
    await Promise.allSettled(
      rowsMissingImages.map(async (row) => {
        const gallery = await resolveShowcaseGallery(row.scientificName);
        const best = gallery[0];
        if (!best) return;
        row.imageUrl = best.url;
        row.galleryUrls = gallery.slice(0, 6).map((g) => ({
          url: g.url,
          source: g.source,
          attribution: g.attribution,
        }));
        await db
          .update(plants)
          .set({
            imageUrl: row.imageUrl,
            galleryUrls: row.galleryUrls,
          })
          .where(eq(plants.id, row.id))
          .catch(() => {});
      })
    );
  }

  // Note: allow distinct Thai cultivars (with unique slugs) to all appear in local results!
  const items: EncyclopediaSearchItem[] = localRows.map(mapLocalPlantToSearchItem);
  const localItemByBinomial = new Map<string, EncyclopediaSearchItem>();
  for (const item of items) {
    const key = normalizeBinomialKey(item.scientificName);
    if (!localItemByBinomial.has(key)) {
      localItemByBinomial.set(key, item);
    }
  }

  let inatResults: INatSearchItem[] = [];
  let gbifResults: GbifSearchSpeciesItem[] = [];

  // Query iNaturalist + GBIF on page 1 when searching and either external-only or local matches are limited
  const shouldFetchExternal =
    offset === 0 &&
    q.length >= 2 &&
    !hasLocalOnlyFilters &&
    (sourceMode === 'external' || (sourceMode === 'all' && items.length < 12));

  if (shouldFetchExternal) {
    const externalQuery = expandThaiQueryForExternalApis(q);
    const [inatRes, gbifRes] = await Promise.allSettled([
      searchINatTaxa(externalQuery, 8),
      searchGbifSpecies(externalQuery, 8),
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
      const localMatch = localItemByBinomial.get(key);
      if (localMatch && sourceMode !== 'external') {
        localMatch.inatId = inat.id;
        localMatch.observationsCount = inat.observationsCount;
        if (!localMatch.sources.includes('inaturalist')) {
          localMatch.sources.push('inaturalist');
        }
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
      const localMatch = localItemByBinomial.get(key);
      if (localMatch && sourceMode !== 'external') {
        localMatch.gbifKey = gbif.usageKey;
        if (!localMatch.sources.includes('gbif')) {
          localMatch.sources.push('gbif');
        }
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
                targetScientificName: ext.canonicalName,
                attribution: 'iNaturalist',
              });
              if (inatScore >= 48) {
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

        if (curated && !curated.isOrnamentalOrUsefulForThaiUser) {
          continue;
        }

        const extSourceName = ext.inatId ? 'iNaturalist' : 'GBIF';
        const extSourceId = ext.inatId ? String(ext.inatId) : String(ext.gbifKey || ext.canonicalName);
        const extSourceUrl = ext.inatId
          ? `https://www.inaturalist.org/taxa/${ext.inatId}`
          : `https://www.gbif.org/species/${ext.gbifKey}`;
        const verifiedDisplayName =
          ext.rawCommonNameTh || ext.rawCommonNameEn || ext.canonicalName;

        items.push({
          id: ext.inatId ? `inat:${ext.inatId}` : `gbif:${ext.gbifKey}`,
          inatId: ext.inatId,
          gbifKey: ext.gbifKey,
          accessionCode: ext.inatId ? `iNat-${ext.inatId}` : `GBIF-${ext.gbifKey}`,
          commonNameTh: verifiedDisplayName,
          commonNameEn: ext.rawCommonNameEn || curated?.commonNameEn || null,
          tradeName: ext.rawCommonNameTh || null,
          aliases: ext.rawCommonNameTh ? [ext.rawCommonNameTh] : [],
          synonyms: [ext.canonicalName],
          scientificName: ext.scientificName,
          canonicalName: formatBinomialDisplay(ext.canonicalName),
          familyName: ext.familyName,
          rank: 'SPECIES',
          imageUrl: ext.imageUrl,
          fallbackUrls: ext.fallbackUrls,
          summaryTh:
            curated?.summaryTh ||
            `พรรณไม้ ${ext.canonicalName} ในวงศ์ ${ext.familyName} (อ้างอิงจาก ${extSourceName})`,
          category: curated?.category || 'foliage',
          lightLevel: curated?.lightLevel || 'bright_indirect',
          waterNeed: curated?.waterNeed || 'medium',
          difficultyLevel: curated?.difficultyLevel || 'moderate',
          petSafe: curated?.petSafe ?? false,
          sources: ext.sources,
          sourceName: extSourceName,
          sourceUrl: extSourceUrl,
          sourceId: extSourceId,
          observationsCount: ext.observationsCount,
          localPlant: null,
        });
      }
    }
  }

  const totalCount =
    sourceMode === 'external' ? items.length : Math.max(totalLocalCount, items.length);
  const hasMore =
    sourceMode !== 'external' && offset + localRows.length < totalLocalCount;

  return {
    items,
    totalCount,
    hasMore,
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

  // 1. Check PostgreSQL cache first with graceful fallback to verified catalog snapshot during Cloud SQL cold start
  let localPlant: PlantRecord | null = null;
  let dbUnavailable = false;
  try {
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
        .where(ilike(plants.scientificName, `%${escapeLikePattern(binomial)}%`))
        .limit(1);
      if (found) {
        const issues = await db
          .select()
          .from(plantIssues)
          .where(eq(plantIssues.plantId, found.id));
        localPlant = { ...(found as PlantRecord), issues: issues as PlantRecord['issues'] };
      }
    }
  } catch (error) {
    if (isTransientDbUnavailableError(error)) {
      dbUnavailable = true;
      console.warn('[Taxon Detail] Database temporarily unavailable; serving verified catalog snapshot.');
      localPlant = findCatalogPlantFallback({
        slug: params.slug,
        scientificName: params.scientificName,
      });
    } else {
      throw new Error('Database query failed. Please try again later.', { cause: error });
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
      ? 110
      : scoreMediaCandidate({
          url: localPlant.imageUrl,
          tier: localPlant.imageUrl.includes('wikimedia') ? 'wikipedia_lead' : 'inat_hq',
          targetScientificName: canonicalName,
          attribution: '3Vor Botanica AI',
        });
    if (score >= 48) {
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
      targetScientificName: canonicalName,
      attribution: p.attribution,
    });
    if (s >= 48) {
      scoredGallery.push({
        url: p.url,
        source: 'inaturalist',
        attribution: p.attribution,
        score: s,
      });
    }
  }

  // Use GBIF ONLY as fallback when higher-tier showcase photos are scarce (< 2)
  if (scoredGallery.length < 2) {
    for (const m of gbifDetail?.mediaUrls || []) {
      const s = scoreMediaCandidate({
        url: m.url,
        tier: 'gbif_fallback',
        targetScientificName: canonicalName,
        attribution: m.attribution,
      });
      if (s >= 20) {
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

  // 4. Cache enriched Thai care profile in PostgreSQL when first viewed (strictly valid Plantae binomials, when DB reachable)
  const isValidBinomial = /^[A-Z][a-z]+(\s+[×x]?\s*[a-z-]+)+$/i.test(canonicalName.trim());
  if (!dbUnavailable && !localPlant && isValidBinomial && (gbifDetail?.usageKey || inatDetail?.id)) {
    const srcName = gbifDetail?.usageKey ? 'GBIF' : 'iNaturalist';
    const srcId = gbifDetail?.usageKey ? String(gbifDetail.usageKey) : String(inatDetail!.id);
    const srcUrl = gbifDetail?.usageKey
      ? gbifDetail.gbifUrl
      : inatDetail!.inatUrl;

    try {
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
        sourceName: srcName,
        sourceUrl: srcUrl,
        sourceId: srcId,
      });
    } catch (cacheErr) {
      console.warn('[Taxon Detail] Skipping DB cache write:', cacheErr instanceof Error ? cacheErr.message : cacheErr);
    }
  } else if (!dbUnavailable && localPlant && !localPlant.imageUrl && primaryImageUrl) {
    await db
      .update(plants)
      .set({
        imageUrl: primaryImageUrl,
        galleryUrls: dedupGallery,
      })
      .where(eq(plants.id, localPlant.id))
      .catch(() => {});
    localPlant.imageUrl = primaryImageUrl;
    localPlant.galleryUrls = dedupGallery;
  }

  if (!localPlant) {
    return null;
  }

  const sources: EncyclopediaSource[] = ['local'];
  if (inatDetail) sources.push('inaturalist');
  if (gbifDetail) sources.push('gbif');

  const thaiNames = Array.from(
    new Set([
      localPlant.commonNameTh,
      ...(localPlant.tradeName ? [localPlant.tradeName] : []),
      ...(localPlant.otherNamesTh || []),
      ...(localPlant.aliases || []),
      ...(inatDetail?.preferredCommonNameTh ? [inatDetail.preferredCommonNameTh] : []),
      ...(gbifDetail?.vernacularNamesTh || []),
    ])
  ).slice(0, 10);

  return {
    id: `local:${localPlant.slug}`,
    commonNameTh: localPlant.commonNameTh,
    commonNameEn: localPlant.commonNameEn,
    tradeName: localPlant.tradeName ?? null,
    marketNames: localPlant.marketNames || [],
    nurseryNames: localPlant.nurseryNames || [],
    aliases: localPlant.aliases || [],
    synonyms: localPlant.synonyms || [],
    thaiNames,
    scientificName: localPlant.scientificName || gbifDetail?.scientificName || canonicalName,
    canonicalName,
    authorship: gbifDetail?.authorship || null,
    familyName: localPlant.familyName,
    rank: gbifDetail?.rank || inatDetail?.rank.toUpperCase() || 'SPECIES',
    summaryTh: localPlant.descriptionTh,
    sources,
    sourceName: localPlant.sourceName || (gbifDetail ? 'GBIF' : 'iNaturalist'),
    sourceUrl: localPlant.sourceUrl || gbifDetail?.gbifUrl || inatDetail?.inatUrl || '',
    sourceId: localPlant.sourceId || String(gbifDetail?.usageKey || inatDetail?.id || ''),
    gallery: dedupGallery,
    localPlant,
    gbif: gbifDetail,
    inaturalist: inatDetail,
  };
}
