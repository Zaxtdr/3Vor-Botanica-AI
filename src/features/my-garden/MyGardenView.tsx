import { useCallback, useEffect, useState } from 'react';
import { Droplets, MessageSquare, Plus, Sprout, Trash2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { apiRequest } from '../../lib/api';
import {
  ACTION_LABELS,
  PLACEMENT_LABELS,
  formatThaiDate,
  getDaysRemaining,
} from '../../lib/labels';
import type { CareActionType, GardenItem } from '../../types/botanica';

interface MyGardenViewProps {
  refreshSignal: number;
  onOpenAddModal: () => void;
  onAskAiForGardenItem: (item: GardenItem) => void;
}

export function MyGardenView({
  refreshSignal,
  onOpenAddModal,
  onAskAiForGardenItem,
}: MyGardenViewProps) {
  const { firebaseUser, loading: authLoading, signInWithGoogle } = useAuth();
  const [items, setItems] = useState<GardenItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  const loadGarden = useCallback(async () => {
    if (!firebaseUser) {
      setItems([]);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<GardenItem[]>('/api/v1/garden');
      setItems(data);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'ไม่สามารถโหลดข้อมูลสวนได้');
    } finally {
      setLoading(false);
    }
  }, [firebaseUser]);

  useEffect(() => {
    if (!authLoading) {
      void loadGarden();
    }
  }, [authLoading, loadGarden, refreshSignal]);

  const handleLogCare = async (gardenId: number, actionType: CareActionType) => {
    setBusyId(gardenId);
    try {
      await apiRequest(`/api/v1/garden/${gardenId}/logs`, {
        method: 'POST',
        body: JSON.stringify({ actionType }),
      });
      await loadGarden();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'ไม่สามารถบันทึกการดูแลได้');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (gardenId: number) => {
    setBusyId(gardenId);
    try {
      await apiRequest(`/api/v1/garden/${gardenId}`, { method: 'DELETE' });
      setItems((prev) => prev.filter((item) => item.id !== gardenId));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'ไม่สามารถลบต้นไม้ได้');
    } finally {
      setBusyId(null);
    }
  };

  if (!authLoading && !firebaseUser) {
    return (
      <div className="mx-auto max-w-xl rounded-lg border border-[#E4DDD0] bg-white p-10 text-center space-y-4">
        <h1 className="font-serif text-2xl font-semibold text-[#1C1917]">
          สวนของฉันและตารางดูแลต้นไม้
        </h1>
        <p className="text-sm leading-relaxed text-[#44403C]">
          เข้าสู่ระบบด้วยบัญชี Google เพื่อบันทึกคอลเลกชันต้นไม้ของคุณ ติดตามรอบรดน้ำ-ใส่ปุ๋ย
          และให้ผู้ช่วย AI จดจำสภาพแวดล้อมของต้นไม้แต่ละต้นได้
        </p>
        <button
          type="button"
          onClick={signInWithGoogle}
          className="rounded-md bg-[#14532D] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#114224] transition-colors cursor-pointer"
        >
          เข้าสู่ระบบด้วย Google
        </button>
      </div>
    );
  }

  const dueWateringCount = items.filter((item) => getDaysRemaining(item.nextWateringAt) <= 0).length;
  const dueFertilizingCount = items.filter(
    (item) => getDaysRemaining(item.nextFertilizingAt) <= 0
  ).length;

  return (
    <div className="space-y-8">
      {/* Header & Primary Action */}
      <div className="flex flex-col gap-4 border-b border-[#E4DDD0] pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs text-[#6B655B]">คลังต้นไม้ส่วนตัวและบันทึกการดูแล</p>
          <h1 className="mt-1 font-serif text-3xl font-semibold text-[#1C1917]">
            สวนของฉัน
          </h1>
        </div>
        <button
          type="button"
          onClick={onOpenAddModal}
          className="inline-flex items-center gap-2 rounded-md bg-[#14532D] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#114224] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="h-4 w-4" />
          เพิ่มต้นไม้เข้าสวน
        </button>
      </div>

      {/* Summary Strip */}
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-lg border border-[#E4DDD0] bg-white p-4">
          <p className="text-xs text-[#6B655B]">จำนวนต้นไม้ทั้งหมด</p>
          <p className="mt-1 font-mono tabular-nums text-2xl font-semibold text-[#1C1917]">
            {items.length}
          </p>
        </div>
        <div className="rounded-lg border border-[#E4DDD0] bg-white p-4">
          <p className="text-xs text-[#6B655B]">ถึงกำหนดรดน้ำวันนี้</p>
          <p
            className={`mt-1 font-mono tabular-nums text-2xl font-semibold ${
              dueWateringCount > 0 ? 'text-[#9A3412]' : 'text-[#14532D]'
            }`}
          >
            {dueWateringCount}
          </p>
        </div>
        <div className="rounded-lg border border-[#E4DDD0] bg-white p-4">
          <p className="text-xs text-[#6B655B]">ถึงกำหนดใส่ปุ๋ย</p>
          <p className="mt-1 font-mono tabular-nums text-2xl font-semibold text-[#1C1917]">
            {dueFertilizingCount}
          </p>
        </div>
      </div>

      {error && (
        <div className="rounded-md border border-[#9A3412]/30 bg-white p-4 text-sm text-[#9A3412]">
          {error}
        </div>
      )}

      {loading ? (
        <div className="grid gap-4 md:grid-cols-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-44 animate-pulse rounded-lg border border-[#E4DDD0] bg-white" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-lg border border-[#E4DDD0] bg-white p-10 text-center space-y-3">
          <p className="text-base font-medium text-[#1C1917]">ยังไม่มีต้นไม้ในสวนของคุณ</p>
          <p className="text-sm text-[#6B655B]">
            เริ่มต้นเพิ่มต้นไม้ต้นแรกจากสารานุกรม หรือตั้งชื่อต้นไม้ของคุณเองเพื่อเริ่มติดตามรอบการรดน้ำ
          </p>
          <button
            type="button"
            onClick={onOpenAddModal}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#14532D] px-4 py-2 text-xs font-medium text-white hover:bg-[#114224] cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            เพิ่มต้นไม้ต้นแรก
          </button>
        </div>
      ) : (
        <div className="grid gap-5 md:grid-cols-2">
          {items.map((item) => {
            const waterDiff = getDaysRemaining(item.nextWateringAt);
            const isOverdueWater = waterDiff <= 0;
            const speciesLabel =
              item.plant?.commonNameTh || item.customPlantName || 'ไม้ประดับทั่วไป';

            return (
              <article
                key={item.id}
                className="flex flex-col justify-between rounded-lg border border-[#E4DDD0] bg-white p-5 space-y-4"
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="space-y-1">
                    <p className="text-xs text-[#6B655B]">
                      {PLACEMENT_LABELS[item.placement]} · กระถาง{' '}
                      <span className="font-mono tabular-nums">{item.potSizeInch}</span> นิ้ว
                    </p>
                    <h2 className="text-lg font-semibold text-[#1C1917]">{item.nickname}</h2>
                    <p className="text-xs text-[#57534E]">
                      {speciesLabel}
                      {item.plant?.scientificName && (
                        <span className="font-serif italic"> ({item.plant.scientificName})</span>
                      )}
                    </p>
                  </div>

                  <button
                    type="button"
                    disabled={busyId === item.id}
                    onClick={() => handleDelete(item.id)}
                    aria-label={`ลบ ${item.nickname}`}
                    className="inline-flex h-8 w-8 items-center justify-center rounded border border-[#E4DDD0] text-[#78716C] hover:border-[#9A3412]/40 hover:text-[#9A3412] cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>

                {/* Schedule Metrics */}
                <div className="grid grid-cols-2 gap-3 border-y border-[#E4DDD0] py-3 text-xs">
                  <div>
                    <span className="text-[#6B655B]">รดน้ำถัดไป</span>
                    <p
                      className={`mt-0.5 font-mono tabular-nums font-medium ${
                        isOverdueWater ? 'text-[#9A3412]' : 'text-[#1C1917]'
                      }`}
                    >
                      {formatThaiDate(item.nextWateringAt)}{' '}
                      {isOverdueWater ? '(ถึงกำหนด)' : `(อีก ${waterDiff} วัน)`}
                    </p>
                  </div>
                  <div>
                    <span className="text-[#6B655B]">ใส่ปุ๋ยถัดไป</span>
                    <p className="mt-0.5 font-mono tabular-nums font-medium text-[#1C1917]">
                      {formatThaiDate(item.nextFertilizingAt)}
                    </p>
                  </div>
                </div>

                {/* Recent Logs */}
                {item.recentLogs && item.recentLogs.length > 0 && (
                  <div className="space-y-1 text-xs text-[#57534E]">
                    <p className="font-medium text-[#44403C]">บันทึกล่าสุด</p>
                    {item.recentLogs.slice(0, 2).map((log) => (
                      <div key={log.id} className="flex justify-between gap-2">
                        <span>{ACTION_LABELS[log.actionType]}</span>
                        <span className="font-mono tabular-nums text-[#78716C]">
                          {formatThaiDate(log.loggedAt)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {/* Care Actions */}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={busyId === item.id}
                    onClick={() => handleLogCare(item.id, 'water')}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#14532D] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#114224] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                  >
                    <Droplets className="h-3.5 w-3.5" />
                    รดน้ำแล้ว
                  </button>
                  <button
                    type="button"
                    disabled={busyId === item.id}
                    onClick={() => handleLogCare(item.id, 'fertilize')}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#D6CEBE] bg-white px-3 py-1.5 text-xs font-medium text-[#1C1917] hover:bg-[#F3EFE7] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                  >
                    <Sprout className="h-3.5 w-3.5" />
                    ใส่ปุ๋ยแล้ว
                  </button>
                  <button
                    type="button"
                    onClick={() => onAskAiForGardenItem(item)}
                    className="ml-auto inline-flex items-center gap-1.5 rounded-md border border-[#D6CEBE] bg-[#FBF9F5] px-3 py-1.5 text-xs font-medium text-[#14532D] hover:bg-[#F3EFE7] whitespace-nowrap cursor-pointer"
                  >
                    <MessageSquare className="h-3.5 w-3.5" />
                    ถาม AI
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
