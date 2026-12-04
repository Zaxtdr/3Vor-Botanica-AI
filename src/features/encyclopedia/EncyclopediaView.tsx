import { useEffect, useState } from 'react';
import { Camera, Search } from 'lucide-react';
import { CATEGORY_LABELS, DIFFICULTY_LABELS, LIGHT_LABELS } from '../../lib/labels';
import type {
  DifficultyLevel,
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
  'มอนสเตอร่า',
  'ไทรใบสัก',
  'ฟิโลเดนดรอน',
  'อโลคาเซีย',
  'หน้าวัว',
  'เดหลี',
  'พลูด่าง',
  'กวักมรกต',
  'เดซี่',
  'พุดศุภโชค',
];

const SIGNATURE_SPOTLIGHT_SLUGS = new Set([
  'monstera-thai-constellation',
  'ficus-lyrata',
  'philodendron-billietiae',
  'alocasia-frydek',
  'anthurium-clarinervium',
  'spathiphyllum-wallisii',
  'epipremnum-aureum-marble',
  'zamioculcas-zamiifolia',
]);

interface DiscoveryPreset {
  id: string;
  title: string;
  subtitle: string;
  apply: () => void;
  isActive: (state: {
    category: PlantCategory | 'all';
    light: LightLevel | 'all';
    difficulty: DifficultyLevel | 'all';
    petSafeOnly: boolean;
  }) => boolean;
}

export function EncyclopediaView({
  onOpenScanner,
  onSelectSearchItem,
}: EncyclopediaViewProps) {
  const [items, setItems] = useState<EncyclopediaSearchItem[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<PlantCategory | 'all'>('all');
  const [light, setLight] = useState<LightLevel | 'all'>('all');
  const [difficulty, setDifficulty] = useState<DifficultyLevel | 'all'>('all');
  const [petSafeOnly, setPetSafeOnly] = useState(false);
  const [thaiMarketOnly, setThaiMarketOnly] = useState(false);

  const discoveryPresets: DiscoveryPreset[] = [
    {
      id: 'low-light',
      title: 'มุมห้องแสงน้อย',
      subtitle: 'อยู่คอนโดหรือมุมทำงานได้สบาย',
      apply: () => {
        setQuery('');
        setCategory('all');
        setDifficulty('all');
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
        setDifficulty('all');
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
        setDifficulty('all');
        setPetSafeOnly((prev) => !prev);
      },
      isActive: (s) => s.petSafeOnly && s.category === 'all' && s.light === 'all',
    },
    {
      id: 'easy-care',
      title: 'มือใหม่เลี้ยงง่ายรอดชัวร์',
      subtitle: 'ทนทานต่ออากาศไทย ไม่ต้องดูแลซับซ้อน',
      apply: () => {
        setQuery('');
        setCategory('all');
        setLight('all');
        setPetSafeOnly(false);
        setDifficulty((prev) => (prev === 'easy' ? 'all' : 'easy'));
      },
      isActive: (s) => s.difficulty === 'easy' && s.category === 'all' && !s.petSafeOnly,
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
          difficulty,
          petSafe: petSafeOnly,
          thaiMarketOnly,
          source: 'all',
          limit: 30,
          offset: 0,
        });
        if (active) {
          setItems(res.items);
          setHasMore(Boolean(res.hasMore));
        }
      } catch (err: unknown) {
        if (active) {
          setError(
            err instanceof Error
              ? err.message
              : 'ขออภัย ระบบค้นหาขัดข้องชั่วคราว กรุณาลองใหม่อีกครั้ง'
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    }, 260);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query, category, light, difficulty, petSafeOnly, thaiMarketOnly]);

  const handleLoadMore = async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      const res = await searchPlantsEncyclopedia({
        q: query,
        category,
        light,
        difficulty,
        petSafe: petSafeOnly,
        thaiMarketOnly,
        source: 'local',
        limit: 30,
        offset: items.length,
      });
      setItems((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        const next = res.items.filter((i) => !seen.has(i.id));
        return [...prev, ...next];
      });
      setHasMore(Boolean(res.hasMore));
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : 'ไม่สามารถโหลดพรรณไม้เพิ่มเติมได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง'
      );
    } finally {
      setLoadingMore(false);
    }
  };

  const resetAllFilters = () => {
    setQuery('');
    setCategory('all');
    setLight('all');
    setDifficulty('all');
    setPetSafeOnly(false);
    setThaiMarketOnly(false);
  };

  const hasActiveFilters =
    Boolean(query.trim()) ||
    category !== 'all' ||
    light !== 'all' ||
    difficulty !== 'all' ||
    petSafeOnly ||
    thaiMarketOnly;

  const signatureItems = !hasActiveFilters
    ? items.filter((item) => item.slug && SIGNATURE_SPOTLIGHT_SLUGS.has(item.slug))
    : [];
  const showSignatureSpotlight = !hasActiveFilters && signatureItems.length >= 6;
  const catalogItems = showSignatureSpotlight
    ? items.filter((item) => !item.slug || !SIGNATURE_SPOTLIGHT_SLUGS.has(item.slug))
    : items;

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
                ครอบคลุมทั้งชื่อไทย ชื่อตลาดต้นไม้ และคู่มือดูแลสำหรับสภาพอากาศเมืองไทย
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
            const active = preset.isActive({ category, light, difficulty, petSafeOnly });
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

      {/* Catalog Search & Lifestyle Filter Toolbar */}
      <section id="encyclopedia-catalog" className="space-y-8">
        <div className="space-y-4">
          <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="font-serif text-2xl font-semibold text-[#1C1917]">
                {hasActiveFilters ? 'พรรณไม้ที่ตรงกับความสนใจของคุณ' : 'ค้นหาต้นไม้คู่ใจและคู่มือเลี้ยงดู'}
              </h2>
              <p className="mt-1 text-sm text-[#6B655B]">
                พิมพ์ชื่อไทย ชื่ออังกฤษ หรือชื่อเรียกร้านต้นไม้ เพื่อดูแสง น้ำ และวิธีดูแลฉบับเข้าใจง่าย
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
                placeholder="ค้นหาชื่อต้นไม้ เช่น มอนสเตอร่า, ไทรใบสัก, เดซี่, กวักมรกต..."
                aria-label="ค้นหาชื่อต้นไม้"
                className="w-full rounded-lg border border-[#D6CEBE] bg-white py-2.5 pl-10 pr-3 text-sm text-[#1C1917] placeholder:text-[#78716C] focus:border-[#14532D] focus:outline-none"
              />
            </div>

            <select
              value={difficulty}
              onChange={(e) => setDifficulty(e.target.value as DifficultyLevel | 'all')}
              aria-label="กรองตามความยากง่ายในการเลี้ยง"
              className="rounded-lg border border-[#D6CEBE] bg-white px-3.5 py-2.5 text-sm text-[#1C1917] focus:border-[#14532D] focus:outline-none"
            >
              <option value="all">{DIFFICULTY_LABELS.all}</option>
              <option value="easy">{DIFFICULTY_LABELS.easy}</option>
              <option value="moderate">{DIFFICULTY_LABELS.moderate}</option>
              <option value="expert">{DIFFICULTY_LABELS.expert}</option>
            </select>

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

            <button
              type="button"
              aria-pressed={petSafeOnly}
              onClick={() => setPetSafeOnly((prev) => !prev)}
              className={`rounded-lg border px-3.5 py-2.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                petSafeOnly
                  ? 'border-[#14532D] bg-[#14532D] text-white'
                  : 'border-[#D6CEBE] bg-white text-[#1C1917] hover:border-[#14532D]'
              }`}
            >
              ปลอดภัยกับสัตว์เลี้ยง
            </button>

            <button
              type="button"
              aria-pressed={thaiMarketOnly}
              onClick={() => setThaiMarketOnly((prev) => !prev)}
              className={`rounded-lg border px-3.5 py-2.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                thaiMarketOnly
                  ? 'border-[#14532D] bg-[#14532D] text-white'
                  : 'border-[#D6CEBE] bg-white text-[#1C1917] hover:border-[#14532D]'
              }`}
            >
              ไม้ตลาดต้นไม้ไทย
            </button>
          </div>

          {/* Quick Search Inspiration Terms */}
          <div className="flex flex-wrap items-center gap-3 text-xs text-[#6B655B]">
            <span>คำค้นยอดนิยม:</span>
            {QUICK_SEARCH_TERMS.map((term) => (
              <button
                key={term}
                type="button"
                onClick={() => {
                  setCategory('all');
                  setLight('all');
                  setDifficulty('all');
                  setPetSafeOnly(false);
                  setQuery(term);
                }}
                className="underline decoration-[#D6CEBE] underline-offset-4 hover:text-[#14532D] hover:decoration-[#14532D] cursor-pointer"
              >
                {term}
              </button>
            ))}
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetAllFilters}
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
        </div>

        {/* Showcase Catalog Grid */}
        {error ? (
          <div className="rounded-xl border border-[#9A3412]/30 bg-white p-6 text-sm text-[#9A3412] flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <span>{error}</span>
            <button
              type="button"
              onClick={resetAllFilters}
              className="rounded-lg border border-[#D6CEBE] bg-[#FBF9F5] px-4 py-2 text-xs font-medium text-[#1C1917] hover:bg-[#F3EFE7] cursor-pointer self-start sm:self-auto shrink-0"
            >
              กลับไปหน้าแนะนำ
            </button>
          </div>
        ) : loading ? (
          <div className="grid gap-7 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 8 }).map((_, idx) => (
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
              ไม่พบต้นไม้ที่ตรงกับคำค้นหาของคุณ
            </p>
            <p className="text-sm text-[#6B655B]">
              ลองพิมพ์ชื่อไทย ชื่อตลาดต้นไม้ หรือชื่ออังกฤษให้สั้นลง เพื่อค้นหาจากสารานุกรมพรรณไม้
            </p>
            <button
              type="button"
              onClick={resetAllFilters}
              className="rounded-lg border border-[#D6CEBE] bg-[#FBF9F5] px-4 py-2 text-xs font-medium text-[#1C1917] hover:bg-[#F3EFE7] cursor-pointer"
            >
              แสดงพรรณไม้แนะนำทั้งหมด
            </button>
          </div>
        ) : (
          <div className="space-y-12">
            {showSignatureSpotlight && (
              <div className="space-y-5">
                <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between border-b border-[#E4DDD0] pb-3">
                  <div>
                    <h3 className="font-serif text-xl font-semibold text-[#1C1917] sm:text-2xl">
                      8 พรรณไม้ประดับบ้านยอดนิยมตลอดกาล
                    </h3>
                    <p className="mt-1 text-sm text-[#6B655B]">
                      มอนสเตอร่า ไทรใบสัก ฟิโลเดนดรอน อโลคาเซีย หน้าวัว เดหลี พลูด่าง และกวักมรกต ที่คนรักต้นไม้ทั่วโลกเลือกปลูก
                    </p>
                  </div>
                </div>
                <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
                  {signatureItems.map((item) => (
                    <PlantCard key={item.id} item={item} onSelect={onSelectSearchItem} />
                  ))}
                </div>
              </div>
            )}

            {catalogItems.length > 0 && (
              <div className="space-y-5">
                {showSignatureSpotlight && (
                  <div className="border-b border-[#E4DDD0] pb-3">
                    <h3 className="font-serif text-xl font-semibold text-[#1C1917]">
                      พรรณไม้คัดสรรเพิ่มเติมสำหรับบ้านและสวนของคุณ
                    </h3>
                  </div>
                )}
                <div className="grid gap-7 sm:grid-cols-2 lg:grid-cols-3">
                  {catalogItems.map((item) => (
                    <PlantCard key={item.id} item={item} onSelect={onSelectSearchItem} />
                  ))}
                </div>
              </div>
            )}

            {hasMore && (
              <div className="flex flex-col items-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={handleLoadMore}
                  disabled={loadingMore}
                  className="inline-flex items-center justify-center rounded-lg border border-[#D6CEBE] bg-white px-6 py-3 text-sm font-medium text-[#1C1917] hover:border-[#14532D] hover:text-[#14532D] disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
                >
                  {loadingMore ? 'กำลังโหลดพรรณไม้เพิ่มเติม...' : 'ชมพรรณไม้ในสารานุกรมเพิ่มเติม'}
                </button>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
