import { useEffect, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { PLACEMENT_LABELS } from '../../lib/labels';
import type { GardenItem, PlacementType, PlantRecord } from '../../types/botanica';

interface AddGardenModalProps {
  open: boolean;
  initialPlant: PlantRecord | null;
  initialCustomName?: string;
  onClose: () => void;
  onCreated: (item: GardenItem) => void;
}

export function AddGardenModal({
  open,
  initialPlant,
  initialCustomName,
  onClose,
  onCreated,
}: AddGardenModalProps) {
  const [plantsList, setPlantsList] = useState<PlantRecord[]>([]);
  const [selectedPlantId, setSelectedPlantId] = useState<string>('');
  const [customPlantName, setCustomPlantName] = useState('');
  const [nickname, setNickname] = useState('');
  const [placement, setPlacement] = useState<PlacementType>('indoor');
  const [potSizeInch, setPotSizeInch] = useState(6);
  const [wateringIntervalDays, setWateringIntervalDays] = useState(3);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    apiRequest<PlantRecord[]>('/api/v1/plants')
      .then((data) => setPlantsList(data))
      .catch(() => setPlantsList([]));
  }, [open]);

  useEffect(() => {
    if (initialPlant) {
      setSelectedPlantId(String(initialPlant.id));
      setNickname(initialPlant.commonNameTh);
      setCustomPlantName('');
      setWateringIntervalDays(initialPlant.careProfile.wateringDaysMin);
    } else if (initialCustomName) {
      setSelectedPlantId('custom');
      setCustomPlantName(initialCustomName);
      setNickname(initialCustomName);
      setWateringIntervalDays(3);
    } else {
      setSelectedPlantId('');
      setCustomPlantName('');
      setNickname('');
      setWateringIntervalDays(3);
    }
    setError(null);
  }, [initialPlant, initialCustomName, open]);

  if (!open) return null;

  const handlePlantChange = (val: string) => {
    setSelectedPlantId(val);
    if (val && val !== 'custom') {
      const found = plantsList.find((p) => String(p.id) === val);
      if (found) {
        if (!nickname.trim()) setNickname(found.commonNameTh);
        setWateringIntervalDays(found.careProfile.wateringDaysMin);
      }
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!nickname.trim()) {
      setError('กรุณาตั้งชื่อต้นไม้ของคุณ');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const isCustom = !selectedPlantId || selectedPlantId === 'custom';
      const created = await apiRequest<GardenItem>('/api/v1/garden', {
        method: 'POST',
        body: JSON.stringify({
          plantId: isCustom ? null : Number(selectedPlantId),
          customPlantName: isCustom ? customPlantName.trim() || nickname.trim() : null,
          nickname: nickname.trim(),
          placement,
          potSizeInch: Number(potSizeInch),
          wateringIntervalDays: Number(wateringIntervalDays),
        }),
      });
      onCreated(created);
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'ไม่สามารถบันทึกต้นไม้ได้');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#1C1917]/45 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-garden-title"
    >
      <div className="w-full max-w-lg rounded-lg border border-[#D6CEBE] bg-[#FBF9F5] shadow-xl">
        <div className="flex items-center justify-between border-b border-[#E4DDD0] px-6 py-4">
          <h2 id="add-garden-title" className="text-lg font-semibold text-[#1C1917]">
            เพิ่มต้นไม้เข้าสวนของฉัน
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="ปิดหน้าต่าง"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#E4DDD0] bg-white text-[#44403C] hover:bg-[#F3EFE7] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-6">
          <div>
            <label htmlFor="garden-species" className="block text-xs font-medium text-[#44403C]">
              เลือกชนิดพืชจากสารานุกรม
            </label>
            <select
              id="garden-species"
              value={selectedPlantId}
              onChange={(e) => handlePlantChange(e.target.value)}
              className="mt-1.5 w-full rounded-md border border-[#D6CEBE] bg-white px-3 py-2 text-sm text-[#1C1917] focus:border-[#14532D] focus:outline-none"
            >
              <option value="">-- เลือกจากสารานุกรม หรือกรอกเอง --</option>
              {plantsList.map((p) => (
                <option key={p.id} value={String(p.id)}>
                  {p.commonNameTh} ({p.scientificName})
                </option>
              ))}
              <option value="custom">อื่นๆ (ระบุชื่อชนิดพืชเอง)</option>
            </select>
          </div>

          {(!selectedPlantId || selectedPlantId === 'custom') && (
            <div>
              <label htmlFor="custom-plant-name" className="block text-xs font-medium text-[#44403C]">
                ชื่อชนิดพืช
              </label>
              <input
                id="custom-plant-name"
                type="text"
                value={customPlantName}
                onChange={(e) => setCustomPlantName(e.target.value)}
                placeholder="เช่น มอนสเตอร่า อัลโบ้"
                className="mt-1.5 w-full rounded-md border border-[#D6CEBE] bg-white px-3 py-2 text-sm text-[#1C1917] focus:border-[#14532D] focus:outline-none"
              />
            </div>
          )}

          <div>
            <label htmlFor="garden-nickname" className="block text-xs font-medium text-[#44403C]">
              ชื่อเรียกต้นไม้ของคุณ
            </label>
            <input
              id="garden-nickname"
              type="text"
              required
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
              placeholder="เช่น น้องไทคอนริมหน้าต่าง"
              className="mt-1.5 w-full rounded-md border border-[#D6CEBE] bg-white px-3 py-2 text-sm text-[#1C1917] focus:border-[#14532D] focus:outline-none"
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label htmlFor="garden-placement" className="block text-xs font-medium text-[#44403C]">
                ตำแหน่งวาง
              </label>
              <select
                id="garden-placement"
                value={placement}
                onChange={(e) => setPlacement(e.target.value as PlacementType)}
                className="mt-1.5 w-full rounded-md border border-[#D6CEBE] bg-white px-2.5 py-2 text-sm text-[#1C1917] focus:border-[#14532D] focus:outline-none"
              >
                {Object.entries(PLACEMENT_LABELS).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="garden-pot" className="block text-xs font-medium text-[#44403C]">
                ขนาดกระถาง (นิ้ว)
              </label>
              <input
                id="garden-pot"
                type="number"
                min={2}
                max={48}
                value={potSizeInch}
                onChange={(e) => setPotSizeInch(Number(e.target.value))}
                className="mt-1.5 w-full rounded-md border border-[#D6CEBE] bg-white px-3 py-2 font-mono tabular-nums text-sm text-[#1C1917] focus:border-[#14532D] focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="garden-water-days" className="block text-xs font-medium text-[#44403C]">
                รอบรดน้ำ (วัน)
              </label>
              <input
                id="garden-water-days"
                type="number"
                min={1}
                max={60}
                value={wateringIntervalDays}
                onChange={(e) => setWateringIntervalDays(Number(e.target.value))}
                className="mt-1.5 w-full rounded-md border border-[#D6CEBE] bg-white px-3 py-2 font-mono tabular-nums text-sm text-[#1C1917] focus:border-[#14532D] focus:outline-none"
              />
            </div>
          </div>

          {error && <p className="text-xs text-[#9A3412]">{error}</p>}

          <div className="flex justify-end gap-3 border-t border-[#E4DDD0] pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-[#D6CEBE] bg-white px-4 py-2 text-xs font-medium text-[#1C1917] hover:bg-[#F3EFE7] cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-md bg-[#14532D] px-5 py-2 text-xs font-medium text-white hover:bg-[#114224] disabled:opacity-50 cursor-pointer"
            >
              {submitting ? 'กำลังบันทึก...' : 'บันทึกเข้าสวน'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
