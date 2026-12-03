import { desc, eq, ilike, or } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { aiScanHistories, plantIssues, plants } from '../db/schema.ts';
import { ensurePlantsSeeded } from '../db/seed.ts';
import { analyzePlantImage } from '../lib/gemini.ts';
import type {
  PlantRecord,
  ScanCommonDisease,
  ScanHistorySummary,
  ScanMode,
  VisionScanResult,
} from '../types/botanica.ts';

function normalizeDiseaseCategory(
  raw: string
): 'pest' | 'fungal' | 'bacterial' | 'environment' {
  if (raw === 'pest' || raw === 'fungal' || raw === 'bacterial' || raw === 'environment') {
    return raw;
  }
  return 'environment';
}

export async function runPlantVisionScan(params: {
  imageBase64: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  mode: ScanMode;
  note?: string;
  userId?: number | null;
}): Promise<VisionScanResult> {
  await ensurePlantsSeeded();

  const analysis = await analyzePlantImage({
    imageBase64: params.imageBase64,
    mimeType: params.mimeType,
    mode: params.mode,
    note: params.note,
  });

  const topCandidate = analysis.candidates[0] ?? null;

  let matchedPlant: PlantRecord | null = null;
  if (topCandidate?.scientificName) {
    const tokens = topCandidate.scientificName.split(' ').slice(0, 2).join(' ');
    const [found] = await db
      .select()
      .from(plants)
      .where(
        or(
          ilike(plants.scientificName, `%${tokens}%`),
          ilike(plants.commonNameTh, `%${topCandidate.commonNameTh}%`)
        )
      )
      .limit(1);

    if (found) {
      const issues = await db
        .select()
        .from(plantIssues)
        .where(eq(plantIssues.plantId, found.id));
      matchedPlant = { ...(found as PlantRecord), issues: issues as PlantRecord['issues'] };
    }
  }

  // Merge AI common diseases with local Thai DB issues if matched
  const diseasesMap = new Map<string, ScanCommonDisease>();
  if (matchedPlant?.issues) {
    for (const issue of matchedPlant.issues) {
      diseasesMap.set(issue.issueNameTh.toLowerCase(), {
        diseaseNameTh: issue.issueNameTh,
        category: issue.category,
        symptomsTh: issue.symptoms,
        preventionAndCureTh: issue.treatmentSteps.join(' · '),
      });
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

  const [savedScan] = await db
    .insert(aiScanHistories)
    .values({
      userId: params.userId ?? null,
      scanMode: params.mode,
      matchedPlantId: matchedPlant?.id ?? null,
      predictedCommonTh: topCandidate?.commonNameTh ?? null,
      predictedScientific: topCandidate?.scientificName ?? null,
      confidenceScore: topCandidate?.confidence ?? null,
      aiResult: analysis as unknown as Record<string, unknown>,
    })
    .returning();

  return {
    scanId: savedScan.id,
    mode: params.mode,
    isPlantDetected: analysis.isPlantDetected ?? true,
    summaryTh: analysis.summaryTh,
    candidates: analysis.candidates || [],
    careGuide: analysis.careGuide,
    commonDiseases: Array.from(diseasesMap.values()),
    diagnosis: analysis.diagnosis,
    matchedPlant,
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
