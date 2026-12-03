import type {
  CareActionType,
  DifficultyLevel,
  LightLevel,
  PlacementType,
  PlantCategory,
  WaterNeed,
} from '../types/botanica';

export const CATEGORY_LABELS: Record<PlantCategory | 'all', string> = {
  all: 'ทุกหมวดหมู่',
  foliage: 'ไม้ใบประดับ',
  variegated: 'ไม้ด่างสะสม',
  air_purifying: 'ไม้ฟอกอากาศ',
  auspicious: 'ไม้มงคลไทย',
  succulent: 'ไม้อวบน้ำ',
  flowering: 'ไม้ใบสีและไม้ดอก',
};

export const LIGHT_LABELS: Record<LightLevel | 'all', string> = {
  all: 'ทุกระดับแสง',
  low: 'แสงน้อย (ในอาคาร)',
  indirect: 'แสงรำไร',
  bright_indirect: 'แสงสว่างรำไร',
  full_sun: 'แดดจัด',
};

export const WATER_LABELS: Record<WaterNeed | 'all', string> = {
  all: 'ทุกระดับน้ำ',
  low: 'รดน้ำน้อย',
  medium: 'รดน้ำปานกลาง',
  high: 'ชอบความชื้นสูง',
};

export const DIFFICULTY_LABELS: Record<DifficultyLevel | 'all', string> = {
  all: 'ทุกระดับการดูแล',
  easy: 'เลี้ยงง่าย',
  moderate: 'ปานกลาง',
  expert: 'ต้องดูแลพิเศษ',
};

export const PLACEMENT_LABELS: Record<PlacementType, string> = {
  indoor: 'ในห้อง / ในบ้าน',
  balcony: 'ระเบียงคอนโด',
  shaded_outdoor: 'โรงเรือน / ใต้ร่มไม้',
  full_outdoor: 'กลางแจ้ง',
};

export const ACTION_LABELS: Record<CareActionType, string> = {
  water: 'รดน้ำ',
  fertilize: 'ใส่ปุ๋ย',
  repot: 'เปลี่ยนกระถาง',
  prune: 'ตัดแต่งใบ',
  treat_pest: 'กำจัดศัตรูพืช',
  photo_update: 'บันทึกภาพพัฒนาการ',
};

export function formatThaiDate(isoDate: string): string {
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  return parsed.toLocaleDateString('th-TH', {
    day: 'numeric',
    month: 'short',
    year: '2-digit',
  });
}

export function getDaysRemaining(targetIsoDate: string): number {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = new Date(targetIsoDate);
  target.setHours(0, 0, 0, 0);
  return Math.round((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
}
