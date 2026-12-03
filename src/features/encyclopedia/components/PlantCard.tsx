import { Droplets, Sun } from 'lucide-react';
import { PlantVisual } from '../../../components/PlantVisual';
import {
  CATEGORY_LABELS,
  DIFFICULTY_LABELS,
  LIGHT_LABELS,
  WATER_LABELS,
} from '../../../lib/labels';
import type { EncyclopediaSearchItem } from '../../../types/botanica';

interface PlantCardProps {
  item: EncyclopediaSearchItem;
  onSelect: (item: EncyclopediaSearchItem) => void;
}

export function PlantCard({ item, onSelect }: PlantCardProps) {
  const primaryTitle = item.commonNameTh;
  const distinctMarketName = (item.marketNames || []).find(
    (m) => m.trim() && m.trim() !== primaryTitle.trim()
  );
  const candidateSub =
    item.tradeName && item.tradeName.trim() !== primaryTitle.trim()
      ? item.tradeName
      : distinctMarketName
        ? distinctMarketName
        : item.commonNameEn && item.commonNameEn.trim() !== primaryTitle.trim()
          ? item.commonNameEn
          : item.canonicalName && item.canonicalName.trim() !== primaryTitle.trim()
            ? item.canonicalName
            : null;
  const isScientificSub = Boolean(candidateSub && candidateSub === item.canonicalName);

  return (
    <article className="group flex flex-col overflow-hidden rounded-xl border border-[#E6DFD3] bg-white transition-all duration-200 hover:-translate-y-0.5 hover:border-[#C5BBA8] hover:shadow-md">
      <button
        type="button"
        onClick={() => onSelect(item)}
        className="flex flex-1 flex-col text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-[#14532D]"
      >
        {/* Image-First Showcase (~72% card prominence, pure photography) */}
        <PlantVisual
          imageUrl={item.imageUrl}
          fallbackUrls={item.fallbackUrls}
          commonNameTh={item.commonNameTh}
          scientificName={item.scientificName}
          category={item.category}
          className="aspect-[4/5] w-full"
        />

        {/* Editorial Lifestyle & Care Typography */}
        <div className="flex flex-1 flex-col justify-between p-5 space-y-3.5">
          <div className="space-y-1.5">
            <p className="text-xs text-[#6B655B]">
              <span>{CATEGORY_LABELS[item.category]}</span>
              <span aria-hidden="true"> · </span>
              <span>{DIFFICULTY_LABELS[item.difficultyLevel]}</span>
              {item.petSafe && (
                <>
                  <span aria-hidden="true"> · </span>
                  <span className="font-medium text-[#14532D]">ปลอดภัยกับสัตว์เลี้ยง</span>
                </>
              )}
            </p>

            <div>
              <h3 className="text-lg font-semibold leading-snug text-[#1C1917] group-hover:text-[#14532D] transition-colors">
                {primaryTitle}
              </h3>
              {candidateSub && (
                <p
                  className={`mt-0.5 truncate text-xs text-[#78716C] ${
                    isScientificSub ? 'font-serif italic' : ''
                  }`}
                >
                  {candidateSub}
                </p>
              )}
            </div>

            <p className="line-clamp-2 text-[13.5px] leading-relaxed text-[#57534E]">
              {item.summaryTh}
            </p>
          </div>

          <div className="flex items-center justify-between gap-2 border-t border-[#EFE9DD] pt-3 text-xs text-[#57534E]">
            <span className="inline-flex items-center gap-1.5 truncate">
              <Sun className="h-3.5 w-3.5 shrink-0 text-[#9A3412]/80" aria-hidden="true" />
              <span className="truncate">{LIGHT_LABELS[item.lightLevel]}</span>
            </span>
            <span className="inline-flex items-center gap-1.5 shrink-0">
              <Droplets className="h-3.5 w-3.5 shrink-0 text-[#14532D]/80" aria-hidden="true" />
              <span>{WATER_LABELS[item.waterNeed]}</span>
            </span>
          </div>
        </div>
      </button>
    </article>
  );
}
