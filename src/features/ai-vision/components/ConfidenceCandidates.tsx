import type { IdentifyCandidate } from '../../../types/botanica';

interface ConfidenceCandidatesProps {
  candidates: IdentifyCandidate[];
  onInspectScientificName?: (scientificName: string) => void;
}

export function ConfidenceCandidates({
  candidates,
  onInspectScientificName,
}: ConfidenceCandidatesProps) {
  if (candidates.length === 0) return null;

  return (
    <div className="space-y-3">
      <div className="flex items-baseline justify-between">
        <h3 className="text-sm font-semibold text-[#1C1917]">
          ผลการจำแนกชนิดพืชและเปอร์เซ็นต์ความมั่นใจ
        </h3>
        <span className="text-xs text-[#6B655B]">เรียงตามความน่าจะเป็น</span>
      </div>

      <div className="divide-y divide-[#E4DDD0] rounded-md border border-[#E4DDD0] bg-[#FBF9F5]">
        {candidates.map((cand, index) => {
          const pct = Math.max(0, Math.min(100, Math.round(cand.confidence * 100)));
          const isTop = index === 0;

          return (
            <div key={`${cand.scientificName}-${index}`} className="p-4 space-y-2.5">
              <div className="flex items-start justify-between gap-4">
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <span className="font-mono text-xs text-[#6B655B]">
                      0{index + 1}.
                    </span>
                    <span className="text-sm font-semibold text-[#1C1917]">
                      {cand.commonNameTh}
                    </span>
                    {cand.commonNameEn && (
                      <span className="text-xs text-[#6B655B]">
                        ({cand.commonNameEn})
                      </span>
                    )}
                  </div>
                  <p className="font-serif text-xs italic text-[#57534E]">
                    {cand.scientificName}
                    {cand.familyName ? ` · วงศ์ ${cand.familyName}` : ''}
                  </p>
                </div>

                <span
                  className={`font-mono tabular-nums text-sm font-semibold shrink-0 ${
                    isTop ? 'text-[#14532D]' : 'text-[#57534E]'
                  }`}
                >
                  {pct}%
                </span>
              </div>

              {/* Clean Confidence Progress Bar */}
              <div
                className="h-1.5 w-full overflow-hidden rounded-full bg-[#E8E2D6]"
                role="progressbar"
                aria-valuenow={pct}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label={`ความมั่นใจ ${cand.commonNameTh} ${pct}%`}
              >
                <div
                  className={`h-full transition-all duration-300 ${
                    isTop ? 'bg-[#14532D]' : 'bg-[#8C8476]'
                  }`}
                  style={{ width: `${pct}%` }}
                />
              </div>

              <div className="space-y-1 text-xs">
                <p className="text-[#44403C]">
                  <span className="font-medium text-[#1C1917]">ลักษณะเด่น: </span>
                  {cand.keyTraitsTh}
                </p>
                <p className="text-[#57534E]">
                  <span className="font-medium text-[#1C1917]">สรุปการดูแล: </span>
                  {cand.careSummaryTh}
                </p>
              </div>

              {onInspectScientificName && (
                <div className="pt-0.5">
                  <button
                    type="button"
                    onClick={() => onInspectScientificName(cand.scientificName)}
                    className="text-xs font-medium text-[#14532D] underline decoration-[#14532D]/40 underline-offset-4 hover:decoration-[#14532D] cursor-pointer"
                  >
                    ดูข้อมูลอนุกรมวิธานเพิ่มเติม (GBIF / iNaturalist)
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
