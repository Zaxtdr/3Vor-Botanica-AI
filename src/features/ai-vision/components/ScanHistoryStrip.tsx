import { formatThaiDate } from '../../../lib/labels';
import type { ScanHistorySummary } from '../../../types/botanica';

interface ScanHistoryStripProps {
  scans: ScanHistorySummary[];
  onSelectScientificName: (scientificName: string) => void;
}

export function ScanHistoryStrip({
  scans,
  onSelectScientificName,
}: ScanHistoryStripProps) {
  if (scans.length === 0) return null;

  return (
    <section className="space-y-3 border-t border-[#E4DDD0] pt-6">
      <h2 className="text-sm font-semibold text-[#1C1917]">ประวัติการสแกนล่าสุดของคุณ</h2>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {scans.map((scan) => (
          <button
            key={scan.id}
            type="button"
            disabled={!scan.predictedScientific}
            onClick={() =>
              scan.predictedScientific && onSelectScientificName(scan.predictedScientific)
            }
            className="rounded-md border border-[#E4DDD0] bg-white p-3.5 text-left hover:border-[#B8AE9C] disabled:opacity-60 cursor-pointer transition-colors"
          >
            <div className="flex items-center justify-between text-[11px] font-mono text-[#6B655B]">
              <span>{scan.scanMode === 'diagnose' ? 'วินิจฉัยโรค' : 'ระบุชนิด'}</span>
              {typeof scan.confidenceScore === 'number' && (
                <span className="tabular-nums text-[#14532D]">
                  {Math.round(scan.confidenceScore * 100)}%
                </span>
              )}
            </div>
            <p className="mt-1 truncate text-sm font-medium text-[#1C1917]">
              {scan.predictedCommonTh || 'ไม่ระบุชนิด'}
            </p>
            <p className="truncate font-serif text-xs italic text-[#57534E]">
              {scan.predictedScientific || '-'}
            </p>
            <p className="mt-2 font-mono tabular-nums text-[11px] text-[#78716C]">
              {formatThaiDate(scan.createdAt)}
            </p>
          </button>
        ))}
      </div>
    </section>
  );
}
