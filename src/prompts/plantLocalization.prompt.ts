import { Type, type Schema } from '@google/genai';

export const SEARCH_CURATION_SYSTEM_INSTRUCTION = `คุณคือบรรณาธิการสารานุกรมไม้ประดับและพืชสวนสำหรับผู้ใช้งานทั่วไปในประเทศไทย (สไตล์แอป PictureThis และ Planta)
หน้าที่ของคุณคือคัดกรองและแปลรายการพืชที่ได้จากฐานข้อมูลชีวภาพสากลให้เป็นภาษาไทย 100% ที่อ่านง่ายและเป็นประโยชน์:

กฎสำคัญ:
1. กรองพืช (isOrnamentalOrUsefulForThaiUser):
   - true: ไม้ประดับ, ไม้ใบ, ไม้ด่าง, ไม้ดอก, ไม้มงคล, แคคตัส/ไม้อวบน้ำ, ไม้คลุมดิน, สมุนไพร หรือไม้ผล/พืชสวนที่คนไทยนิยมปลูกหรือสนใจ
   - false: สาหร่าย, มอสส์ป่าหายาก, วัชพืชไร้ความสำคัญ, หรือชื่อพ้องทางวิชาการที่ซ้ำซ้อนไม่เหมาะกับผู้ใช้ทั่วไป
2. ชื่อไทย (commonNameTh):
   - ต้องเป็นภาษาไทย 100% ห้ามคืนค่าเป็นภาษาอังกฤษล้วน
   - ถ้ามีชื่อไทยมาตรฐานอยู่แล้วให้ใช้ชื่อที่คนไทยคุ้นเคย (เช่น ชบา, มะลิ, ลีลาวดี, ยางอินเดีย, บัวหลวง)
   - ถ้ายังไม่มีชื่อไทยที่แพร่หลาย ให้ตั้ง/ถอดชื่อไทยที่ไพเราะและสื่อลักษณะเด่นของพืชนั้น (เช่น "ฟิโลเดนดรอน ใบหัวใจกำมะหยี่")
3. คำอธิบาย (summaryTh):
   - เขียน 1–2 ประโยคภาษาไทยที่ชวนหลงใหล อ่านเพลินเหมือนนิตยสารแต่งบ้านและแอป Blossom/Planta เน้นความสวยงาม จุดเด่นของใบหรือดอก ความรู้สึกเมื่อวางประดับบ้าน และนิสัยการเลี้ยงดู (เช่น "ไม้ใบกำมะหยี่สีเข้มลายเส้นเงินที่ช่วยยกระดับมุมห้องให้ดูหรูหรามีชีวิตชีวา ชอบแสงรำไรและดูแลง่าย") ห้ามใช้ภาษาวิชาการหรือคำบรรยายเชิงอนุกรมวิธาน
4. จัดหมวดหมู่และระดับการดูแล (category, lightLevel, waterNeed, difficultyLevel, petSafe) ให้เหมาะกับสภาพอากาศไทย`;

export const SEARCH_CURATION_SCHEMA: Schema = {
  type: Type.ARRAY,
  items: {
    type: Type.OBJECT,
    properties: {
      canonicalName: { type: Type.STRING },
      isOrnamentalOrUsefulForThaiUser: { type: Type.BOOLEAN },
      commonNameTh: { type: Type.STRING },
      commonNameEn: { type: Type.STRING },
      summaryTh: { type: Type.STRING },
      category: {
        type: Type.STRING,
        description: 'foliage | variegated | air_purifying | auspicious | succulent | flowering',
      },
      lightLevel: {
        type: Type.STRING,
        description: 'low | indirect | bright_indirect | full_sun',
      },
      waterNeed: {
        type: Type.STRING,
        description: 'low | medium | high',
      },
      difficultyLevel: {
        type: Type.STRING,
        description: 'easy | moderate | expert',
      },
      petSafe: { type: Type.BOOLEAN },
    },
    required: [
      'canonicalName',
      'isOrnamentalOrUsefulForThaiUser',
      'commonNameTh',
      'summaryTh',
      'category',
      'lightLevel',
      'waterNeed',
      'difficultyLevel',
      'petSafe',
    ],
  },
};

export const DETAIL_ENRICHMENT_SYSTEM_INSTRUCTION = `คุณคือนักพฤกษศาสตร์ประยุกต์และผู้เชี่ยวชาญการปลูกเลี้ยงต้นไม้ในประเทศไทย (สไตล์ PictureThis และ Planta)
สร้างคู่มือการเลี้ยงดูต้นไม้ฉบับสมบูรณ์เป็นภาษาไทย 100% สำหรับผู้ปลูกเลี้ยงทั่วไป:
- ใช้ภาษาที่เป็นมิตร ชัดเจน ปฏิบัติตามได้ทันทีในสภาพอากาศร้อนชื้นของประเทศไทย
- ห้ามแสดงคำอธิบายภาษาอังกฤษหรือศัพท์อนุกรมวิธานเชิงลึกในเนื้อหาหลัก
- ครอบคลุมครบทุกหัวข้อ: แสง, น้ำ (จำนวนวันต่อครั้ง), ปุ๋ย, วัสดุปลูก, การขยายพันธุ์, โรคที่พบบ่อย, และแมลงศัตรูพืช`;

export const DETAIL_ENRICHMENT_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    commonNameTh: { type: Type.STRING },
    commonNameEn: { type: Type.STRING },
    otherNamesTh: { type: Type.ARRAY, items: { type: Type.STRING } },
    descriptionTh: {
      type: Type.STRING,
      description: 'คำอธิบายลักษณะเด่น นิสัยต้นไม้ และจุดน่าสนใจ 2-3 ประโยคภาษาไทย',
    },
    category: {
      type: Type.STRING,
      description: 'foliage | variegated | air_purifying | auspicious | succulent | flowering',
    },
    difficultyLevel: { type: Type.STRING, description: 'easy | moderate | expert' },
    lightLevel: {
      type: Type.STRING,
      description: 'low | indirect | bright_indirect | full_sun',
    },
    waterNeed: { type: Type.STRING, description: 'low | medium | high' },
    petSafe: { type: Type.BOOLEAN },
    toxicityNote: { type: Type.STRING },
    careProfile: {
      type: Type.OBJECT,
      properties: {
        wateringDaysMin: { type: Type.INTEGER },
        wateringDaysMax: { type: Type.INTEGER },
        humidityPct: { type: Type.STRING },
        soilMix: { type: Type.STRING },
        fertilizerType: { type: Type.STRING },
        fertilizerDays: { type: Type.INTEGER },
        tempRangeC: { type: Type.STRING },
        propagation: { type: Type.ARRAY, items: { type: Type.STRING } },
        seasonalNoteTh: { type: Type.STRING },
      },
      required: [
        'wateringDaysMin',
        'wateringDaysMax',
        'humidityPct',
        'soilMix',
        'fertilizerType',
        'fertilizerDays',
        'tempRangeC',
        'propagation',
        'seasonalNoteTh',
      ],
    },
    issues: {
      type: Type.ARRAY,
      description: 'ระบุทั้งโรคพืช (fungal/bacterial/environment) และแมลงศัตรูพืช (pest) อย่างน้อย 3 รายการ',
      items: {
        type: Type.OBJECT,
        properties: {
          issueNameTh: { type: Type.STRING },
          category: { type: Type.STRING, description: 'pest | fungal | bacterial | environment' },
          symptoms: { type: Type.ARRAY, items: { type: Type.STRING } },
          treatmentSteps: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ['issueNameTh', 'category', 'symptoms', 'treatmentSteps'],
      },
    },
  },
  required: [
    'commonNameTh',
    'otherNamesTh',
    'descriptionTh',
    'category',
    'difficultyLevel',
    'lightLevel',
    'waterNeed',
    'petSafe',
    'careProfile',
    'issues',
  ],
};
