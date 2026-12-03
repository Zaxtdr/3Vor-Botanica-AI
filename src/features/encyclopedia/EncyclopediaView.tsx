import { useEffect, useState } from 'react';
import { Camera, Search } from 'lucide-react';
import { CATEGORY_LABELS, LIGHT_LABELS } from '../../lib/labels';
import type {
  EncyclopediaSearchItem,
  LightLevel,
  PlantCategory,
} from '../../types/botanica';
import { PlantCard } from './components/PlantCard';
import { searchPlantsEncyclopedia } from './services/encyclopediaApi';

interface EncyclopediaViewProps {
  onOpenScanner: () => void;
  onSelectSearchItem: (item: EncyclopediaSearchItem) => void;
}

const CATEGORIES: Array<PlantCategory | 'all'> = [
  'all',
  'variegated',
  'foliage',
  'air_purifying',
  'auspicious',
  'succulent',
  'flowering',
];

const QUICK_SEARCH_TERMS = [
  'ชบา',
  'มะลิ',
  'บัวหลวง',
  'ลีลาวดี',
  'ยางอินเดีย',
  'มอนสเตอร่า',
];

interface DiscoveryPreset {
  id: string;
  title: string;
  subtitle: string;
  apply: () => void;
  isActive: (state: {
    category: PlantCategory | 'all';
    light: LightLevel | 'all';
    petSafeOnly: boolean;
  }) => boolean;
}

export function EncyclopediaView({
  onOpenScanner,
  onSelectSearchItem,
}: EncyclopediaViewProps) {
  const [items, setItems] = useState<EncyclopediaSearchItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<PlantCategory | 'all'>('all');
  const [light, setLight] = useState<LightLevel | 'all'>('all');
  const [petSafeOnly, setPetSafeOnly] = useState(false);

  const discoveryPresets: DiscoveryPreset[] = [
    {
      id: 'low-light',
      title: 'มุมห้องแสงน้อย',
      subtitle: 'อยู่คอนโดหรือมุมทำงานได้สบาย',
      apply: () => {
        setQuery('');
        setCategory('all');
        setPetSafeOnly(false);
        setLight((prev) => (prev === 'low' ? 'all' : 'low'));
      },
      isActive: (s) => s.light === 'low' && s.category === 'all' && !s.petSafeOnly,
    },
    {
      id: 'variegated',
      title: 'ไม้ใบด่างน่าสะสม',
      subtitle: 'ลวดลายเอกลักษณ์ที่สายสะสมหลงรัก',
      apply: () => {
        setQuery('');
        setLight('all');
        setPetSafeOnly(false);
        setCategory((prev) => (prev === 'variegated' ? 'all' : 'variegated'));
      },
      isActive: (s) => s.category === 'variegated',
    },
    {
      id: 'pet-safe',
      title: 'ปลอดภัยกับสัตว์เลี้ยง',
      subtitle: 'อุ่นใจเมื่อปลูกในบ้านที่มีน้องหมาแมว',
      apply: () => {
        setQuery('');
        setCategory('all');
        setLight('all');
        setPetSafeOnly((prev) => !prev);
      },
      isActive: (s) => s.petSafeOnly && s.category === 'all' && s.light === 'all',
    },
    {
      id: 'auspicious',
      title: 'ไม้มงคลคู่บ้าน',
      subtitle: 'เสริมบรรยากาศร่มรื่นและสิริมงคล',
      apply: () => {
        setQuery('');
        setLight('all');
        setPetSafeOnly(false);
        setCategory((prev) => (prev === 'auspicious' ? 'all' : 'auspicious'));
      },
      isActive: (s) => s.category === 'auspicious',
    },
  ];

  useEffect(() => {
    let active = true;
    const timer = setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await searchPlantsEncyclopedia({
          q: query,
          category,
          light,
          petSafe: petSafeOnly,
          source: 'all',
        });
        if (active) {
          setItems(res.items);
        }
      } catch (err: unknown) {
        if (active) {
          setError(err instanceof Error ? err.message : 'ไม่สามารถโหลดสารานุกรมได้');
        }
      } finally {
        if (active) setLoading(false);
      }
    }, 280);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query, category, light, petSafeOnly]);

  return (
    <div className="space-y-12">
      {/* Inspirational Botanical Catalog Hero */}
      <section className="space-y-8 border-b border-[#E4DDD0] pb-10">
        <div className="grid items-stretch gap-8 lg:grid-cols-12">
          <div className="flex flex-col justify-between space-y-6 lg:col-span-6 lg:py-3">
            <div className="space-y-4">
              <p className="text-xs font-medium tracking-wide text-[#14532D]">
                สารานุกรมไม้ประดับและแรงบันดาลใจในการแต่งบ้านสีเขียว
              </p>
              <h1 className="font-serif text-3xl font-semibold leading-tight tracking-tight text-[#1C1917] sm:text-4xl lg:text-[2.75rem]">
                เลือกต้นไม้ที่ใช่ให้ทุกมุมบ้านของคุณมีชีวิตชีวา
              </h1>
              <p className="max-w-xl text-base leading-relaxed text-[#44403C]">
                ชมภาพพรรณไม้สวยคัดสรร พร้อมวิธีดูแลที่เข้าใจง่ายทั้งแสง รดน้ำ ปุ๋ย และเครื่องปลูก
                หรือถ่ายภาพต้นไม้ที่คุณพบเพื่อให้ AI บอกชื่อและวิธีเลี้ยงได้ทันที
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-4 pt-2">
              <button
                type="button"
                onClick={onOpenScanner}
                className="inline-flex items-center gap-2 rounded-lg bg-[#14532D] px-5 py-3 text-sm font-medium text-white hover:bg-[#114224] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Camera className="h-4 w-4" />
                ถ่ายภาพสแกนต้นไม้ด้วย AI
              </button>
              <a
                href="#encyclopedia-catalog"
                className="px-2 py-2 text-sm font-medium text-[#1C1917] underline decoration-[#D6CEBE] underline-offset-4 hover:decoration-[#14532D] whitespace-nowrap shrink-0"
              >
                ชมคอลเลกชันพรรณไม้
              </a>
            </div>
          </div>

          <div className="lg:col-span-6">
            <div className="h-72 w-full overflow-hidden rounded-xl border border-[#E6DFD3] bg-[#EFE9DD] sm:h-88 lg:h-full lg:min-h-[380px]">
              <img
                src="/src/assets/images/hero_thai_botanical_1796268361873.jpg"
                alt="มุมจัดสวนไม้ประดับในบ้านพร้อมมอนสเตอร่าและหน้าวัวใบกำมะหยี่"
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover"
              />
            </div>
          </div>
        </div>

        {/* Full-Width 4-Column Curated Lifestyle Discovery Strip */}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {discoveryPresets.map((preset) => {
            const active = preset.isActive({ category, light, petSafeOnly });
            return (
              <button
                key={preset.id}
                type="button"
                onClick={preset.apply}
                className={`rounded-xl border p-4 text-left transition-all cursor-pointer ${
                  active
                    ? 'border-[#14532D] bg-[#14532D]/5'
                    : 'border-[#E6DFD3] bg-white hover:border-[#C5BBA8]'
                }`}
              >
                <p className="text-sm font-semibold text-[#1C1917]">{preset.title}</p>
                <p className="mt-1 text-xs leading-relaxed text-[#6B655B]">
                  {preset.subtitle}
                </p>
              </button>
            );
          })}
        </div>
      </section>

      {/* Catalog Search & Filter Toolbar */}
      <section id="encyclopedia-catalog" className="space-y-6">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="font-serif text-2xl font-semibold text-[#1C1917]">
              คอลเลกชันไม้ประดับแนะนำ
            </h2>
            <p className="mt-1 text-xs text-[#6B655B]">
              คัดสรร{' '}
              <span className="font-mono tabular-nums font-medium text-[#1C1917]">
                {items.length}
              </span>{' '}
              พรรณไม้พร้อมภาพถ่ายคุณภาพและคู่มือเลี้ยงดูภาษาไทย
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[260px]">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#78716C]" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="ค้นหาชื่อต้นไม้ที่อยากปลูก เช่น ชบา, มะลิ, ยางอินเดีย, กวักมรกต..."
              aria-label="ค้นหาชื่อต้นไม้"
              className="w-full rounded-lg border border-[#D6CEBE] bg-white py-2.5 pl-10 pr-3 text-sm text-[#1C1917] placeholder:text-[#78716C] focus:border-[#14532D] focus:outline-none"
            />
          </div>

          <select
            value={light}
            onChange={(e) => setLight(e.target.value as LightLevel | 'all')}
            aria-label="กรองตามระดับแสง"
            className="rounded-lg border border-[#D6CEBE] bg-white px-3.5 py-2.5 text-sm text-[#1C1917] focus:border-[#14532D] focus:outline-none"
          >
            <option value="all">{LIGHT_LABELS.all}</option>
            <option value="low">{LIGHT_LABELS.low}</option>
            <option value="indirect">{LIGHT_LABELS.indirect}</option>
            <option value="bright_indirect">{LIGHT_LABELS.bright_indirect}</option>
            <option value="full_sun">{LIGHT_LABELS.full_sun}</option>
          </select>

          <label className="inline-flex items-center gap-2 rounded-lg border border-[#D6CEBE] bg-white px-3.5 py-2.5 text-sm text-[#1C1917] cursor-pointer select-none whitespace-nowrap">
            <input
              type="checkbox"
              checked={petSafeOnly}
              onChange={(e) => setPetSafeOnly(e.target.checked)}
              className="h-4 w-4 accent-[#14532D]"
            />
            ปลอดภัยต่อสัตว์เลี้ยง
          </label>
        </div>

        {/* Friendly Quick Search Terms */}
        <div className="flex flex-wrap items-center gap-3 text-xs text-[#6B655B]">
          <span>ยอดนิยมช่วงนี้:</span>
          {QUICK_SEARCH_TERMS.map((term) => (
            <button
              key={term}
              type="button"
              onClick={() => {
                setCategory('all');
                setLight('all');
                setPetSafeOnly(false);
                setQuery(term);
              }}
              className="underline decoration-[#D6CEBE] underline-offset-4 hover:text-[#14532D] hover:decoration-[#14532D] cursor-pointer"
            >
              {term}
            </button>
          ))}
          {(query || category !== 'all' || light !== 'all' || petSafeOnly) && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setCategory('all');
                setLight('all');
                setPetSafeOnly(false);
              }}
              className="ml-1 text-[#9A3412] underline underline-offset-4 cursor-pointer"
            >
              ล้างตัวกรองทั้งหมด
            </button>
          )}
        </div>

        {/* Category Segmented Filter */}
        <div
          role="tablist"
          aria-label="หมวดหมู่พรรณไม้"
          className="flex items-center gap-1.5 overflow-x-auto rounded-xl border border-[#E4DDD0] bg-[#F3EFE7] p-1"
        >
          {CATEGORIES.map((cat) => {
            const active = category === cat;
            return (
              <button
                key={cat}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setCategory(cat)}
                className={`rounded-lg px-4 py-2 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  active
                    ? 'bg-white text-[#14532D] shadow-xs'
                    : 'text-[#57534E] hover:text-[#1C1917]'
                }`}
              >
                {CATEGORY_LABELS[cat]}
              </button>
            );
          })}
        </div>

        {/* Showcase Catalog Grid */}
        {error ? (
          <div className="rounded-xl border border-[#9A3412]/30 bg-white p-6 text-sm text-[#9A3412]">
            {error}
          </div>
        ) : loading ? (
          <div className="grid gap-7 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div
                key={idx}
                className="overflow-hidden rounded-xl border border-[#E6DFD3] bg-white"
              >
                <div className="aspect-[4/5] w-full animate-pulse bg-[#EFE9DD]" />
                <div className="space-y-2.5 p-5">
                  <div className="h-3 w-1/2 animate-pulse rounded bg-[#EFE9DD]" />
                  <div className="h-5 w-3/4 animate-pulse rounded bg-[#EFE9DD]" />
                  <div className="h-4 w-full animate-pulse rounded bg-[#EFE9DD]" />
                </div>
              </div>
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="rounded-xl border border-[#E6DFD3] bg-white p-12 text-center space-y-3">
            <p className="text-base font-medium text-[#1C1917]">
              ไม่พบไม้ประดับที่ตรงกับเงื่อนไขการค้นหา
            </p>
            <p className="text-sm text-[#6B655B]">
              ลองเปลี่ยนคำค้นหา หรือใช้กล้อง AI สแกนใบไม้เพื่อสร้างคู่มือดูแลเฉพาะต้นนี้ทันที
            </p>
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setCategory('all');
                setLight('all');
                setPetSafeOnly(false);
              }}
              className="rounded-lg border border-[#D6CEBE] bg-[#FBF9F5] px-4 py-2 text-xs font-medium text-[#1C1917] hover:bg-[#F3EFE7] cursor-pointer"
            >
              แสดงต้นไม้ทั้งหมด
            </button>
          </div>
        ) : (
          <div className="grid gap-7 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((item) => (
              <PlantCard key={item.id} item={item} onSelect={onSelectSearchItem} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
