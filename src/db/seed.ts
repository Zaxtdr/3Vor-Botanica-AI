import { count, eq } from 'drizzle-orm';
import { db } from './index.ts';
import { plantIssues, plants } from './schema.ts';
import { CURATED_180_PLANTS } from './seedCatalog.ts';

let seedInFlight: Promise<void> | null = null;
let verifiedFullCatalog = false;

export async function ensurePlantsSeeded(): Promise<void> {
  if (verifiedFullCatalog) return;
  if (seedInFlight) return seedInFlight;

  seedInFlight = (async () => {
    try {
      const [{ value: existingCount }] = await db
        .select({ value: count() })
        .from(plants);

      if (existingCount >= 180) {
        verifiedFullCatalog = true;
        return;
      }

      const existingRows = await db
        .select({
          id: plants.id,
          slug: plants.slug,
          imageUrl: plants.imageUrl,
        })
        .from(plants);

      const existingBySlug = new Map(existingRows.map((r) => [r.slug, r]));

      for (const item of CURATED_180_PLANTS) {
        const existing = existingBySlug.get(item.slug);
        if (existing) {
          await db
            .update(plants)
            .set({
              category: item.category,
              isFeatured: item.isFeatured,
              sourceOrigin: 'curated',
              ...(item.imageUrl && !existing.imageUrl ? { imageUrl: item.imageUrl } : {}),
            })
            .where(eq(plants.id, existing.id));
          continue;
        }

        const [insertedPlant] = await db
          .insert(plants)
          .values({
            slug: item.slug,
            accessionCode: item.accessionCode,
            commonNameTh: item.commonNameTh,
            commonNameEn: item.commonNameEn,
            otherNamesTh: item.otherNamesTh,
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
            sourceOrigin: 'curated',
            isFeatured: item.isFeatured,
            isPublished: true,
          })
          .onConflictDoNothing({ target: plants.slug })
          .returning();

        if (insertedPlant && item.issues.length > 0) {
          await db.insert(plantIssues).values(
            item.issues.map((issue) => ({
              plantId: insertedPlant.id,
              issueNameTh: issue.issueNameTh,
              category: issue.category,
              symptoms: issue.symptoms,
              treatmentSteps: issue.treatmentSteps,
            }))
          );
        }
      }

      verifiedFullCatalog = true;
    } catch (error) {
      seedInFlight = null;
      console.error('Failed to seed plants:', error);
      throw new Error('Failed to initialize botanical catalog.', { cause: error });
    }
  })();

  return seedInFlight;
}
