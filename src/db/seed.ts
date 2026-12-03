import fs from 'node:fs';
import path from 'node:path';
import { count, eq } from 'drizzle-orm';
import { db } from './index.ts';
import { plantIssues, plants, thaiMarketIndex } from './schema.ts';
import type { CuratedPlantSeed } from './seedCatalog.ts';
import { normalizeThaiSearchToken } from '../lib/plantText.ts';

interface VerifiedCatalogSeed extends CuratedPlantSeed {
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
}

let seedInFlight: Promise<void> | null = null;
let verifiedCatalogSynced = false;

function loadVerifiedCatalog(): VerifiedCatalogSeed[] {
  const catalogPath = path.resolve(process.cwd(), 'src/db/verifiedCatalog.json');
  if (!fs.existsSync(catalogPath)) {
    return [];
  }
  try {
    const raw = fs.readFileSync(catalogPath, 'utf8');
    const parsed = JSON.parse(raw) as VerifiedCatalogSeed[];
    // Enforce strict data integrity: every record MUST have scientificName, sourceName, sourceUrl, sourceId
    return parsed.filter(
      (item) =>
        Boolean(item.scientificName?.trim()) &&
        Boolean(item.sourceName?.trim()) &&
        Boolean(item.sourceUrl?.trim()) &&
        Boolean(item.sourceId?.trim())
    );
  } catch (err) {
    console.error('Failed to parse verifiedCatalog.json:', err);
    return [];
  }
}

export async function ensurePlantsSeeded(): Promise<void> {
  if (verifiedCatalogSynced) return;
  if (seedInFlight) return seedInFlight;

  seedInFlight = (async () => {
    try {
      const verifiedCatalog = loadVerifiedCatalog();
      if (verifiedCatalog.length === 0) {
        verifiedCatalogSynced = true;
        return;
      }

      const [{ value: existingCount }] = await db
        .select({ value: count() })
        .from(plants);

      if (existingCount >= verifiedCatalog.length) {
        verifiedCatalogSynced = true;
        return;
      }

      const existingRows = await db
        .select({ id: plants.id, slug: plants.slug })
        .from(plants);
      const existingBySlug = new Set(existingRows.map((r) => r.slug));

      const missingItems = verifiedCatalog.filter(
        (item) => !existingBySlug.has(item.slug)
      );

      const issuesToInsert: Array<{
        plantId: number;
        issueNameTh: string;
        category: string;
        symptoms: string[];
        treatmentSteps: string[];
      }> = [];

      const indexEntriesToInsert: Array<{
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

      const CHUNK_SIZE = 50;
      for (let i = 0; i < missingItems.length; i += CHUNK_SIZE) {
        const chunk = missingItems.slice(i, i + CHUNK_SIZE);
        const insertedRows = await db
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
              sourceOrigin: 'verified_external',
              isFeatured: item.isFeatured,
              isPublished: true,
            }))
          )
          .onConflictDoNothing({ target: plants.slug })
          .returning({ id: plants.id, slug: plants.slug });

        const itemBySlug = new Map(chunk.map((c) => [c.slug, c]));
        for (const inserted of insertedRows) {
          const seed = itemBySlug.get(inserted.slug);
          if (!seed) continue;
          for (const issue of seed.issues || []) {
            issuesToInsert.push({
              plantId: inserted.id,
              issueNameTh: issue.issueNameTh,
              category: issue.category,
              symptoms: issue.symptoms,
              treatmentSteps: issue.treatmentSteps,
            });
          }

          if (seed.isThaiMarket) {
            const seenNorm = new Set<string>();
            const addTerm = (term: string, termType: string, weight: number) => {
              const norm = normalizeThaiSearchToken(term);
              if (!norm || seenNorm.has(norm)) return;
              seenNorm.add(norm);
              indexEntriesToInsert.push({
                plantId: inserted.id,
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
          }
        }
      }

      const SUB_CHUNK = 100;
      for (let i = 0; i < issuesToInsert.length; i += SUB_CHUNK) {
        await db.insert(plantIssues).values(issuesToInsert.slice(i, i + SUB_CHUNK));
      }
      for (let i = 0; i < indexEntriesToInsert.length; i += SUB_CHUNK) {
        await db.insert(thaiMarketIndex).values(indexEntriesToInsert.slice(i, i + SUB_CHUNK));
      }

      // Clean up any legacy unverified rows that lack provenance
      await db.delete(plants).where(eq(plants.sourceUrl, ''));

      verifiedCatalogSynced = true;
    } catch (error) {
      seedInFlight = null;
      console.error('Failed to sync verified plants:', error);
      throw new Error('Failed to initialize verified botanical catalog.', { cause: error });
    }
  })();

  return seedInFlight;
}
