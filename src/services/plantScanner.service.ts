import crypto from 'node:crypto';
import { desc, eq, ilike, or, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { aiScanHistories, plantIssues, plants, speciesCache } from '../db/schema.ts';
import { ensurePlantsSeeded } from '../db/seed.ts';
import {
  analyzePlantImage,
  generateMissingSpeciesThaiProfile,
} from '../lib/gemini.ts';
import { resolveShowcaseGallery } from './plantMedia.service.ts';
import {
  identifyWithPlantNet,
  normalizeBinomialName,
  type PlantNetCandidate,
} from './plantnet.service.ts';
import type {
  IdentifyCandidate,
  PlantRecord,
  ScanCareGuide,
  ScanCommonDisease,
  ScanHistorySummary,
  ScanMode,
  ScanRecognitionSource,
  VisionScanResult,
} from '../types/botanica.ts';

type SpeciesCacheRow = typeof speciesCache.$inferSelect;

interface CachedImageScanEntry {
  scientificName: string;
  candidates: IdentifyCandidate[];
  isPlantDetected: boolean;
  summaryTh: string;
  expiresAt: number;
}

const imageScanHashCache = new Map<string, CachedImageScanEntry>();
const IMAGE_HASH_CACHE_MAX = 250;
const IMAGE_HASH_CACHE_TTL_MS = 12 * 60 * 60 * 1000;

let speciesWarmPromise: Promise<void> | null = null;

function normalizeDiseaseCategory(
  raw: string
): 'pest' | 'fungal' | 'bacterial' | 'environment' {
  if (raw === 'pest' || raw === 'fungal' || raw === 'bacterial' || raw === 'environment') {
    return raw;
  }
  return 'environment';
}

function buildLightLabelTh(lightLevel: string): string {
  switch (lightLevel) {
    case 'low':
      return 'แสงน้อยถึงรำไร เลี้ยงในห้องหรือมุมที่มีแสงธรรมชาติอ่อนๆ ได้';
    case 'indirect':
      return 'แสงรำไรสว่าง วางริมหน้าต่างที่มีม่านกรองแสง หลีกเลี่ยงแดดบ่ายโดยตรง';
    case 'bright_indirect':
      return 'แสงรำไรค่อนข้างสว่าง หรือรับแดดเช้าอ่อนๆ 2-3 ชั่วโมง';
    case 'full_sun':
      return 'แดดจัดหรือกลางแจ้ง รับแสงตรงอย่างน้อย 5-6 ชั่วโมงต่อวัน';
    default:
      return 'แสงรำไรสว่าง อากาศถ่ายเทสะดวก';
  }
}

function plantRecordToCachePayload(
  plant: PlantRecord,
  issues: PlantRecord['issues'] = []
): {
  scientificName: string;
  displayScientificName: string;
  familyName: string;
  thaiName: string;
  commonNameEn: string | null;
  summaryTh: string;
  careGuide: ScanCareGuide;
  diseases: ScanCommonDisease[];
  fertilizer: string;
  imageUrls: string[];
  source: string;
  sourceName: string;
  sourceUrl: string;
  sourceId: string;
} {
  const cp = plant.careProfile;
  const normalizedScientific = normalizeBinomialName(plant.scientificName) || plant.scientificName;
  const fertilizerText = `${cp.fertilizerType} ทุก ${cp.fertilizerDays} วัน`;

  const careGuide: ScanCareGuide = {
    lightTh: buildLightLabelTh(plant.lightLevel),
    wateringTh: `รดน้ำทุก ${cp.wateringDaysMin}–${cp.wateringDaysMax} วัน เมื่อผิววัสดุปลูกเริ่มแห้ง`,
    humidityTh: `ความชื้น ${cp.humidityPct} · อุณหภูมิ ${cp.tempRangeC}`,
    soilMixTh: cp.soilMix,
    fertilizerTh: fertilizerText,
    propagationTh: cp.propagation.length > 0 ? cp.propagation.join(' · ') : 'ปักชำหรือแยกหน่อ',
    thaiClimateTipTh: cp.seasonalNoteTh,
  };

  const diseases: ScanCommonDisease[] = (issues || []).map((issue) => ({
    diseaseNameTh: issue.issueNameTh,
    category: normalizeDiseaseCategory(issue.category),
    symptomsTh: issue.symptoms || [],
    preventionAndCureTh: (issue.treatmentSteps || []).join(' · '),
  }));

  const gallery = (plant.galleryUrls || []).map((g) => g.url).filter(Boolean);
  const imageUrls = Array.from(
    new Set([plant.imageUrl, ...gallery].filter((u): u is string => Boolean(u)))
  ).slice(0, 6);

  return {
    scientificName: normalizedScientific,
    displayScientificName: plant.scientificName,
    familyName: plant.familyName,
    thaiName: plant.commonNameTh,
    commonNameEn: plant.commonNameEn,
    summaryTh: plant.descriptionTh,
    careGuide,
    diseases,
    fertilizer: fertilizerText,
    imageUrls,
    source: 'verified_external',
    sourceName: plant.sourceName || 'GBIF',
    sourceUrl: plant.sourceUrl || '',
    sourceId: plant.sourceId || '',
  };
}

/**
 * Ensures all curated Thai encyclopedia plants are pre-warmed in `species_cache`
 * so PlantNet scans of known ornamental plants return cached Thai data with ZERO Gemini calls.
 */
export async function ensureSpeciesCacheWarmed(): Promise<void> {
  if (speciesWarmPromise) return speciesWarmPromise;

  speciesWarmPromise = (async () => {
    try {
      await ensurePlantsSeeded();
      const existingCacheRows = await db
        .select({ scientificName: speciesCache.scientificName })
        .from(speciesCache);
      const cachedKeySet = new Set(
        existingCacheRows.map((r) => r.scientificName.toLowerCase())
      );

      const allPlants = await db
        .select()
        .from(plants)
        .where(eq(plants.isPublished, true));

      const missingPlantsByBinomial = new Map<string, (typeof allPlants)[number]>();
      for (const p of allPlants) {
        const key = (
          normalizeBinomialName(p.scientificName) || p.scientificName
        ).toLowerCase();
        if (!key || cachedKeySet.has(key) || missingPlantsByBinomial.has(key)) {
          continue;
        }
        missingPlantsByBinomial.set(key, p);
      }

      if (missingPlantsByBinomial.size === 0) {
        return;
      }

      const allIssues = await db.select().from(plantIssues);
      const issuesByPlant = new Map<number, typeof allIssues>();
      for (const issue of allIssues) {
        if (!issue.plantId) continue;
        const list = issuesByPlant.get(issue.plantId) || [];
        list.push(issue);
        issuesByPlant.set(issue.plantId, list);
      }

      const valuesToInsert = Array.from(missingPlantsByBinomial.values()).map((p) =>
        plantRecordToCachePayload(
          p as PlantRecord,
          (issuesByPlant.get(p.id) || []) as PlantRecord['issues']
        )
      );

      const CACHE_CHUNK = 50;
      for (let i = 0; i < valuesToInsert.length; i += CACHE_CHUNK) {
        await db
          .insert(speciesCache)
          .values(valuesToInsert.slice(i, i + CACHE_CHUNK))
          .onConflictDoNothing({ target: speciesCache.scientificName });
      }
    } catch (err) {
      console.warn('Species cache warmup warning:', err);
    } finally {
      speciesWarmPromise = null;
    }
  })();

  return speciesWarmPromise;
}

async function findMatchedLocalPlant(
  scientificName: string,
  commonNameTh?: string | null
): Promise<PlantRecord | null> {
  const binomial = normalizeBinomialName(scientificName);
  if (!binomial && !commonNameTh) return null;

  const conditions = [];
  if (binomial) {
    conditions.push(ilike(plants.scientificName, `${binomial}%`));
    conditions.push(ilike(plants.scientificName, `%${binomial}%`));
  }
  if (commonNameTh && commonNameTh.trim().length > 1) {
    conditions.push(ilike(plants.commonNameTh, `%${commonNameTh.trim()}%`));
  }

  const [found] = await db
    .select()
    .from(plants)
    .where(or(...conditions))
    .limit(1);

  if (!found) return null;

  const issues = await db
    .select()
    .from(plantIssues)
    .where(eq(plantIssues.plantId, found.id));

  return { ...(found as PlantRecord), issues: issues as PlantRecord['issues'] };
}

async function findSpeciesCacheEntry(
  scientificName: string
): Promise<SpeciesCacheRow | null> {
  const binomial = normalizeBinomialName(scientificName);
  if (!binomial) return null;

  const [exact] = await db
    .select()
    .from(speciesCache)
    .where(
      or(
        eq(speciesCache.scientificName, binomial),
        ilike(speciesCache.scientificName, binomial)
      )
    )
    .limit(1);

  return exact ?? null;
}

async function incrementSpeciesHit(id: number): Promise<void> {
  await db
    .update(speciesCache)
    .set({
      hitCount: sql`${speciesCache.hitCount} + 1`,
      updatedAt: new Date(),
    })
    .where(eq(speciesCache.id, id));
}

async function upsertSpeciesCacheEntry(payload: {
  scientificName: string;
  displayScientificName?: string | null;
  familyName?: string | null;
  thaiName: string;
  commonNameEn?: string | null;
  summaryTh?: string | null;
  careGuide: ScanCareGuide;
  diseases: ScanCommonDisease[];
  fertilizer: string;
  imageUrls: string[];
  source: string;
  sourceName?: string;
  sourceUrl?: string;
  sourceId?: string;
}): Promise<SpeciesCacheRow> {
  const normalized = normalizeBinomialName(payload.scientificName) || payload.scientificName.trim();
  const [saved] = await db
    .insert(speciesCache)
    .values({
      scientificName: normalized,
      displayScientificName: payload.displayScientificName || payload.scientificName,
      familyName: payload.familyName || null,
      thaiName: payload.thaiName,
      commonNameEn: payload.commonNameEn || null,
      summaryTh: payload.summaryTh || null,
      careGuide: payload.careGuide,
      diseases: payload.diseases,
      fertilizer: payload.fertilizer,
      imageUrls: payload.imageUrls,
      source: payload.source,
      sourceName: payload.sourceName || 'PlantNet',
      sourceUrl: payload.sourceUrl || '',
      sourceId: payload.sourceId || '',
      hitCount: 1,
    })
    .onConflictDoUpdate({
      target: speciesCache.scientificName,
      set: {
        hitCount: sql`${speciesCache.hitCount} + 1`,
        updatedAt: new Date(),
      },
    })
    .returning();

  return saved;
}

function setImageHashCache(hash: string, entry: CachedImageScanEntry): void {
  if (imageScanHashCache.size >= IMAGE_HASH_CACHE_MAX) {
    const oldestKey = imageScanHashCache.keys().next().value;
    if (oldestKey) imageScanHashCache.delete(oldestKey);
  }
  imageScanHashCache.set(hash, entry);
}

async function enrichPlantNetCandidatesFromCache(
  plantNetCandidates: PlantNetCandidate[],
  primaryRow: SpeciesCacheRow
): Promise<IdentifyCandidate[]> {
  const results: IdentifyCandidate[] = [];
  for (let i = 0; i < plantNetCandidates.length; i++) {
    const pn = plantNetCandidates[i];
    if (i === 0) {
      results.push({
        commonNameTh: primaryRow.thaiName,
        commonNameEn: primaryRow.commonNameEn || pn.commonNames[0] || null,
        scientificName: pn.scientificName,
        familyName: primaryRow.familyName || pn.familyName,
        confidence: pn.score,
        keyTraitsTh:
          primaryRow.summaryTh ||
          `จำแนกจากฐานข้อมูลพฤกษศาสตร์วงศ์ ${pn.familyName || primaryRow.familyName || 'ไม้ประดับ'}`,
        careSummaryTh: `${primaryRow.careGuide.lightTh} · ${primaryRow.careGuide.wateringTh}`,
      });
      continue;
    }

    const cachedAlt = await findSpeciesCacheEntry(pn.canonicalBinomial);
    results.push({
      commonNameTh: cachedAlt?.thaiName || pn.commonNames[0] || pn.canonicalBinomial,
      commonNameEn: cachedAlt?.commonNameEn || pn.commonNames[0] || null,
      scientificName: pn.scientificName,
      familyName: cachedAlt?.familyName || pn.familyName,
      confidence: pn.score,
      keyTraitsTh:
        cachedAlt?.summaryTh ||
        `สายพันธุ์ใกล้เคียงในวงศ์ ${pn.familyName || 'ไม้ประดับ'}`,
      careSummaryTh: cachedAlt
        ? `${cachedAlt.careGuide.lightTh} · ${cachedAlt.careGuide.wateringTh}`
        : 'ดูรายละเอียดการเลี้ยงดูและอนุกรมวิธานเพิ่มเติมได้จากฐานข้อมูล GBIF / iNaturalist',
    });
  }
  return results;
}

async function saveScanHistory(params: {
  userId: number | null;
  mode: ScanMode;
  matchedPlant: PlantRecord | null;
  topCandidate: IdentifyCandidate | null;
  resultPayload: Record<string, unknown>;
}): Promise<number> {
  const [savedScan] = await db
    .insert(aiScanHistories)
    .values({
      userId: params.userId,
      scanMode: params.mode,
      matchedPlantId: params.matchedPlant?.id ?? null,
      predictedCommonTh: params.topCandidate?.commonNameTh ?? null,
      predictedScientific: params.topCandidate?.scientificName ?? null,
      confidenceScore: params.topCandidate?.confidence ?? null,
      aiResult: params.resultPayload,
    })
    .returning();

  return savedScan.id;
}

export async function runPlantVisionScan(params: {
  imageBase64: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  mode: ScanMode;
  note?: string;
  userId?: number | null;
}): Promise<VisionScanResult> {
  await ensureSpeciesCacheWarmed();

  const imageHash = crypto
    .createHash('sha256')
    .update(params.imageBase64)
    .digest('hex');

  // 0. Exact image SHA-256 hit in identify mode skips both PlantNet & Gemini completely
  if (params.mode === 'identify') {
    const hashHit = imageScanHashCache.get(imageHash);
    if (hashHit && hashHit.expiresAt > Date.now()) {
      const cachedRow = await findSpeciesCacheEntry(hashHit.scientificName);
      const matchedPlant = await findMatchedLocalPlant(
        hashHit.scientificName,
        cachedRow?.thaiName
      );

      if (cachedRow) {
        await incrementSpeciesHit(cachedRow.id);
        const scanId = await saveScanHistory({
          userId: params.userId ?? null,
          mode: 'identify',
          matchedPlant,
          topCandidate: hashHit.candidates[0] ?? null,
          resultPayload: {
            recognitionSource: 'image_cache',
            cacheHit: true,
            speciesCacheId: cachedRow.id,
            candidates: hashHit.candidates,
          },
        });

        return {
          scanId,
          mode: 'identify',
          isPlantDetected: hashHit.isPlantDetected,
          summaryTh: hashHit.summaryTh,
          candidates: hashHit.candidates,
          careGuide: cachedRow.careGuide,
          commonDiseases: cachedRow.diseases,
          matchedPlant,
          recognitionSource: 'image_cache',
          cacheHit: true,
          imageUrls: cachedRow.imageUrls,
        };
      }
    }
  }

  // 1. IDENTIFY MODE: PlantNet API First -> Local Cache Second -> Missing Data AI Fill (once) -> Gemini Vision Fallback
  if (params.mode === 'identify') {
    const plantNetRes = await identifyWithPlantNet({
      imageBase64: params.imageBase64,
      mimeType: params.mimeType,
    });

    if (plantNetRes.detected && plantNetRes.candidates.length > 0) {
      const topPn = plantNetRes.candidates[0];

      // 2. Local Cache Check: species_cache first, then curated plants table
      let cachedRow = await findSpeciesCacheEntry(topPn.canonicalBinomial);
      let matchedPlant = await findMatchedLocalPlant(
        topPn.canonicalBinomial,
        cachedRow?.thaiName || topPn.commonNames[0]
      );
      let recognitionSource: ScanRecognitionSource = 'plantnet_cache';
      let cacheHit = false;

      if (cachedRow) {
        await incrementSpeciesHit(cachedRow.id);
        cacheHit = true;
      } else if (matchedPlant) {
        // Hydrate species_cache directly from our Thai DB without calling Gemini!
        const mapped = plantRecordToCachePayload(matchedPlant, matchedPlant.issues);
        cachedRow = await upsertSpeciesCacheEntry({
          ...mapped,
          source: 'curated_catalog',
        });
        cacheHit = true;
      } else {
        // 3. Missing Data Generation ONLY (lightweight text-only Gemini, once per new species)
        const generated = await generateMissingSpeciesThaiProfile({
          scientificName: topPn.canonicalBinomial,
          familyName: topPn.familyName,
          commonNames: topPn.commonNames,
          note: params.note,
        });

        const showcase = await resolveShowcaseGallery(topPn.canonicalBinomial).catch(() => []);
        const imageUrls = Array.from(
          new Set([
            ...showcase.map((s) => s.url),
            ...topPn.imageUrls,
          ])
        ).slice(0, 6);

        cachedRow = await upsertSpeciesCacheEntry({
          scientificName: topPn.canonicalBinomial,
          displayScientificName: topPn.scientificName,
          familyName: topPn.familyName,
          thaiName: generated.thaiName,
          commonNameEn: generated.commonNameEn || topPn.commonNames[0] || null,
          summaryTh: generated.summaryTh,
          careGuide: generated.careGuide,
          diseases: (generated.commonDiseases || []).map((d) => ({
            ...d,
            category: normalizeDiseaseCategory(d.category),
          })),
          fertilizer: generated.fertilizer || generated.careGuide.fertilizerTh,
          imageUrls,
          source: 'plantnet',
        });

        recognitionSource = 'plantnet_ai_fill';
        cacheHit = false;
      }

      const candidates = await enrichPlantNetCandidatesFromCache(
        plantNetRes.candidates,
        cachedRow
      );
      const summaryTh =
        cachedRow.summaryTh ||
        `ระบุชนิดได้เป็น ${cachedRow.thaiName} (${cachedRow.scientificName}) พร้อมข้อมูลการดูแลสำหรับอากาศไทย`;

      setImageHashCache(imageHash, {
        scientificName: cachedRow.scientificName,
        candidates,
        isPlantDetected: true,
        summaryTh,
        expiresAt: Date.now() + IMAGE_HASH_CACHE_TTL_MS,
      });

      const scanId = await saveScanHistory({
        userId: params.userId ?? null,
        mode: 'identify',
        matchedPlant,
        topCandidate: candidates[0] ?? null,
        resultPayload: {
          recognitionSource,
          cacheHit,
          speciesCacheId: cachedRow.id,
          candidates,
        },
      });

      return {
        scanId,
        mode: 'identify',
        isPlantDetected: true,
        summaryTh,
        candidates,
        careGuide: cachedRow.careGuide,
        commonDiseases: cachedRow.diseases,
        matchedPlant,
        recognitionSource,
        cacheHit,
        imageUrls: cachedRow.imageUrls,
      };
    }
  }

  // 4. GEMINI VISION: Used ONLY for `diagnose` mode OR fallback when PlantNet has no confident match / key missing
  const analysis = await analyzePlantImage({
    imageBase64: params.imageBase64,
    mimeType: params.mimeType,
    mode: params.mode,
    note: params.note,
  });

  const topCandidate = analysis.candidates[0] ?? null;
  let matchedPlant: PlantRecord | null = null;
  let cachedRow: SpeciesCacheRow | null = null;
  let cacheHit = false;

  if (analysis.isPlantDetected && topCandidate?.scientificName) {
    const binomial = normalizeBinomialName(topCandidate.scientificName);
    cachedRow = await findSpeciesCacheEntry(binomial);
    matchedPlant = await findMatchedLocalPlant(binomial, topCandidate.commonNameTh);

    if (cachedRow) {
      await incrementSpeciesHit(cachedRow.id);
      if (params.mode === 'identify') {
        cacheHit = true;
      }
    } else if (matchedPlant) {
      const mapped = plantRecordToCachePayload(matchedPlant, matchedPlant.issues);
      cachedRow = await upsertSpeciesCacheEntry({
        ...mapped,
        source: 'curated_catalog',
      });
    } else if (binomial) {
      const showcase = await resolveShowcaseGallery(binomial).catch(() => []);
      const normalizedDiseases: ScanCommonDisease[] = (analysis.commonDiseases || []).map(
        (d) => ({
          diseaseNameTh: d.diseaseNameTh,
          category: normalizeDiseaseCategory(d.category),
          symptomsTh: d.symptomsTh || [],
          preventionAndCureTh: d.preventionAndCureTh,
        })
      );
      cachedRow = await upsertSpeciesCacheEntry({
        scientificName: binomial,
        displayScientificName: topCandidate.scientificName,
        familyName: topCandidate.familyName || null,
        thaiName: topCandidate.commonNameTh,
        commonNameEn: topCandidate.commonNameEn || null,
        summaryTh: analysis.summaryTh,
        careGuide: analysis.careGuide,
        diseases: normalizedDiseases,
        fertilizer: analysis.careGuide.fertilizerTh,
        imageUrls: showcase.map((s) => s.url).slice(0, 6),
        source: 'gemini_vision_fallback',
      });
    }
  }

  const finalCareGuide = cachedRow?.careGuide || analysis.careGuide;
  const diseasesMap = new Map<string, ScanCommonDisease>();
  for (const d of cachedRow?.diseases || []) {
    diseasesMap.set(d.diseaseNameTh.toLowerCase(), d);
  }
  if (matchedPlant?.issues) {
    for (const issue of matchedPlant.issues) {
      const key = issue.issueNameTh.toLowerCase();
      if (!diseasesMap.has(key)) {
        diseasesMap.set(key, {
          diseaseNameTh: issue.issueNameTh,
          category: normalizeDiseaseCategory(issue.category),
          symptomsTh: issue.symptoms,
          preventionAndCureTh: issue.treatmentSteps.join(' · '),
        });
      }
    }
  }
  for (const d of analysis.commonDiseases || []) {
    const key = d.diseaseNameTh.toLowerCase();
    if (!diseasesMap.has(key)) {
      diseasesMap.set(key, {
        diseaseNameTh: d.diseaseNameTh,
        category: normalizeDiseaseCategory(d.category),
        symptomsTh: d.symptomsTh || [],
        preventionAndCureTh: d.preventionAndCureTh,
      });
    }
  }

  const mergedDiseases = Array.from(diseasesMap.values());

  if (params.mode === 'identify' && analysis.isPlantDetected && cachedRow) {
    setImageHashCache(imageHash, {
      scientificName: cachedRow.scientificName,
      candidates: analysis.candidates,
      isPlantDetected: true,
      summaryTh: analysis.summaryTh,
      expiresAt: Date.now() + IMAGE_HASH_CACHE_TTL_MS,
    });
  }

  const scanId = await saveScanHistory({
    userId: params.userId ?? null,
    mode: params.mode,
    matchedPlant,
    topCandidate,
    resultPayload: {
      ...(analysis as unknown as Record<string, unknown>),
      recognitionSource: 'gemini_vision',
      cacheHit,
      speciesCacheId: cachedRow?.id ?? null,
    },
  });

  return {
    scanId,
    mode: params.mode,
    isPlantDetected: analysis.isPlantDetected ?? true,
    summaryTh: analysis.summaryTh,
    candidates: analysis.candidates || [],
    careGuide: finalCareGuide,
    commonDiseases: mergedDiseases,
    diagnosis: analysis.diagnosis,
    matchedPlant,
    recognitionSource: 'gemini_vision',
    cacheHit,
    imageUrls: cachedRow?.imageUrls ?? [],
  };
}

export async function getRecentUserScans(
  userId: number,
  limit = 8
): Promise<ScanHistorySummary[]> {
  const rows = await db
    .select({
      id: aiScanHistories.id,
      scanMode: aiScanHistories.scanMode,
      predictedCommonTh: aiScanHistories.predictedCommonTh,
      predictedScientific: aiScanHistories.predictedScientific,
      confidenceScore: aiScanHistories.confidenceScore,
      userFeedback: aiScanHistories.userFeedback,
      createdAt: aiScanHistories.createdAt,
      matchedPlantId: aiScanHistories.matchedPlantId,
    })
    .from(aiScanHistories)
    .where(eq(aiScanHistories.userId, userId))
    .orderBy(desc(aiScanHistories.createdAt))
    .limit(limit);

  return rows.map((r) => ({
    id: r.id,
    scanMode: r.scanMode === 'diagnose' ? 'diagnose' : 'identify',
    predictedCommonTh: r.predictedCommonTh,
    predictedScientific: r.predictedScientific,
    confidenceScore: r.confidenceScore,
    userFeedback: r.userFeedback,
    createdAt: r.createdAt ? r.createdAt.toISOString() : new Date().toISOString(),
    matchedPlantId: r.matchedPlantId,
  }));
}
