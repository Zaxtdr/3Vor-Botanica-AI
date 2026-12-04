import { GoogleGenAI } from '@google/genai';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { plantIssues, plants } from '../db/schema.ts';
import {
  DETAIL_ENRICHMENT_SCHEMA,
  DETAIL_ENRICHMENT_SYSTEM_INSTRUCTION,
  SEARCH_CURATION_SCHEMA,
  SEARCH_CURATION_SYSTEM_INSTRUCTION,
} from '../prompts/plantLocalization.prompt.ts';
import { buildThaiSearchText } from '../lib/plantText.ts';
import type {
  DifficultyLevel,
  LightLevel,
  PlantCareProfile,
  PlantCategory,
  PlantRecord,
  WaterNeed,
} from '../types/botanica.ts';

import { PUBLIC_RELEASE_CONFIG } from '../lib/features.ts';

function getGeminiClient(): GoogleGenAI | null {
  if (!PUBLIC_RELEASE_CONFIG.aiBackgroundEnrichmentEnabled) return null;
  if (!process.env.GEMINI_API_KEY) return null;
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

export interface RawExternalSearchCandidate {
  canonicalName: string;
  scientificName: string;
  familyName: string;
  rawCommonNameTh: string | null;
  rawCommonNameEn: string | null;
}

export interface CuratedThaiSearchEntry {
  canonicalName: string;
  isOrnamentalOrUsefulForThaiUser: boolean;
  commonNameTh: string;
  commonNameEn?: string;
  summaryTh: string;
  category: PlantCategory;
  lightLevel: LightLevel;
  waterNeed: WaterNeed;
  difficultyLevel: DifficultyLevel;
  petSafe: boolean;
}

const curationMemoryCache = new Map<string, { item: CuratedThaiSearchEntry; expiresAt: number }>();
const CURATION_TTL_MS = 30 * 60 * 1000;

function normalizeCategory(val?: string): PlantCategory {
  if (
    val === 'foliage' ||
    val === 'variegated' ||
    val === 'air_purifying' ||
    val === 'auspicious' ||
    val === 'succulent' ||
    val === 'flowering'
  ) {
    return val;
  }
  return 'foliage';
}

function normalizeLight(val?: string): LightLevel {
  if (val === 'low' || val === 'indirect' || val === 'bright_indirect' || val === 'full_sun') {
    return val;
  }
  return 'bright_indirect';
}

function normalizeWater(val?: string): WaterNeed {
  if (val === 'low' || val === 'medium' || val === 'high') return val;
  return 'medium';
}

function normalizeDifficulty(val?: string): DifficultyLevel {
  if (val === 'easy' || val === 'moderate' || val === 'expert') return val;
  return 'easy';
}

function slugifyCanonical(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120);
}

function toBinomialLookupKey(name: string): string {
  return name
    .replace(/[×✕]/g, ' ')
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .slice(0, 2)
    .join(' ');
}

export async function curateAndTranslateSearchBatch(
  candidates: RawExternalSearchCandidate[]
): Promise<Map<string, CuratedThaiSearchEntry>> {
  const resultMap = new Map<string, CuratedThaiSearchEntry>();
  if (candidates.length === 0) return resultMap;

  const toTranslate: RawExternalSearchCandidate[] = [];
  for (const cand of candidates) {
    const key = toBinomialLookupKey(cand.canonicalName);
    const cached = curationMemoryCache.get(key);
    if (cached && cached.expiresAt > Date.now()) {
      resultMap.set(key, cached.item);
    } else {
      toTranslate.push(cand);
    }
  }

  if (toTranslate.length === 0) return resultMap;

  const ai = getGeminiClient();
  if (!ai) {
    for (const c of toTranslate) {
      resultMap.set(toBinomialLookupKey(c.canonicalName), {
        canonicalName: c.canonicalName,
        isOrnamentalOrUsefulForThaiUser: true,
        commonNameTh: c.rawCommonNameTh || c.rawCommonNameEn || c.canonicalName,
        commonNameEn: c.rawCommonNameEn || undefined,
        summaryTh: `ไม้ประดับสายพันธุ์ ${c.canonicalName} นิยมปลูกประดับในสภาพอากาศร้อนชื้น`,
        category: 'foliage',
        lightLevel: 'bright_indirect',
        waterNeed: 'medium',
        difficultyLevel: 'moderate',
        petSafe: false,
      });
    }
    return resultMap;
  }

  try {
    const prompt = `กรุณาคัดกรองเฉพาะไม้ประดับหรือพืชที่มีประโยชน์ต่อผู้ใช้งานชาวไทย และแปลข้อมูลต่อไปนี้เป็นภาษาไทยทั้งหมด:\n${JSON.stringify(
      toTranslate.map((c) => ({
        canonicalName: c.canonicalName,
        familyName: c.familyName,
        existingThaiName: c.rawCommonNameTh,
        englishName: c.rawCommonNameEn,
      }))
    )}`;

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        systemInstruction: SEARCH_CURATION_SYSTEM_INSTRUCTION,
        responseMimeType: 'application/json',
        responseSchema: SEARCH_CURATION_SCHEMA,
      },
    });

    const parsed = JSON.parse((response.text ?? '[]').trim()) as CuratedThaiSearchEntry[];
    for (const item of parsed) {
      const normalized: CuratedThaiSearchEntry = {
        ...item,
        category: normalizeCategory(item.category),
        lightLevel: normalizeLight(item.lightLevel),
        waterNeed: normalizeWater(item.waterNeed),
        difficultyLevel: normalizeDifficulty(item.difficultyLevel),
      };
      const key = toBinomialLookupKey(item.canonicalName);
      resultMap.set(key, normalized);
      curationMemoryCache.set(key, {
        item: normalized,
        expiresAt: Date.now() + CURATION_TTL_MS,
      });
    }
  } catch (err) {
    console.warn('Batch Thai curation warning, falling back gracefully:', err);
    for (const c of toTranslate) {
      const key = toBinomialLookupKey(c.canonicalName);
      if (!resultMap.has(key)) {
        resultMap.set(key, {
          canonicalName: c.canonicalName,
          isOrnamentalOrUsefulForThaiUser: true,
          commonNameTh: c.rawCommonNameTh || c.rawCommonNameEn || c.canonicalName,
          commonNameEn: c.rawCommonNameEn || undefined,
          summaryTh: `ไม้ประดับในวงศ์ ${c.familyName} เหมาะสำหรับปลูกประดับในสภาพอากาศไทย`,
          category: 'foliage',
          lightLevel: 'bright_indirect',
          waterNeed: 'medium',
          difficultyLevel: 'moderate',
          petSafe: false,
        });
      }
    }
  }

  return resultMap;
}

export async function enrichAndCachePlantProfile(params: {
  canonicalName: string;
  scientificName: string;
  familyName: string;
  rawCommonNameTh?: string | null;
  rawCommonNameEn?: string | null;
  rawReferenceSummary?: string | null;
  imageUrl: string | null;
  galleryUrls: Array<{ url: string; source: string; attribution?: string }>;
  gbifKey?: number | null;
  inatId?: number | null;
  sourceName?: string;
  sourceUrl?: string;
  sourceId?: string;
}): Promise<PlantRecord> {
  const ai = getGeminiClient();
  const slug = slugifyCanonical(params.canonicalName);

  const resolvedSourceName =
    params.sourceName ||
    (params.gbifKey ? 'GBIF' : params.inatId ? 'iNaturalist' : '');
  const resolvedSourceId =
    params.sourceId ||
    (params.gbifKey ? String(params.gbifKey) : params.inatId ? String(params.inatId) : '');
  const resolvedSourceUrl =
    params.sourceUrl ||
    (params.gbifKey
      ? `https://www.gbif.org/species/${params.gbifKey}`
      : params.inatId
        ? `https://www.inaturalist.org/taxa/${params.inatId}`
        : '');

  if (!resolvedSourceName || !resolvedSourceUrl || !resolvedSourceId) {
    throw new Error('Cannot cache unverified plant profile without external source provenance.');
  }

  // Return existing cached DB record if present
  const [existing] = await db.select().from(plants).where(eq(plants.slug, slug)).limit(1);
  if (existing) {
    const existingIssues = await db
      .select()
      .from(plantIssues)
      .where(eq(plantIssues.plantId, existing.id));
    return {
      ...(existing as PlantRecord),
      issues: existingIssues as PlantRecord['issues'],
    };
  }

  interface EnrichedPayload {
    commonNameTh: string;
    commonNameEn?: string;
    otherNamesTh: string[];
    descriptionTh: string;
    category: string;
    difficultyLevel: string;
    lightLevel: string;
    waterNeed: string;
    petSafe: boolean;
    toxicityNote?: string;
    careProfile: PlantCareProfile;
    issues: Array<{
      issueNameTh: string;
      category: string;
      symptoms: string[];
      treatmentSteps: string[];
    }>;
  }

  let enriched: EnrichedPayload | null = null;

  if (ai) {
    try {
      const prompt = `สรุปข้อมูลการเลี้ยงดูต้นไม้ฉบับภาษาไทยจากข้อมูลจริงสำหรับ:
- ชื่อวิทยาศาสตร์: ${params.scientificName}
- วงศ์: ${params.familyName}
- ชื่อไทยในฐานข้อมูล (ถ้ามี): ${params.rawCommonNameTh || 'ไม่มี (ห้ามตั้งชื่อใหม่ ให้ใช้ชื่ออังกฤษหรือชื่อวิทยาศาสตร์)'}
- ชื่อภาษาอังกฤษ: ${params.rawCommonNameEn || '-'}
- ข้อมูลอ้างอิงเบื้องต้น: ${params.rawReferenceSummary || '-'}`;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction: DETAIL_ENRICHMENT_SYSTEM_INSTRUCTION,
          responseMimeType: 'application/json',
          responseSchema: DETAIL_ENRICHMENT_SCHEMA,
        },
      });

      enriched = JSON.parse((response.text ?? '').trim()) as EnrichedPayload;
    } catch (err) {
      console.warn('Detail Thai enrichment fallback:', err);
    }
  }

  const verifiedDisplayName = params.rawCommonNameTh || params.rawCommonNameEn || params.canonicalName;
  const fallbackNameTh = verifiedDisplayName;
  const finalPayload: EnrichedPayload = enriched
    ? {
        ...enriched,
        // Never allow invented Thai common name if external source had no Thai name
        commonNameTh: params.rawCommonNameTh || verifiedDisplayName,
      }
    : {
    commonNameTh: fallbackNameTh,
    commonNameEn: params.rawCommonNameEn || undefined,
    otherNamesTh: [],
    descriptionTh: `พรรณไม้ ${fallbackNameTh} (${params.canonicalName}) ในวงศ์ ${params.familyName} (อ้างอิง ${resolvedSourceName})`,
    category: 'foliage',
    difficultyLevel: 'moderate',
    lightLevel: 'bright_indirect',
    waterNeed: 'medium',
    petSafe: false,
    toxicityNote: 'ควรตรวจสอบความปลอดภัยก่อนให้สัตว์เลี้ยงเข้าใกล้',
    careProfile: {
      wateringDaysMin: 2,
      wateringDaysMax: 4,
      humidityPct: '55–75%',
      soilMix: 'ดินร่วนผสมกาบมะพร้าวสับและเพอร์ไลท์ระบายน้ำดี',
      fertilizerType: 'ปุ๋ยละลายช้าสูตรเสมอ 13-13-13',
      fertilizerDays: 30,
      tempRangeC: '22–34°C',
      propagation: ['ปักชำกิ่ง', 'แยกกอ'],
      seasonalNoteTh: 'ในฤดูฝนควรดูแลเรื่องการระบายน้ำก้นกระถางเพื่อป้องกันรากเน่า',
    },
    issues: [
      {
        issueNameTh: 'โรครากเน่าจากความชื้นสะสม',
        category: 'fungal',
        symptoms: ['ใบเหลืองซีดจากโคนต้น', 'หน้าดินแฉะมีกลิ่นอับ'],
        treatmentSteps: ['ลดความถี่การรดน้ำและเปลี่ยนเครื่องปลูกให้โปร่งขึ้น'],
      },
      {
        issueNameTh: 'เพลี้ยแป้งและไรแดง',
        category: 'pest',
        symptoms: ['พบปุยขาวใต้ใบหรือซอกกิ่ง', 'ใบหงิกงอ'],
        treatmentSteps: ['เช็ดทำความสะอาดใบและพ่นน้ำส้มควันไม้หรือน้ำมันสะเดา'],
      },
    ],
  };

  const accessionCode = params.inatId
    ? `VB-IN-${params.inatId}`
    : params.gbifKey
      ? `VB-GB-${params.gbifKey}`
      : `VB-TH-${Date.now().toString().slice(-4)}`;

  const computedAliases = Array.from(
    new Set(
      [finalPayload.commonNameTh, ...(finalPayload.otherNamesTh || []), finalPayload.commonNameEn]
        .filter((v): v is string => Boolean(v))
    )
  );
  const computedSynonyms = Array.from(
    new Set([params.canonicalName, params.scientificName].filter(Boolean))
  );
  const computedSearchText = buildThaiSearchText({
    commonNameTh: finalPayload.commonNameTh,
    commonNameEn: finalPayload.commonNameEn || params.rawCommonNameEn || null,
    tradeName: finalPayload.commonNameTh,
    scientificName: params.canonicalName,
    familyName: params.familyName,
    otherNamesTh: finalPayload.otherNamesTh || [],
    aliases: computedAliases,
    synonyms: computedSynonyms,
    descriptionTh: finalPayload.descriptionTh,
  });

  const [inserted] = await db
    .insert(plants)
    .values({
      slug,
      accessionCode,
      commonNameTh: finalPayload.commonNameTh,
      commonNameEn: finalPayload.commonNameEn || params.rawCommonNameEn || null,
      tradeName: params.rawCommonNameTh || null,
      otherNamesTh: params.rawCommonNameTh ? [params.rawCommonNameTh] : [],
      aliases: computedAliases,
      synonyms: computedSynonyms,
      searchText: computedSearchText,
      scientificName: params.canonicalName,
      familyName: params.familyName,
      category: normalizeCategory(finalPayload.category),
      difficultyLevel: normalizeDifficulty(finalPayload.difficultyLevel),
      lightLevel: normalizeLight(finalPayload.lightLevel),
      waterNeed: normalizeWater(finalPayload.waterNeed),
      petSafe: Boolean(finalPayload.petSafe),
      descriptionTh: finalPayload.descriptionTh,
      careProfile: finalPayload.careProfile,
      toxicityNote: finalPayload.toxicityNote || null,
      imageUrl: params.imageUrl,
      galleryUrls: params.galleryUrls,
      gbifKey: params.gbifKey ?? null,
      inatId: params.inatId ?? null,
      sourceName: resolvedSourceName,
      sourceUrl: resolvedSourceUrl,
      sourceId: resolvedSourceId,
      sourceOrigin: 'verified_external',
      aiEnrichedAt: new Date(),
      isPublished: true,
    })
    .onConflictDoNothing({ target: plants.slug })
    .returning();

  const savedPlant =
    inserted ||
    (await db.select().from(plants).where(eq(plants.slug, slug)).limit(1))[0];

  if (savedPlant && finalPayload.issues.length > 0) {
    const existingIssues = await db
      .select()
      .from(plantIssues)
      .where(eq(plantIssues.plantId, savedPlant.id));

    if (existingIssues.length === 0) {
      await db.insert(plantIssues).values(
        finalPayload.issues.map((issue) => ({
          plantId: savedPlant.id,
          issueNameTh: issue.issueNameTh,
          category:
            issue.category === 'pest' ||
            issue.category === 'fungal' ||
            issue.category === 'bacterial' ||
            issue.category === 'environment'
              ? issue.category
              : 'environment',
          symptoms: issue.symptoms,
          treatmentSteps: issue.treatmentSteps,
        }))
      );
    }
  }

  const savedIssues = await db
    .select()
    .from(plantIssues)
    .where(eq(plantIssues.plantId, savedPlant.id));

  return {
    ...(savedPlant as PlantRecord),
    issues: savedIssues as PlantRecord['issues'],
  };
}
