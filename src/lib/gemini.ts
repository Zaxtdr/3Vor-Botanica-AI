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

function getGeminiClient(): GoogleGenAI {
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
