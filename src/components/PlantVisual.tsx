import { useEffect, useState, type SyntheticEvent } from 'react';
import type { PlantCategory } from '../types/botanica';

interface PlantVisualProps {
  imageUrl: string | null;
  fallbackUrls?: string[];
  commonNameTh: string;
  scientificName: string;
  accessionCode?: string;
  category: PlantCategory;
  className?: string;
}

export function PlantVisual({
  imageUrl,
  fallbackUrls = [],
  commonNameTh,
  scientificName,
  category,
  className = '',
}: PlantVisualProps) {
  const candidates = Array.from(
    new Set(
      [imageUrl, ...fallbackUrls].filter((u): u is string => Boolean(u && u.trim()))
    )
  );
  const candidatesKey = candidates.join('|');

  const [candidateIndex, setCandidateIndex] = useState(0);

  useEffect(() => {
    setCandidateIndex(0);
  }, [candidatesKey]);

  const activeUrl = candidates[candidateIndex] ?? null;

  const advanceFallback = () => {
    setCandidateIndex((prev) => prev + 1);
  };

  const handleLoad = (e: SyntheticEvent<HTMLImageElement>) => {
    const img = e.currentTarget;
    // Reject broken tiny placeholder/icon images loaded from external CDNs
    if (
      activeUrl &&
      !activeUrl.startsWith('/src/') &&
      (img.naturalWidth < 240 || img.naturalHeight < 180)
    ) {
      advanceFallback();
    }
  };

  if (activeUrl) {
    return (
      <div className={`relative overflow-hidden bg-[#EFEAE0] ${className}`}>
        <img
          src={activeUrl}
          alt={`${commonNameTh} (${scientificName})`}
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={advanceFallback}
          onLoad={handleLoad}
          className="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.04]"
        />
      </div>
    );
  }

  const plateHue =
    category === 'variegated'
      ? '#14532D'
      : category === 'flowering'
        ? '#9A3412'
        : category === 'succulent'
          ? '#3F6212'
          : '#1E3A2F';

  return (
    <div
      className={`relative flex flex-col items-center justify-center overflow-hidden bg-[#F4EFE6] p-5 ${className}`}
    >
      <svg
        viewBox="0 0 220 140"
        className="h-24 w-40"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M110 124 C110 90, 110 60, 110 24"
          stroke={plateHue}
          strokeWidth="1.6"
          strokeLinecap="round"
        />
        <path
          d="M110 86 C80 84, 58 64, 64 36 C86 40, 106 58, 110 86 Z"
          stroke={plateHue}
          strokeWidth="1.4"
          fill={plateHue}
          fillOpacity="0.1"
        />
        <path
          d="M110 74 C140 70, 162 48, 154 20 C132 26, 114 44, 110 74 Z"
          stroke={plateHue}
          strokeWidth="1.4"
          fill={plateHue}
          fillOpacity="0.14"
        />
        <path
          d="M110 106 C88 102, 72 90, 74 72 C90 74, 104 88, 110 106 Z"
          stroke={plateHue}
          strokeWidth="1.2"
          fill={plateHue}
          fillOpacity="0.08"
        />
      </svg>
      <p className="mt-1 text-center text-xs font-medium text-[#57534E] line-clamp-1">
        {commonNameTh}
      </p>
    </div>
  );
}
