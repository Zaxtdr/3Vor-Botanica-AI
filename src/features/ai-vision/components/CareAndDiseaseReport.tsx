import { useState } from 'react';
import type { ScanCareGuide, ScanCommonDisease } from '../../../types/botanica';

interface CareAndDiseaseReportProps {
  careGuide?: ScanCareGuide;
  commonDiseases?: ScanCommonDisease[];
  diagnosis?: {
    conditionNameTh: string;
    severity: 'mild' | 'moderate' | 'severe';
    likelyCausesTh: string[];
    actionStepsTh: string[];
    preventionTh: string;
  };
}

const DISEASE_CATEGORY_LABELS: Record<ScanCommonDisease['category'], string> = {
  pest: 'แมลงศัตรูพืช',
  fungal: 'โรคเชื้อรา',
  bacterial: 'โรคแบคทีเรีย',
  environment: 'สภาพแวดล้อมและน้ำ',
};

export function CareAndDiseaseReport({
  careGuide,
  commonDiseases = [],
  diagnosis,
}: CareAndDiseaseReportProps) {
  const [activeTab, setActiveTab] = useState<'care' | 'diseases' | 'diagnosis'>(
    diagnosis ? 'diagnosis' : 'care'
  );

  return (
    <div className="space-y-4">
      <div
        role="tablist"
        aria-label="รายงานการดูแลและโรคพืช"
        className="flex items-center gap-1 overflow-x-auto rounded-lg border border-[#E4DDD0] bg-[#F3EFE7] p-1"
      >
        {diagnosis && (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'diagnosis'}
            onClick={() => setActiveTab('diagnosis')}
            className={`rounded-md px-3.5 py-1.5 text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
              activeTab === 'diagnosis'
                ? 'bg-white text-[#9A3412] shadow-xs'
                : 'text-[#57534E] hover:text-[#1C1917]'
            }`}
          >
            ผลวินิจฉัยอาการ
          </button>
        )}
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'care'}
          onClick={() => setActiveTab('care')}
          className={`rounded-md px-3.5 py-1.5 text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
            activeTab === 'care'
              ? 'bg-white text-[#14532D] shadow-xs'
              : 'text-[#57534E] hover:text-[#1C1917]'
          }`}
        >
          วิธีดูแลในสภาพอากาศไทย
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'diseases'}
          onClick={() => setActiveTab('diseases')}
          className={`rounded-md px-3.5 py-1.5 text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
            activeTab === 'diseases'
              ? 'bg-white text-[#14532D] shadow-xs'
              : 'text-[#57534E] hover:text-[#1C1917]'
          }`}
        >
          โรคและศัตรูพืชที่พบบ่อย ({commonDiseases.length})
        </button>
      </div>

      {activeTab === 'diagnosis' && diagnosis && (
        <div className="space-y-3 rounded-md border border-[#9A3412]/25 bg-[#FBF9F5] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E4DDD0] pb-2.5">
            <h4 className="text-sm font-semibold text-[#1C1917]">
              {diagnosis.conditionNameTh}
            </h4>
            <span className="font-mono text-xs font-medium text-[#9A3412]">
              ความรุนแรง:{' '}
              {diagnosis.severity === 'severe'
                ? 'สูง'
                : diagnosis.severity === 'moderate'
                  ? 'ปานกลาง'
                  : 'เริ่มต้น'}
            </span>
          </div>

          <div>
            <p className="text-xs font-semibold text-[#57534E]">สาเหตุที่เป็นไปได้</p>
            <ul className="mt-1 list-disc pl-4 space-y-1 text-xs leading-relaxed text-[#292524]">
              {diagnosis.likelyCausesTh.map((cause, idx) => (
                <li key={idx}>{cause}</li>
              ))}
            </ul>
          </div>

          <div>
            <p className="text-xs font-semibold text-[#14532D]">ขั้นตอนแก้ไขทันที</p>
            <ol className="mt-1 list-decimal pl-4 space-y-1 text-xs leading-relaxed text-[#292524]">
              {diagnosis.actionStepsTh.map((step, idx) => (
                <li key={idx}>{step}</li>
              ))}
            </ol>
          </div>

          <p className="border-t border-[#E4DDD0] pt-2.5 text-xs text-[#57534E]">
            <span className="font-medium text-[#1C1917]">การป้องกันระยะยาว: </span>
            {diagnosis.preventionTh}
          </p>
        </div>
      )}

      {activeTab === 'care' && careGuide && (
        <div className="space-y-3">
          <dl className="divide-y divide-[#E4DDD0] rounded-md border border-[#E4DDD0] bg-[#FBF9F5] text-xs">
            <div className="grid grid-cols-3 gap-3 px-4 py-2.5">
              <dt className="font-medium text-[#6B655B]">แสงแดด</dt>
              <dd className="col-span-2 text-[#1C1917] leading-relaxed">{careGuide.lightTh}</dd>
            </div>
            <div className="grid grid-cols-3 gap-3 px-4 py-2.5">
              <dt className="font-medium text-[#6B655B]">การรดน้ำ</dt>
              <dd className="col-span-2 text-[#1C1917] leading-relaxed">{careGuide.wateringTh}</dd>
            </div>
            <div className="grid grid-cols-3 gap-3 px-4 py-2.5">
              <dt className="font-medium text-[#6B655B]">ความชื้นและอุณหภูมิ</dt>
              <dd className="col-span-2 text-[#1C1917] leading-relaxed">{careGuide.humidityTh}</dd>
            </div>
            <div className="grid grid-cols-3 gap-3 px-4 py-2.5">
              <dt className="font-medium text-[#6B655B]">สูตรเครื่องปลูก</dt>
              <dd className="col-span-2 text-[#1C1917] leading-relaxed">{careGuide.soilMixTh}</dd>
            </div>
            <div className="grid grid-cols-3 gap-3 px-4 py-2.5">
              <dt className="font-medium text-[#6B655B]">การให้ปุ๋ย</dt>
              <dd className="col-span-2 text-[#1C1917] leading-relaxed">{careGuide.fertilizerTh}</dd>
            </div>
            <div className="grid grid-cols-3 gap-3 px-4 py-2.5">
              <dt className="font-medium text-[#6B655B]">การขยายพันธุ์</dt>
              <dd className="col-span-2 text-[#1C1917] leading-relaxed">
                {careGuide.propagationTh}
              </dd>
            </div>
          </dl>

          <div className="rounded-md border border-[#E4DDD0] bg-[#F3EFE7] p-3.5 text-xs leading-relaxed text-[#292524]">
            <span className="font-semibold text-[#14532D]">เคล็ดลับสำหรับอากาศไทย: </span>
            {careGuide.thaiClimateTipTh}
          </div>
        </div>
      )}

      {activeTab === 'diseases' && (
        <div className="divide-y divide-[#E4DDD0] rounded-md border border-[#E4DDD0] bg-[#FBF9F5]">
          {commonDiseases.length === 0 ? (
            <p className="p-4 text-xs text-[#6B655B]">
              ไม่พบข้อมูลโรคเฉพาะสำหรับรายการนี้
            </p>
          ) : (
            commonDiseases.map((disease, idx) => (
              <div key={idx} className="p-4 space-y-2">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h4 className="text-sm font-semibold text-[#1C1917]">
                    {disease.diseaseNameTh}
                  </h4>
                  <span className="text-xs text-[#9A3412]">
                    {DISEASE_CATEGORY_LABELS[disease.category]}
                  </span>
                </div>

                {disease.symptomsTh.length > 0 && (
                  <p className="text-xs text-[#57534E]">
                    <span className="font-medium text-[#44403C]">อาการที่พบ: </span>
                    {disease.symptomsTh.join(' · ')}
                  </p>
                )}

                <p className="text-xs leading-relaxed text-[#292524]">
                  <span className="font-medium text-[#14532D]">วิธีป้องกันและรักษา: </span>
                  {disease.preventionAndCureTh}
                </p>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
