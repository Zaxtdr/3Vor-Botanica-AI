import { GoogleGenAI } from '@google/genai';
import {
  buildPlantScannerUserPrompt,
  PLANT_SCANNER_RESPONSE_SCHEMA,
  PLANT_SCANNER_SYSTEM_INSTRUCTION,
} from '../prompts/plantScanner.prompt.ts';
import type {
  IdentifyCandidate,
  ScanCareGuide,
  ScanCommonDisease,
  ScanMode,
} from '../types/botanica.ts';

import { PUBLIC_RELEASE_CONFIG } from './features.ts';

function getGeminiClient(): GoogleGenAI {
  if (!PUBLIC_RELEASE_CONFIG.aiScannerEnabled && !PUBLIC_RELEASE_CONFIG.aiPlantDoctorEnabled) {
    throw new Error('FEATURE_COMING_SOON');
  }
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY is not configured in server environment.');
  }
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export interface VisionAnalysisPayload {
  isPlantDetected: boolean;
  summaryTh: string;
  candidates: IdentifyCandidate[];
  careGuide: ScanCareGuide;
  commonDiseases: ScanCommonDisease[];
  diagnosis?: {
    conditionNameTh: string;
    severity: 'mild' | 'moderate' | 'severe';
    likelyCausesTh: string[];
    actionStepsTh: string[];
    preventionTh: string;
  };
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseFriendlyGeminiError(err: unknown): Error {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('GEMINI_API_KEY')) {
    return new Error('GEMINI_API_KEY is not configured in server environment.');
  }
  if (raw.includes('503') || raw.includes('UNAVAILABLE') || raw.includes('high demand')) {
    return new Error('ระบบวิเคราะห์ AI กำลังมีผู้ใช้งานหนาแน่นชั่วคราว กรุณาลองกดวิเคราะห์อีกครั้งในอีกสักครู่');
  }
  if (raw.includes('429') || raw.includes('RESOURCE_EXHAUSTED')) {
    return new Error('โควตาการใช้งาน Gemini API เต็มชั่วคราว กรุณารอสักครู่แล้วลองใหม่');
  }
  if (raw.includes('403') || raw.includes('400') || raw.includes('API_KEY_INVALID')) {
    return new Error('คีย์ Gemini API ไม่ถูกต้องหรือไม่มีสิทธิ์ใช้งาน กรุณาตรวจสอบใน Settings > Secrets');
  }
  return new Error(raw);
}

export async function analyzePlantImage(params: {
  imageBase64: string;
  mimeType: string;
  mode: ScanMode;
  note?: string;
}): Promise<VisionAnalysisPayload> {
  const ai = getGeminiClient();
  const userPrompt = buildPlantScannerUserPrompt(params.mode, params.note);

  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: params.mimeType,
                data: params.imageBase64,
              },
            },
            { text: userPrompt },
          ],
        },
        config: {
          systemInstruction: PLANT_SCANNER_SYSTEM_INSTRUCTION,
          responseMimeType: 'application/json',
          responseSchema: PLANT_SCANNER_RESPONSE_SCHEMA,
        },
      });

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        throw new Error('AI returned an empty response.');
      }
      return JSON.parse(rawText) as VisionAnalysisPayload;
    } catch (err: unknown) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient = msg.includes('503') || msg.includes('UNAVAILABLE');
      if (!isTransient || attempt === 2) {
        throw parseFriendlyGeminiError(err);
      }
      await sleep(900 * (attempt + 1));
    }
  }

  throw parseFriendlyGeminiError(lastError);
}

export interface GeneratedMissingSpeciesProfile {
  thaiName: string;
  commonNameEn: string | null;
  summaryTh: string;
  keyTraitsTh: string;
  careSummaryTh: string;
  careGuide: ScanCareGuide;
  fertilizer: string;
  commonDiseases: ScanCommonDisease[];
}

export async function generateMissingSpeciesThaiProfile(params: {
  scientificName: string;
  familyName?: string | null;
  commonNames?: string[];
  note?: string;
}): Promise<GeneratedMissingSpeciesProfile> {
  const ai = getGeminiClient();
  const { Type } = await import('@google/genai');

  const schema = {
    type: Type.OBJECT,
    properties: {
      thaiName: { type: Type.STRING, description: 'ชื่อสามัญภาษาไทยที่ปรากฏในฐานข้อมูล หรือใช้ชื่อวิทยาศาสตร์/ชื่ออังกฤษเดิมหากไม่มีชื่อไทย (ห้ามประดิษฐ์ชื่อใหม่)' },
      commonNameEn: { type: Type.STRING, description: 'ชื่อสามัญภาษาอังกฤษหลัก' },
      summaryTh: { type: Type.STRING, description: 'สรุปจุดเด่นและความน่าสนใจของพืช 1-2 ประโยคเป็นภาษาไทย' },
      keyTraitsTh: { type: Type.STRING, description: 'ลักษณะเด่นของใบ ดอก หรือทรงพุ่ม 1 ประโยค' },
      careSummaryTh: { type: Type.STRING, description: 'สรุปการดูแลสั้นๆ 1 ประโยค' },
      fertilizer: { type: Type.STRING, description: 'คำแนะนำสูตรปุ๋ยและความถี่ในการให้ปุ๋ย' },
      careGuide: {
        type: Type.OBJECT,
        properties: {
          lightTh: { type: Type.STRING },
          wateringTh: { type: Type.STRING },
          humidityTh: { type: Type.STRING },
          soilMixTh: { type: Type.STRING },
          fertilizerTh: { type: Type.STRING },
          propagationTh: { type: Type.STRING },
          thaiClimateTipTh: { type: Type.STRING },
        },
        required: [
          'lightTh',
          'wateringTh',
          'humidityTh',
          'soilMixTh',
          'fertilizerTh',
          'propagationTh',
          'thaiClimateTipTh',
        ],
      },
      commonDiseases: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            diseaseNameTh: { type: Type.STRING },
            category: { type: Type.STRING },
            symptomsTh: { type: Type.ARRAY, items: { type: Type.STRING } },
            preventionAndCureTh: { type: Type.STRING },
          },
          required: ['diseaseNameTh', 'category', 'symptomsTh', 'preventionAndCureTh'],
        },
      },
    },
    required: [
      'thaiName',
      'summaryTh',
      'keyTraitsTh',
      'careSummaryTh',
      'fertilizer',
      'careGuide',
      'commonDiseases',
    ],
  };

  const hintEn =
    params.commonNames && params.commonNames.length > 0
      ? `ชื่อภาษาอังกฤษที่พบ: ${params.commonNames.slice(0, 4).join(', ')}`
      : '';
  const hintFamily = params.familyName ? `วงศ์: ${params.familyName}` : '';
  const userNote = params.note ? `บริบทเพิ่มเติม: ${params.note}` : '';

  const prompt = `สรุปข้อมูลพฤกษศาสตร์และคู่มือเลี้ยงดูสำหรับสภาพอากาศประเทศไทย (ตอบเป็นภาษาไทยสำหรับคำแนะนำการเลี้ยงดู โดยห้ามตั้งหรือประดิษฐ์ชื่อพืชใหม่):
ชื่อวิทยาศาสตร์: ${params.scientificName}
${hintFamily}
${hintEn}
${userNote}
หากไม่ทราบชื่อไทยแท้จริงของพืชนี้อย่างแน่ชัด ให้ใช้ชื่อวิทยาศาสตร์หรือชื่อภาษาอังกฤษในช่อง thaiName`;

  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction:
            'คุณคือนักพฤกษศาสตร์ไทย ผู้เชี่ยวชาญการแปลและสรุปคู่มือดูแลไม้ประดับให้อ่านง่ายและใช้ได้จริงในภูมิอากาศประเทศไทย',
          responseMimeType: 'application/json',
          responseSchema: schema,
        },
      });
      const rawText = (response.text ?? '').trim();
      if (!rawText) throw new Error('AI returned an empty missing-data response.');
      return JSON.parse(rawText) as GeneratedMissingSpeciesProfile;
    } catch (err: unknown) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient = msg.includes('503') || msg.includes('UNAVAILABLE');
      if (!isTransient || attempt === 2) {
        throw parseFriendlyGeminiError(err);
      }
      await sleep(900 * (attempt + 1));
    }
  }

  throw parseFriendlyGeminiError(lastError);
}

export async function streamCareAssistant(params: {
  plantContext?: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  userMessage: string;
}) {
  const ai = getGeminiClient();

  const systemInstruction = `คุณคือ "ผู้ช่วยดูแลต้นไม้ 3Vor Botanica AI" ผู้เชี่ยวชาญไม้ประดับในสภาพอากาศประเทศไทย
หลักการตอบ:
1. ตอบเป็นภาษาไทยที่สุภาพ ชัดเจน ปฏิบัติตามได้จริงเป็นข้อๆ
2. คำนึงถึงภูมิอากาศไทย (แสงแดดเมืองร้อน ความชื้นฤดูฝน อากาศแห้งในห้องแอร์)
3. หากมีข้อมูลต้นไม้ในสวนของผู้ใช้ ให้ปรับคำแนะนำให้ตรงกับขนาดกระถาง ตำแหน่งวาง และรอบรดน้ำของต้นนั้นๆ
4. ไม่ต้องสร้างข้อมูลเท็จ หากต้องวินิจฉัยโรคที่ซับซ้อนให้แนะนำวิธีสังเกตเพิ่มเติม
${params.plantContext ? `\nข้อมูลบริบทต้นไม้ของผู้ใช้:\n${params.plantContext}` : ''}`;

  const geminiHistory = params.history.slice(-10).map((msg) => ({
    role: msg.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: msg.content }],
  }));

  const chat = ai.chats.create({
    model: 'gemini-4-hydrogen',
    history: geminiHistory,
    config: {
      systemInstruction,
    },
  });

  return chat.sendMessageStream({ message: params.userMessage });
}
