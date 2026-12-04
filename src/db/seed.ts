import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { count, eq, inArray, sql } from 'drizzle-orm';
import { db } from './index.ts';
import { plantIssues, plants, speciesCache, thaiMarketIndex } from './schema.ts';
import type { CuratedPlantSeed } from './seedCatalog.ts';
import { normalizeThaiSearchToken } from '../lib/plantText.ts';
import type { PlantRecord } from '../types/botanica.ts';

const __seedDir = path.dirname(fileURLToPath(import.meta.url));

export interface MarketIndexSeedEntry {
  marketTerm: string;
  normalizedTerm: string;
  termType: string;
  marketSegment: string;
  priority: number;
}

export interface VerifiedCatalogSeed extends CuratedPlantSeed {
  gbifKey?: number | null;
  inatId?: number | null;
  marketNames?: string[];
  nurseryNames?: string[];
  isThaiMarket?: boolean;
  thaiMarketRank?: number;
  marketSegment?: string;
  sourceName: string;
  sourceUrl: string;
  sourceId: string;
  sourceOrigin?: string;
  galleryUrls?: Array<{ url: string; source: string; attribution?: string }>;
  marketIndexEntries?: MarketIndexSeedEntry[];
}

let seedInFlight: Promise<boolean> | null = null;
let verifiedCatalogSynced = false;
let cachedCatalogMemory: VerifiedCatalogSeed[] | null = null;

export function loadVerifiedCatalog(): VerifiedCatalogSeed[] {
  if (cachedCatalogMemory) return cachedCatalogMemory;
  const candidates = [
    path.resolve(__seedDir, 'verifiedCatalog.json'),
    path.resolve(process.cwd(), 'src/db/verifiedCatalog.json'),
  ];
  const catalogPath = candidates.find((p) => fs.existsSync(p));
  if (!catalogPath) {
    console.error('verifiedCatalog.json not found in:', candidates);
    return [];
  }
  try {
    const raw = fs.readFileSync(catalogPath, 'utf8');
    const parsed = JSON.parse(raw) as VerifiedCatalogSeed[];
    // Enforce strict data integrity: every record MUST have scientificName, sourceName, sourceUrl, sourceId
    cachedCatalogMemory = parsed.filter(
      (item) =>
        Boolean(item.slug?.trim()) &&
        Boolean(item.scientificName?.trim()) &&
        Boolean(item.sourceName?.trim()) &&
        Boolean(item.sourceUrl?.trim()) &&
        Boolean(item.sourceId?.trim())
    );
    return cachedCatalogMemory;
  } catch (err) {
    console.error('Failed to parse verifiedCatalog.json:', err);
    return [];
  }
}

export function catalogSeedToPlantRecord(seed: VerifiedCatalogSeed, fallbackId: number): PlantRecord {
  return {
    id: fallbackId,
    slug: seed.slug,
    accessionCode: seed.accessionCode,
    commonNameTh: seed.commonNameTh,
    commonNameEn: seed.commonNameEn,
    tradeName: seed.tradeName ?? null,
    otherNamesTh: seed.otherNamesTh || [],
    marketNames: seed.marketNames || [],
    nurseryNames: seed.nurseryNames || [],
    aliases: seed.aliases || [],
    synonyms: seed.synonyms || [],
    scientificName: seed.scientificName,
    familyName: seed.familyName,
    category: seed.category,
    difficultyLevel: seed.difficultyLevel,
    lightLevel: seed.lightLevel,
    waterNeed: seed.waterNeed,
    petSafe: seed.petSafe,
    isThaiMarket: Boolean(seed.isThaiMarket),
    thaiMarketRank: seed.thaiMarketRank ?? 0,
    descriptionTh: seed.descriptionTh,
    careProfile: seed.careProfile,
    toxicityNote: seed.toxicityNote ?? null,
    imageUrl: seed.imageUrl ?? null,
    galleryUrls: seed.galleryUrls || [],
    gbifKey: seed.gbifKey ?? null,
    inatId: seed.inatId ?? null,
    sourceName: seed.sourceName,
    sourceUrl: seed.sourceUrl,
    sourceId: seed.sourceId,
    issues: (seed.issues || []).map((iss, idx) => ({
      id: idx + 1,
      plantId: fallbackId,
      issueNameTh: iss.issueNameTh,
      category: iss.category,
      symptoms: iss.symptoms,
      treatmentSteps: iss.treatmentSteps,
    })),
  };
}

export function findCatalogPlantFallback(params: {
  slug?: string;
  scientificName?: string;
}): PlantRecord | null {
  const catalog = loadVerifiedCatalog();
  if (params.slug) {
    const idx = catalog.findIndex((c) => c.slug === params.slug);
    if (idx >= 0) return catalogSeedToPlantRecord(catalog[idx], idx + 1);
  }
  if (params.scientificName) {
    const target = params.scientificName
      .replace(/[×✕]/g, ' ')
      .replace(/['"].*?['"]/g, '')
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .slice(0, 2)
      .join(' ');
    if (target) {
      const idx = catalog.findIndex((c) => c.scientificName.toLowerCase().includes(target));
      if (idx >= 0) return catalogSeedToPlantRecord(catalog[idx], idx + 1);
    }
  }
  return null;
}

export function isTransientDbUnavailableError(error: unknown): boolean {
  const seen = new Set<unknown>();
  let cur: unknown = error;
  while (cur && typeof cur === 'object' && !seen.has(cur)) {
    seen.add(cur);
    const e = cur as { code?: string; message?: string; cause?: unknown };
    if (
      e.code === 'ENOENT' ||
      e.code === 'ECONNREFUSED' ||
      e.code === 'ECONNRESET' ||
      e.code === 'ETIMEDOUT' ||
      e.code === '57P03'
    ) {
      return true;
    }
    if (
      typeof e.message === 'string' &&
      /(ENOENT|ECONNREFUSED|ECONNRESET|ETIMEDOUT|Connection terminated|starting up)/i.test(e.message)
    ) {
      return true;
    }
    cur = e.cause;
  }
  return false;
}

function buildFallbackMarketIndexEntries(
  plantId: number,
  seed: VerifiedCatalogSeed
): Array<{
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
}> {
  if (seed.marketIndexEntries && seed.marketIndexEntries.length > 0) {
    return seed.marketIndexEntries.map((entry) => ({
      plantId,
      scientificName: seed.scientificName,
      marketTerm: entry.marketTerm,
      normalizedTerm: entry.normalizedTerm,
      termType: entry.termType,
      marketSegment: entry.marketSegment || seed.marketSegment || 'ไม้ประดับตลาดไทย',
      priority: entry.priority,
      sourceName: seed.sourceName,
      sourceUrl: seed.sourceUrl,
      sourceId: seed.sourceId,
    }));
  }

  if (!seed.isThaiMarket) return [];

  const out: Array<{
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
  const seenNorm = new Set<string>();
  const addTerm = (term: string, termType: string, weight: number) => {
    const norm = normalizeThaiSearchToken(term);
    if (!norm || seenNorm.has(norm)) return;
    seenNorm.add(norm);
    out.push({
      plantId,
      scientificName: seed.scientificName,
      marketTerm: term.trim(),
      normalizedTerm: norm,
      termType,
      marketSegment: seed.marketSegment || 'ไม้ประดับตลาดไทย',
      priority: (seed.thaiMarketRank ?? 700) + weight,
      sourceName: seed.sourceName,
      sourceUrl: seed.sourceUrl,
      sourceId: seed.sourceId,
    });
  };

  addTerm(seed.commonNameTh, 'common_th', 50);
  if (seed.tradeName) addTerm(seed.tradeName, 'market_name', 40);
  for (const m of seed.marketNames || []) addTerm(m, 'market_name', 35);
  for (const n of seed.nurseryNames || []) addTerm(n, 'nursery_name', 30);
  for (const o of seed.otherNamesTh || []) addTerm(o, 'alternative_th', 25);
  for (const a of seed.aliases || []) addTerm(a, 'alias', 15);
  return out;
}

/**
 * Lazily reconciles the connected Cloud SQL PostgreSQL database (both Preview and Production)
 * with src/db/verifiedCatalog.json on first request so Published and Preview serve the exact same
 * verified plants, images, featured lineup, and Thai market search index.
 */
export async function ensurePlantsSeeded(): Promise<boolean> {
  if (verifiedCatalogSynced) return false;
  if (seedInFlight) return seedInFlight;

  seedInFlight = (async (): Promise<boolean> => {
    try {
      const verifiedCatalog = loadVerifiedCatalog();
      if (verifiedCatalog.length === 0) {
        verifiedCatalogSynced = true;
        return false;
      }

      const catalogBySlug = new Map(verifiedCatalog.map((item) => [item.slug, item]));
      const expectedMarketIndexCount = verifiedCatalog.reduce(
        (sum, item) => sum + (item.marketIndexEntries?.length ?? 0),
        0
      );

      const [existingRows, [{ value: existingIndexCount }], [{ value: existingIssueCount }]] =
        await Promise.all([
          db
            .select({
              id: plants.id,
              slug: plants.slug,
              commonNameTh: plants.commonNameTh,
              imageUrl: plants.imageUrl,
              isFeatured: plants.isFeatured,
              isThaiMarket: plants.isThaiMarket,
              thaiMarketRank: plants.thaiMarketRank,
              sourceOrigin: plants.sourceOrigin,
              searchText: plants.searchText,
            })
            .from(plants),
          db.select({ value: count() }).from(thaiMarketIndex),
          db.select({ value: count() }).from(plantIssues),
        ]);

      const existingBySlug = new Map(existingRows.map((r) => [r.slug, r]));

      const obsoleteIds: number[] = [];
      for (const row of existingRows) {
        if (!catalogBySlug.has(row.slug)) {
          obsoleteIds.push(row.id);
        }
      }

      const itemsToUpsert: VerifiedCatalogSeed[] = [];
      for (const item of verifiedCatalog) {
        const existing = existingBySlug.get(item.slug);
        if (!existing) {
          itemsToUpsert.push(item);
          continue;
        }
        const expectedImage = item.imageUrl ?? null;
        const expectedSearchText = item.searchText ?? null;
        const drifted =
          existing.commonNameTh !== item.commonNameTh ||
          (existing.imageUrl ?? null) !== expectedImage ||
          Boolean(existing.isFeatured) !== Boolean(item.isFeatured) ||
          Boolean(existing.isThaiMarket) !== Boolean(item.isThaiMarket) ||
          (existing.thaiMarketRank ?? 0) !== (item.thaiMarketRank ?? 0) ||
          existing.sourceOrigin !== (item.sourceOrigin || 'verified_external') ||
          (existing.searchText ?? null) !== expectedSearchText;
        if (drifted) {
          itemsToUpsert.push(item);
        }
      }

      const needsIndexRebuild =
        (expectedMarketIndexCount > 0 && existingIndexCount !== expectedMarketIndexCount) ||
        obsoleteIds.length > 0 ||
        itemsToUpsert.length > 0;

      const expectedIssueCount = verifiedCatalog.reduce(
        (sum, item) => sum + (item.issues?.length ?? 0),
        0
      );
      const needsIssuesSync =
        existingIssueCount < Math.floor(expectedIssueCount * 0.9) || itemsToUpsert.length > 0;

      if (
        obsoleteIds.length === 0 &&
        itemsToUpsert.length === 0 &&
        !needsIndexRebuild &&
        !needsIssuesSync
      ) {
        verifiedCatalogSynced = true;
        return false;
      }

      console.log(
        `[Catalog Sync] Reconciling database -> remove obsolete: ${obsoleteIds.length}, upsert missing/drifted: ${itemsToUpsert.length}, rebuild Thai index: ${needsIndexRebuild}`
      );

      if (obsoleteIds.length > 0) {
        const DELETE_CHUNK = 200;
        for (let i = 0; i < obsoleteIds.length; i += DELETE_CHUNK) {
          await db
            .delete(plants)
            .where(inArray(plants.id, obsoleteIds.slice(i, i + DELETE_CHUNK)));
        }
      }

      const UPSERT_CHUNK = 50;
      const upsertedPlantIds: Array<{ id: number; slug: string }> = [];
      for (let i = 0; i < itemsToUpsert.length; i += UPSERT_CHUNK) {
        const chunk = itemsToUpsert.slice(i, i + UPSERT_CHUNK);
        const saved = await db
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
              searchText: item.searchText ?? null,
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
              imageUrl: item.imageUrl ?? null,
              galleryUrls: item.galleryUrls ?? [],
              gbifKey: item.gbifKey ?? null,
              inatId: item.inatId ?? null,
              sourceName: item.sourceName,
              sourceUrl: item.sourceUrl,
              sourceId: item.sourceId,
              sourceOrigin: item.sourceOrigin || 'verified_external',
              isFeatured: Boolean(item.isFeatured),
              isPublished: true,
            }))
          )
          .onConflictDoUpdate({
            target: plants.slug,
            set: {
              accessionCode: sql`excluded.accession_code`,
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
              imageUrl: sql`excluded.image_url`,
              galleryUrls: sql`excluded.gallery_urls`,
              gbifKey: sql`excluded.gbif_key`,
              inatId: sql`excluded.inat_id`,
              sourceName: sql`excluded.source_name`,
              sourceUrl: sql`excluded.source_url`,
              sourceId: sql`excluded.source_id`,
              sourceOrigin: sql`excluded.source_origin`,
              isFeatured: sql`excluded.is_featured`,
              isPublished: sql`excluded.is_published`,
            },
          })
          .returning({ id: plants.id, slug: plants.slug });

        upsertedPlantIds.push(...saved);
      }

      const liveRows = await db
        .select({ id: plants.id, slug: plants.slug })
        .from(plants);
      const slugToId = new Map(liveRows.map((r) => [r.slug, r.id]));

      if (needsIssuesSync) {
        const targetSlugsForIssues =
          existingIssueCount < Math.floor(expectedIssueCount * 0.9)
            ? verifiedCatalog.map((c) => c.slug)
            : upsertedPlantIds.map((u) => u.slug);

        const targetIds = targetSlugsForIssues
          .map((slug) => slugToId.get(slug))
          .filter((id): id is number => typeof id === 'number');

        if (targetIds.length > 0) {
          for (let i = 0; i < targetIds.length; i += 200) {
            await db
              .delete(plantIssues)
              .where(inArray(plantIssues.plantId, targetIds.slice(i, i + 200)));
          }

          const issuesToInsert: Array<{
            plantId: number;
            issueNameTh: string;
            category: string;
            symptoms: string[];
            treatmentSteps: string[];
          }> = [];

          for (const slug of targetSlugsForIssues) {
            const plantId = slugToId.get(slug);
            const seed = catalogBySlug.get(slug);
            if (!plantId || !seed) continue;
            for (const issue of seed.issues || []) {
              issuesToInsert.push({
                plantId,
                issueNameTh: issue.issueNameTh,
                category: issue.category,
                symptoms: issue.symptoms,
                treatmentSteps: issue.treatmentSteps,
              });
            }
          }

          for (let i = 0; i < issuesToInsert.length; i += 200) {
            await db.insert(plantIssues).values(issuesToInsert.slice(i, i + 200));
          }
        }
      }

      if (needsIndexRebuild) {
        await db.delete(thaiMarketIndex);
        const indexToInsert: Array<{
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

        for (const seed of verifiedCatalog) {
          const plantId = slugToId.get(seed.slug);
          if (!plantId) continue;
          indexToInsert.push(...buildFallbackMarketIndexEntries(plantId, seed));
        }

        for (let i = 0; i < indexToInsert.length; i += 200) {
          await db.insert(thaiMarketIndex).values(indexToInsert.slice(i, i + 200));
        }
      }

      if (obsoleteIds.length > 0) {
        const validSciKeys = new Set(
          verifiedCatalog.map((c) => c.scientificName.trim().toLowerCase())
        );
        const cacheRows = await db
          .select({
            id: speciesCache.id,
            scientificName: speciesCache.scientificName,
            sourceUrl: speciesCache.sourceUrl,
          })
          .from(speciesCache);
        const staleCacheIds = cacheRows
          .filter(
            (c) =>
              !c.sourceUrl ||
              !validSciKeys.has(c.scientificName.trim().toLowerCase())
          )
          .map((c) => c.id);
        for (let i = 0; i < staleCacheIds.length; i += 200) {
          await db
            .delete(speciesCache)
            .where(inArray(speciesCache.id, staleCacheIds.slice(i, i + 200)));
        }
      }

      await db.delete(plants).where(eq(plants.sourceUrl, ''));

      console.log(
        `[Catalog Sync] Completed cleanly: ${liveRows.length} verified plants synced.`
      );
      verifiedCatalogSynced = true;
      return true;
    } catch (error) {
      seedInFlight = null;
      if (isTransientDbUnavailableError(error)) {
        console.warn('[Catalog Sync] Database temporarily unavailable; will sync on next request.');
        return false;
      }
      console.error('Failed to sync verified plants:', error);
      throw new Error('Failed to initialize verified botanical catalog.', { cause: error });
    }
  })();

  return seedInFlight;
}
