import { useEffect, useState } from 'react';
import { ExternalLink, MessageSquare, Plus, X } from 'lucide-react';
import { PlantVisual } from '../../components/PlantVisual';
import {
  CATEGORY_LABELS,
  DIFFICULTY_LABELS,
  LIGHT_LABELS,
  WATER_LABELS,
} from '../../lib/labels';
import type {
  EncyclopediaSource,
  EncyclopediaTaxonDetail,
  PlantRecord,
} from '../../types/botanica';

interface PlantDetailDrawerProps {
  detail: EncyclopediaTaxonDetail | null;
  loading: boolean;
  onClose: () => void;
  onAddToGarden: (plant: PlantRecord | null, customName?: string) => void;
  onAskAiAboutTaxon: (commonNameTh: string, scientificName: string) => void;
}

const SOURCE_NAMES: Record<EncyclopediaSource, string> = {
  local: 'คลังไม้ไทย 3Vor',
  inaturalist: 'iNaturalist',
  gbif: 'GBIF',
};

export function PlantDetailDrawer({
  detail,
  loading,
  onClose,
  onAddToGarden,
  onAskAiAboutTaxon,
}: PlantDetailDrawerProps) {
  const [activePhotoIndex, setActivePhotoIndex] = useState(0);
  const [activeTab, setActiveTab] = useState<'care' | 'taxonomy'>('care');

  useEffect(() => {
    setActivePhotoIndex(0);
    setActiveTab('care');
  }, [detail?.id]);

  if (!detail && !loading) return null;

  const activePhoto = detail?.gallery[activePhotoIndex] ?? null;
  const local = detail?.localPlant ?? null;
  const gbif = detail?.gbif ?? null;
  const inat = detail?.inaturalist ?? null;

  const allIssues = local?.issues ?? [];
  const pestIssues = allIssues.filter((i) => i.category === 'pest');
  const diseaseIssues = allIssues.filter((i) => i.category !== 'pest');

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#1C1917]/45 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="plant-detail-title"
    >
      <div className="relative max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-lg border border-[#D6CEBE] bg-[#FBF9F5] shadow-xl">
        {/* Sticky Header */}
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-[#E4DDD0] bg-[#FBF9F5]/95 px-6 py-4 backdrop-blur-sm">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-[#1C1917]">
              {loading ? 'กำลังจัดเตรียมคู่มือการดูแลภาษาไทย...' : detail?.commonNameTh}
            </p>
            {!loading && detail && (
              <p className="truncate font-serif text-xs italic text-[#6B655B]">
                {detail.canonicalName}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="ปิดหน้าต่าง"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-[#E4DDD0] bg-white text-[#44403C] hover:bg-[#F3EFE7] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {loading || !detail ? (
          <div className="grid gap-6 p-6 md:grid-cols-12">
            <div className="md:col-span-5 space-y-3">
              <div className="aspect-[4/3] w-full animate-pulse rounded-md bg-[#EFE9DD]" />
              <div className="h-10 w-full animate-pulse rounded-md bg-[#EFE9DD]" />
            </div>
            <div className="md:col-span-7 space-y-4">
              <div className="h-6 w-2/3 animate-pulse rounded bg-[#EFE9DD]" />
              <div className="h-20 w-full animate-pulse rounded bg-[#EFE9DD]" />
              <div className="grid grid-cols-2 gap-3">
                <div className="h-20 animate-pulse rounded bg-[#EFE9DD]" />
                <div className="h-20 animate-pulse rounded bg-[#EFE9DD]" />
                <div className="h-20 animate-pulse rounded bg-[#EFE9DD]" />
                <div className="h-20 animate-pulse rounded bg-[#EFE9DD]" />
              </div>
            </div>
          </div>
        ) : (
          <div className="grid gap-8 p-6 md:grid-cols-12">
            {/* Left Column: Large Showcase Portrait Gallery & Primary Actions */}
            <div className="md:col-span-5 space-y-4">
              <PlantVisual
                imageUrl={activePhoto?.url ?? null}
                fallbackUrls={detail.gallery.slice(1).map((g) => g.url)}
                commonNameTh={detail.commonNameTh}
                scientificName={detail.scientificName}
                category={local?.category ?? 'foliage'}
                className="aspect-[4/5] w-full rounded-xl border border-[#E6DFD3]"
              />

              {detail.gallery.length > 1 && (
                <div className="grid grid-cols-4 gap-2">
                  {detail.gallery.map((photo, idx) => (
                    <button
                      key={photo.url + idx}
                      type="button"
                      onClick={() => setActivePhotoIndex(idx)}
                      className={`aspect-square overflow-hidden rounded-lg border cursor-pointer transition-opacity ${
                        idx === activePhotoIndex
                          ? 'border-[#14532D] ring-1 ring-[#14532D]'
                          : 'border-[#E6DFD3] opacity-75 hover:opacity-100'
                      }`}
                    >
                      <img
                        src={photo.url}
                        alt={`${detail.commonNameTh} ภาพที่ ${idx + 1}`}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                    </button>
                  ))}
                </div>
              )}

              <div className="space-y-2.5 pt-1">
                <button
                  type="button"
                  onClick={() =>
                    onAddToGarden(
                      local,
                      local ? undefined : `${detail.commonNameTh} (${detail.canonicalName})`
                    )
                  }
                  className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#14532D] px-4 py-3 text-sm font-medium text-white hover:bg-[#114224] transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                  เพิ่มเข้าสวนของฉัน
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onAskAiAboutTaxon(detail.commonNameTh, detail.canonicalName)
                  }
                  className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-[#D6CEBE] bg-white px-4 py-2.5 text-sm font-medium text-[#1C1917] hover:bg-[#F3EFE7] transition-colors whitespace-nowrap cursor-pointer"
                >
                  <MessageSquare className="h-4 w-4" />
                  ถามผู้ช่วย AI เรื่องต้นนี้
                </button>
              </div>
            </div>

            {/* Right Column: Attractiveness & Care-First Tabs */}
            <div className="md:col-span-7 space-y-5">
              {/* Lifestyle Plant Header */}
              <div>
                {local && (
                  <p className="text-xs font-medium text-[#14532D]">
                    {CATEGORY_LABELS[local.category]} · {DIFFICULTY_LABELS[local.difficultyLevel]} ·{' '}
                    {local.petSafe ? 'ปลอดภัยต่อสัตว์เลี้ยง' : 'ควรวางให้พ้นสัตว์เลี้ยง'}
                  </p>
                )}
                <h2
                  id="plant-detail-title"
                  className="mt-1.5 font-serif text-2xl font-semibold text-[#1C1917] sm:text-[1.75rem]"
                >
                  {detail.commonNameTh}
                </h2>
                {detail.commonNameEn && (
                  <p className="mt-0.5 text-sm text-[#57534E]">{detail.commonNameEn}</p>
                )}
                {detail.thaiNames.length > 1 && (
                  <p className="mt-1 text-xs text-[#6B655B]">
                    ชื่อเรียกในไทย: {detail.thaiNames.slice(1).join(' · ')}
                  </p>
                )}
              </div>

              <p className="text-[15px] leading-relaxed text-[#292524]">{detail.summaryTh}</p>

              {/* PictureThis / Planta Style Tab Switcher */}
              <div
                role="tablist"
                aria-label="รายละเอียดพรรณไม้"
                className="flex items-center gap-1 rounded-lg border border-[#E4DDD0] bg-[#F3EFE7] p-1"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'care'}
                  onClick={() => setActiveTab('care')}
                  className={`flex-1 rounded-md py-2 text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                    activeTab === 'care'
                      ? 'bg-white text-[#14532D] shadow-xs'
                      : 'text-[#57534E] hover:text-[#1C1917]'
                  }`}
                >
                  คู่มือการเลี้ยงดู (แสง · น้ำ · ปุ๋ย · โรค)
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'taxonomy'}
                  onClick={() => setActiveTab('taxonomy')}
                  className={`flex-1 rounded-md py-2 text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                    activeTab === 'taxonomy'
                      ? 'bg-white text-[#14532D] shadow-xs'
                      : 'text-[#57534E] hover:text-[#1C1917]'
                  }`}
                >
                  อนุกรมวิธานและแหล่งอ้างอิง
                </button>
              </div>

              {/* TAB 1: Practical Care Guide */}
              {activeTab === 'care' &&
                (local ? (
                  <div className="space-y-6">
                    {/* 4 Essential Care Blocks: Light, Water, Fertilizer, Soil */}
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="rounded-md border border-[#E4DDD0] bg-white p-3.5 space-y-1">
                        <p className="text-xs font-medium text-[#6B655B]">แสงแดด</p>
                        <p className="text-sm font-semibold text-[#1C1917]">
                          {LIGHT_LABELS[local.lightLevel]}
                        </p>
                        <p className="text-xs text-[#57534E]">
                          อุณหภูมิเหมาะสม{' '}
                          <span className="font-mono tabular-nums">
                            {local.careProfile.tempRangeC}
                          </span>
                        </p>
                      </div>

                      <div className="rounded-md border border-[#E4DDD0] bg-white p-3.5 space-y-1">
                        <p className="text-xs font-medium text-[#6B655B]">การรดน้ำ</p>
                        <p className="text-sm font-semibold text-[#1C1917]">
                          ทุก{' '}
                          <span className="font-mono tabular-nums">
                            {local.careProfile.wateringDaysMin}–{local.careProfile.wateringDaysMax}
                          </span>{' '}
                          วัน
                        </p>
                        <p className="text-xs text-[#57534E]">
                          {WATER_LABELS[local.waterNeed]} · ความชื้น{' '}
                          <span className="font-mono tabular-nums">
                            {local.careProfile.humidityPct}
                          </span>
                        </p>
                      </div>

                      <div className="rounded-md border border-[#E4DDD0] bg-white p-3.5 space-y-1">
                        <p className="text-xs font-medium text-[#6B655B]">ปุ๋ยบำรุง</p>
                        <p className="text-sm font-medium text-[#1C1917]">
                          {local.careProfile.fertilizerType}
                        </p>
                        <p className="text-xs text-[#57534E]">
                          ให้ทุก{' '}
                          <span className="font-mono tabular-nums">
                            {local.careProfile.fertilizerDays}
                          </span>{' '}
                          วัน
                        </p>
                      </div>

                      <div className="rounded-md border border-[#E4DDD0] bg-white p-3.5 space-y-1">
                        <p className="text-xs font-medium text-[#6B655B]">วัสดุปลูกที่เหมาะสม</p>
                        <p className="text-sm font-medium leading-snug text-[#1C1917]">
                          {local.careProfile.soilMix}
                        </p>
                      </div>
                    </div>

                    {/* Propagation & Thai Climate Tip */}
                    <div className="rounded-md border border-[#E4DDD0] bg-[#F3EFE7] p-4 space-y-2.5">
                      <div>
                        <p className="text-xs font-semibold text-[#14532D]">
                          การดูแลตามฤดูกาลในประเทศไทย
                        </p>
                        <p className="mt-1 text-sm leading-relaxed text-[#292524]">
                          {local.careProfile.seasonalNoteTh}
                        </p>
                      </div>
                      <div className="border-t border-[#E4DDD0] pt-2.5 text-xs text-[#292524]">
                        <span className="font-semibold text-[#1C1917]">วิธีขยายพันธุ์: </span>
                        {local.careProfile.propagation.join(' · ')}
                      </div>
                      {local.toxicityNote && (
                        <p className="border-t border-[#E4DDD0] pt-2 text-xs text-[#9A3412]">
                          ข้อควรระวัง: {local.toxicityNote}
                        </p>
                      )}
                    </div>

                    {/* Diseases Section */}
                    <div className="space-y-3">
                      <h3 className="text-sm font-semibold text-[#1C1917]">
                        โรคที่พบบ่อยและการแก้ไข
                      </h3>
                      {diseaseIssues.length === 0 ? (
                        <p className="rounded-md border border-[#E4DDD0] bg-white p-4 text-xs text-[#6B655B]">
                          มักทนต่อโรคได้ดี หากระบายน้ำในกระถางดีและไม่รดน้ำขังแฉะ
                        </p>
                      ) : (
                        <div className="divide-y divide-[#E4DDD0] rounded-md border border-[#E4DDD0] bg-white">
                          {diseaseIssues.map((issue) => (
                            <div key={issue.id} className="p-4 space-y-1.5">
                              <p className="text-sm font-medium text-[#1C1917]">
                                {issue.issueNameTh}
                              </p>
                              <p className="text-xs text-[#57534E]">
                                อาการ: {issue.symptoms.join(' · ')}
                              </p>
                              <ul className="list-disc pl-4 space-y-1 text-xs text-[#292524]">
                                {issue.treatmentSteps.map((step, idx) => (
                                  <li key={idx}>{step}</li>
                                ))}
                              </ul>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Pests Section */}
                    <div className="space-y-3">
                      <h3 className="text-sm font-semibold text-[#1C1917]">
                        แมลงศัตรูพืชที่ควรระวัง
                      </h3>
                      {pestIssues.length === 0 ? (
                        <p className="rounded-md border border-[#E4DDD0] bg-white p-4 text-xs text-[#6B655B]">
                          หมั่นเช็ดทำความสะอาดใต้ใบเป็นประจำเพื่อป้องกันเพลี้ยแป้งและไรแดง
                        </p>
                      ) : (
                        <div className="divide-y divide-[#E4DDD0] rounded-md border border-[#E4DDD0] bg-white">
                          {pestIssues.map((pest) => (
                            <div key={pest.id} className="p-4 space-y-1.5">
                              <p className="text-sm font-medium text-[#1C1917]">
                                {pest.issueNameTh}
                              </p>
                              <p className="text-xs text-[#57534E]">
                                สังเกตอาการ: {pest.symptoms.join(' · ')}
                              </p>
                              <ul className="list-disc pl-4 space-y-1 text-xs text-[#292524]">
                                {pest.treatmentSteps.map((step, idx) => (
                                  <li key={idx}>{step}</li>
                                ))}
                              </ul>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="rounded-md border border-[#E4DDD0] bg-white p-5 space-y-3">
                    <p className="text-sm font-medium text-[#1C1917]">
                      กำลังเตรียมข้อมูลคู่มือการดูแลเชิงลึกสำหรับสายพันธุ์นี้
                    </p>
                    <p className="text-xs leading-relaxed text-[#57534E]">
                      คุณสามารถกดถามผู้ช่วย AI เพื่อรับคำแนะนำเรื่องแสง การรดน้ำ ปุ๋ย วัสดุปลูก และวิธีรับมือโรคและแมลงสำหรับต้น {detail.commonNameTh} ได้ทันที
                    </p>
                  </div>
                ))}

              {/* TAB 2: Deep Taxonomy & External Biodiversity References (Hidden from main view) */}
              {activeTab === 'taxonomy' && (
                <div className="space-y-5">
                  <div className="rounded-lg border border-[#E4DDD0] bg-white p-4">
                    <p className="text-xs text-[#6B655B]">ชื่อวิทยาศาสตร์</p>
                    <p className="mt-0.5 font-serif text-base italic font-medium text-[#1C1917]">
                      {detail.scientificName}
                    </p>
                    <p className="mt-1 text-xs text-[#57534E]">
                      วงศ์พฤกษศาสตร์: {detail.familyName}
                    </p>
                  </div>

                  {gbif && (
                    <div className="space-y-2">
                      <h3 className="text-xs font-semibold text-[#57534E]">
                        การจำแนกทางอนุกรมวิธาน
                      </h3>
                      <dl className="grid grid-cols-2 gap-x-4 divide-y divide-[#E4DDD0] border-y border-[#E4DDD0] text-xs sm:grid-cols-3">
                        <div className="py-2">
                          <dt className="text-[#6B655B]">Kingdom</dt>
                          <dd className="font-medium text-[#1C1917]">{gbif.kingdom || '-'}</dd>
                        </div>
                        <div className="py-2">
                          <dt className="text-[#6B655B]">Phylum</dt>
                          <dd className="font-medium text-[#1C1917]">{gbif.phylum || '-'}</dd>
                        </div>
                        <div className="py-2">
                          <dt className="text-[#6B655B]">Class</dt>
                          <dd className="font-medium text-[#1C1917]">{gbif.className || '-'}</dd>
                        </div>
                        <div className="py-2">
                          <dt className="text-[#6B655B]">Order</dt>
                          <dd className="font-medium text-[#1C1917]">{gbif.order || '-'}</dd>
                        </div>
                        <div className="py-2">
                          <dt className="text-[#6B655B]">Family</dt>
                          <dd className="font-medium text-[#1C1917]">{gbif.family || '-'}</dd>
                        </div>
                        <div className="py-2">
                          <dt className="text-[#6B655B]">Genus</dt>
                          <dd className="font-serif italic font-medium text-[#1C1917]">
                            {gbif.genus || '-'}
                          </dd>
                        </div>
                      </dl>
                    </div>
                  )}

                  <div className="space-y-2">
                    <h3 className="text-xs font-semibold text-[#57534E]">
                      แหล่งอ้างอิงสากลและสถิติการพบ
                    </h3>
                    <div className="flex flex-col gap-2 text-xs">
                      {gbif && (
                        <a
                          href={gbif.gbifUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center justify-between rounded border border-[#E4DDD0] bg-white px-3.5 py-2.5 text-[#1C1917] hover:bg-[#F3EFE7]"
                        >
                          <span>
                            GBIF Species #{gbif.usageKey}
                            {gbif.thailandOccurrencesCount > 0
                              ? ` · พบในไทย ${gbif.thailandOccurrencesCount.toLocaleString('th-TH')} บันทึก`
                              : ''}
                          </span>
                          <ExternalLink className="h-3.5 w-3.5 text-[#6B655B]" />
                        </a>
                      )}
                      {inat && (
                        <a
                          href={inat.inatUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center justify-between rounded border border-[#E4DDD0] bg-white px-3.5 py-2.5 text-[#1C1917] hover:bg-[#F3EFE7]"
                        >
                          <span>
                            iNaturalist #{inat.id} ·{' '}
                            {inat.observationsCount.toLocaleString('th-TH')} บันทึกทั่วโลก
                          </span>
                          <ExternalLink className="h-3.5 w-3.5 text-[#6B655B]" />
                        </a>
                      )}
                      {inat?.wikipediaUrl && (
                        <a
                          href={inat.wikipediaUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center justify-between rounded border border-[#E4DDD0] bg-white px-3.5 py-2.5 text-[#1C1917] hover:bg-[#F3EFE7]"
                        >
                          <span>บทความอ้างอิง Wikipedia</span>
                          <ExternalLink className="h-3.5 w-3.5 text-[#6B655B]" />
                        </a>
                      )}
                      {activePhoto?.attribution && (
                        <p className="pt-1 text-[11px] text-[#6B655B]">
                          เครดิตภาพ ({SOURCE_NAMES[activePhoto.source]}): {activePhoto.attribution}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
