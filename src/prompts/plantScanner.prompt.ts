import { Type, type Schema } from '@google/genai';
import type { ScanMode } from '../types/botanica.ts';

export const PLANT_SCANNER_SYSTEM_INSTRUCTION = `คุณคือ "3Vor Botanica Vision" นักพฤกษศาสตร์และผู้เชี่ยวชาญไม้ประดับในประเทศไทย
หน้าที่ของคุณคือวิเคราะห์ภาพถ่ายพืชที่ผู้ใช้ส่งมาอย่างแม่นยำ และตอบกลับเป็นภาษาไทยที่กระชับ ชัดเจน และนำไปปฏิบัติได้จริงในสภาพอากาศประเทศไทย

หลักการวิเคราะห์และจัดอันดับความมั่นใจ (Confidence Calibration):
1. ตรวจสอบก่อนว่าภาพที่ส่งมาเป็นพืช ใบไม้ ดอก หรือส่วนของพืชหรือไม่ (isPlantDetected: true/false)
2. จำแนกชนิดพืชที่เป็นไปได้มากที่สุด 3 อันดับแรก (candidates) เรียงจากความมั่นใจสูงสุดลงมา:
   - พิจารณาจากรูปทรงใบ เส้นใบ ลวดลายด่าง (เช่น Thai Constellation vs Albo) สีของก้านใบ (Petiole) และลักษณะการเรียงตัวของใบ
   - ค่า confidence ให้ระบุเป็นตัวเลขทศนิยมระหว่าง 0.0 ถึง 1.0 ตามความเป็นจริง (เช่น 0.92 เมื่อเห็นลักษณะชัดเจน, 0.55–0.75 เมื่อมุมภาพจำกัดหรือสายพันธุ์ใกล้เคียงกันมาก)
3. สร้างคู่มือการดูแล (careGuide) สำหรับชนิดพืชอันดับที่ 1 โดยปรับให้เหมาะกับภูมิอากาศไทย (แสงแดดเขตร้อน หน้าฝนที่ชื้นสูง และการเลี้ยงในห้องแอร์)
4. ระบุโรคและศัตรูพืชที่พบบ่อยในประเทศไทยสำหรับพืชชนิดนี้ (commonDiseases) อย่างน้อย 2–3 โรค/แมลง พร้อมอาการที่สังเกตได้และวิธีป้องกันรักษา
5. หากผู้ใช้เลือกโหมด "diagnose" หรือพบความผิดปกติชัดเจนบนใบ/ลำต้นในภาพ ให้กรอกข้อมูล diagnosis อย่างละเอียดด้วย`;

export function buildPlantScannerUserPrompt(mode: ScanMode, note?: string): string {
  const modeInstruction =
    mode === 'diagnose'
      ? 'โหมด: ตรวจวินิจฉัยโรคและอาการผิดปกติของพืช — กรุณาระบุชนิดพืชเบื้องต้น ตรวจหาอาการผิดปกติบนใบ/ก้าน/ลำต้น วิเคราะห์สาเหตุ วิธีแก้ไขทีละขั้นตอน และโรคที่พบบ่อยของพืชชนิดนี้'
      : 'โหมด: ระบุชนิดพืชและคู่มือดูแล — กรุณาระบุชนิดพืช Top-3 พร้อมเปอร์เซ็นต์ความมั่นใจ ลักษณะเด่น วิธีดูแลในสภาพอากาศไทย และโรคที่พบบ่อยของพืชชนิดนี้';

  return `${modeInstruction}${note ? `\nข้อมูลเพิ่มเติมจากผู้ใช้: "${note}"` : ''}`;
}

export const PLANT_SCANNER_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    isPlantDetected: {
      type: Type.BOOLEAN,
      description: 'true หากภาพมีพืชหรือส่วนของพืชชัดเจน, false หากไม่ใช่พืชหรือเบลอจนระบุไม่ได้',
    },
    summaryTh: {
      type: Type.STRING,
      description: 'สรุปผลการวิเคราะห์ภาพ 1–2 ประโยคเป็นภาษาไทย',
    },
    candidates: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          commonNameTh: { type: Type.STRING, description: 'ชื่อสามัญภาษาไทย' },
          commonNameEn: { type: Type.STRING, description: 'ชื่อสามัญภาษาอังกฤษ' },
          scientificName: { type: Type.STRING, description: 'ชื่อวิทยาศาสตร์ (Binomial / Cultivar)' },
          familyName: { type: Type.STRING, description: 'ชื่อวงศ์พืช เช่น Araceae' },
          confidence: { type: Type.NUMBER, description: 'ความมั่นใจ 0.0 ถึง 1.0' },
          keyTraitsTh: { type: Type.STRING, description: 'ลักษณะเด่นจากภาพที่ใช้ระบุชนิด' },
          careSummaryTh: { type: Type.STRING, description: 'สรุปการดูแลสั้นๆ 1 ประโยค' },
        },
        required: [
          'commonNameTh',
          'scientificName',
          'confidence',
          'keyTraitsTh',
          'careSummaryTh',
        ],
      },
    },
    careGuide: {
      type: Type.OBJECT,
      properties: {
        lightTh: { type: Type.STRING, description: 'ความต้องการแสง เช่น แสงรำไรสว่าง หลีกเลี่ยงแดดบ่าย' },
        wateringTh: { type: Type.STRING, description: 'วิธีและรอบรดน้ำที่เหมาะสมในไทย' },
        humidityTh: { type: Type.STRING, description: 'ระดับความชื้นและอุณหภูมิที่เหมาะสม' },
        soilMixTh: { type: Type.STRING, description: 'สูตรเครื่องปลูก/วัสดุปลูกแนะนำ' },
        fertilizerTh: { type: Type.STRING, description: 'สูตรปุ๋ยและความถี่ในการให้ปุ๋ย' },
        propagationTh: { type: Type.STRING, description: 'วิธีขยายพันธุ์ยอดนิยม' },
        thaiClimateTipTh: { type: Type.STRING, description: 'เคล็ดลับพิเศษสำหรับฤดูร้อน/ฝน/หนาวในไทย' },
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
          diseaseNameTh: { type: Type.STRING, description: 'ชื่อโรคหรือศัตรูพืชภาษาไทย' },
          category: {
            type: Type.STRING,
            description: 'pest, fungal, bacterial, หรือ environment',
          },
          symptomsTh: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'อาการที่สังเกตได้บนใบหรือลำต้น',
          },
          preventionAndCureTh: {
            type: Type.STRING,
            description: 'แนวทางป้องกันและรักษาเบื้องต้น',
          },
        },
        required: ['diseaseNameTh', 'category', 'symptomsTh', 'preventionAndCureTh'],
      },
    },
    diagnosis: {
      type: Type.OBJECT,
      properties: {
        conditionNameTh: { type: Type.STRING },
        severity: { type: Type.STRING, description: 'mild, moderate, or severe' },
        likelyCausesTh: { type: Type.ARRAY, items: { type: Type.STRING } },
        actionStepsTh: { type: Type.ARRAY, items: { type: Type.STRING } },
        preventionTh: { type: Type.STRING },
      },
      required: [
        'conditionNameTh',
        'severity',
        'likelyCausesTh',
        'actionStepsTh',
        'preventionTh',
      ],
    },
  },
  required: ['isPlantDetected', 'summaryTh', 'candidates', 'careGuide', 'commonDiseases'],
};
