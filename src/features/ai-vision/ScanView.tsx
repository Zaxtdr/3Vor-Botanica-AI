import { useEffect, useState } from 'react';
import { Check, MessageSquare, Plus, ThumbsDown, ThumbsUp } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import type { CompressedImageResult } from '../../lib/image-compress';
import type {
  PlantRecord,
  ScanHistorySummary,
  ScanMode,
  VisionScanResult,
} from '../../types/botanica';
import { CareAndDiseaseReport } from './components/CareAndDiseaseReport';
import { ConfidenceCandidates } from './components/ConfidenceCandidates';
import { ImageDropzone } from './components/ImageDropzone';
import { ScanHistoryStrip } from './components/ScanHistoryStrip';
import {
  fetchRecentScans,
  scanPlantImage,
  submitScanFeedback,
} from './services/scannerApi';

interface ScanViewProps {
  onSelectPlant: (plant: PlantRecord) => void;
  onInspectScientificName: (scientificName: string) => void;
  onAddMatchedPlant: (plant: PlantRecord | null, customName?: string) => void;
  onAskAiAboutTaxon?: (commonNameTh: string, scientificName: string) => void;
}

export function ScanView({
  onSelectPlant,
  onInspectScientificName,
  onAddMatchedPlant,
  onAskAiAboutTaxon,
}: ScanViewProps) {
  const { firebaseUser } = useAuth();

  const [mode, setMode] = useState<ScanMode>('identify');
  const [note, setNote] = useState('');
  const [image, setImage] = useState<CompressedImageResult | null>(null);

  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<VisionScanResult | null>(null);
  const [feedbackSent, setFeedbackSent] = useState<'accurate' | 'inaccurate' | null>(null);
  const [recentScans, setRecentScans] = useState<ScanHistorySummary[]>([]);

  useEffect(() => {
    if (!firebaseUser) {
      setRecentScans([]);
      return;
    }
    fetchRecentScans()
      .then((rows) => setRecentScans(rows))
      .catch(() => setRecentScans([]));
  }, [firebaseUser, result?.scanId]);

  const handleAnalyze = async () => {
    if (!image) return;
    setAnalyzing(true);
    setError(null);
    setFeedbackSent(null);

    try {
      const scanResult = await scanPlantImage({
        imageBase64: image.base64,
        mimeType: image.mimeType,
        mode,
        note: note.trim() || undefined,
      });
      setResult(scanResult);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'ไม่สามารถวิเคราะห์ภาพได้ในขณะนี้');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleFeedback = async (feedback: 'accurate' | 'inaccurate') => {
    if (!result) return;
    try {
      await submitScanFeedback(result.scanId, feedback);
      setFeedbackSent(feedback);
    } catch {
      // Ignore silent feedback failure
    }
  };

  const topCandidate = result?.candidates[0] ?? null;

  return (
    <div className="space-y-8">
      <div className="border-b border-[#E4DDD0] pb-6">
        <p className="text-xs text-[#6B655B]">
          ระบบจำแนกพันธุ์ไม้ด้วย PlantNet · แคชข้อมูลพันธุ์ไม้ · วินิจฉัยโรคด้วย Gemini AI
        </p>
        <h1 className="mt-1 font-serif text-3xl font-semibold text-[#1C1917]">
          AI Plant Scanner
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[#44403C]">
          อัปโหลดหรือถ่ายภาพใบไม้และลำต้นเพื่อวิเคราะห์ชนิดพืช แสดงเปอร์เซ็นต์ความมั่นใจ
          คู่มือการดูแลที่เหมาะสมในไทย และโรคหรือแมลงศัตรูพืชที่พบบ่อย
        </p>
      </div>

      <div className="grid gap-8 lg:grid-cols-12">
        {/* Left: Mode Toggle, Image Dropzone & Notes */}
        <div className="space-y-5 lg:col-span-5">
          <div className="grid grid-cols-2 gap-1 rounded-lg border border-[#E4DDD0] bg-[#F3EFE7] p-1">
            <button
              type="button"
              onClick={() => setMode('identify')}
              className={`rounded-md py-2 text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                mode === 'identify'
                  ? 'bg-white text-[#14532D] shadow-xs'
                  : 'text-[#57534E] hover:text-[#1C1917]'
              }`}
            >
              ระบุชนิดพืช (Identify)
            </button>
            <button
              type="button"
              onClick={() => setMode('diagnose')}
              className={`rounded-md py-2 text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                mode === 'diagnose'
                  ? 'bg-white text-[#14532D] shadow-xs'
                  : 'text-[#57534E] hover:text-[#1C1917]'
              }`}
            >
              ตรวจอาการผิดปกติ (Diagnose)
            </button>
          </div>

          <ImageDropzone
            image={image}
            disabled={analyzing}
            onImageReady={(compressed) => {
              setError(null);
              setResult(null);
              setFeedbackSent(null);
              setImage(compressed);
            }}
            onClear={() => {
              setImage(null);
              setResult(null);
              setError(null);
            }}
            onError={(msg) => setError(msg)}
          />

          <div>
            <label htmlFor="scan-note" className="block text-xs font-medium text-[#44403C]">
              รายละเอียดเพิ่มเติม (ไม่บังคับ)
            </label>
            <input
              id="scan-note"
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={
                mode === 'diagnose'
                  ? 'เช่น ใบล่างเริ่มเหลืองมา 3 วัน วางในห้องแอร์'
                  : 'เช่น ซื้อมาจากตลาดนัดจตุจักร ใบมีผิวกำมะหยี่'
              }
              className="mt-1.5 w-full rounded-md border border-[#D6CEBE] bg-white px-3 py-2 text-sm text-[#1C1917] placeholder:text-[#78716C] focus:border-[#14532D] focus:outline-none"
            />
          </div>

          <button
            type="button"
            disabled={!image || analyzing}
            onClick={handleAnalyze}
            className="w-full rounded-md bg-[#14532D] px-5 py-3 text-sm font-medium text-white hover:bg-[#114224] disabled:cursor-not-allowed disabled:opacity-50 transition-colors cursor-pointer"
          >
            {analyzing
              ? 'กำลังวิเคราะห์ภาพและตรวจสอบฐานข้อมูล...'
              : mode === 'diagnose'
                ? 'วิเคราะห์ชนิดและวินิจฉัยโรคพืช'
                : 'วิเคราะห์ชนิดพืชและวิธีดูแล'}
          </button>

          {error && (
            <div className="rounded-md border border-[#9A3412]/30 bg-white p-4 text-sm text-[#9A3412]">
              {error}
            </div>
          )}
        </div>

        {/* Right: Structured AI Report */}
        <div className="lg:col-span-7">
          {!result && !analyzing && (
            <div className="flex h-full min-h-[360px] flex-col justify-center rounded-lg border border-[#E4DDD0] bg-white p-8 text-center">
              <p className="font-serif text-lg text-[#1C1917]">
                พร้อมสำหรับผลการวิเคราะห์พฤกษศาสตร์
              </p>
              <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-[#6B655B]">
                เมื่ออัปโหลดภาพและกดวิเคราะห์ ระบบจะแสดงสายพันธุ์ที่ใกล้เคียง 3 อันดับ
                พร้อมเปอร์เซ็นต์ความมั่นใจ คู่มือการดูแล และโรคพืชที่พบบ่อยในประเทศไทย
              </p>
            </div>
          )}

          {analyzing && (
            <div className="space-y-4 rounded-lg border border-[#E4DDD0] bg-white p-6">
              <div className="h-5 w-1/3 animate-pulse rounded bg-[#EFE9DD]" />
              <div className="h-16 w-full animate-pulse rounded bg-[#EFE9DD]" />
              <div className="h-32 w-full animate-pulse rounded bg-[#EFE9DD]" />
              <div className="h-32 w-full animate-pulse rounded bg-[#EFE9DD]" />
            </div>
          )}

          {result && !analyzing && (
            <div className="space-y-6 rounded-lg border border-[#E4DDD0] bg-white p-6">
              <div className="space-y-2 border-b border-[#E4DDD0] pb-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#6B655B]">
                  <span className="font-mono">
                    SCAN #{result.scanId} ·{' '}
                    {result.mode === 'diagnose' ? 'DIAGNOSIS' : 'IDENTIFICATION'}
                    {result.recognitionSource === 'image_cache' ||
                    result.recognitionSource === 'plantnet_cache'
                      ? ' · ฐานข้อมูลพันธุ์ไม้'
                      : result.recognitionSource === 'plantnet_ai_fill'
                        ? ' · PLANTNET + AI'
                        : result.recognitionSource === 'gemini_vision'
                          ? ' · GEMINI VISION'
                          : ''}
                  </span>
                  {!result.isPlantDetected && (
                    <span className="text-[#9A3412]">ไม่พบลักษณะพืชชัดเจนในภาพ</span>
                  )}
                </div>
                <p className="text-base font-medium leading-relaxed text-[#1C1917]">
                  {result.summaryTh}
                </p>
              </div>

              {/* Matched Local Encyclopedia Banner */}
              {result.matchedPlant && (
                <div className="flex flex-col gap-3 rounded-md border border-[#14532D]/25 bg-[#F3EFE7] p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="text-xs font-medium text-[#14532D]">
                      พบข้อมูลตรงกันในสารานุกรมไม้ไทย
                    </p>
                    <p className="text-sm font-semibold text-[#1C1917]">
                      {result.matchedPlant.commonNameTh}{' '}
                      <span className="font-serif font-normal italic text-[#57534E]">
                        ({result.matchedPlant.scientificName})
                      </span>
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onSelectPlant(result.matchedPlant!)}
                      className="rounded-md border border-[#D6CEBE] bg-white px-3 py-1.5 text-xs font-medium text-[#1C1917] hover:bg-[#FBF9F5] whitespace-nowrap cursor-pointer"
                    >
                      เปิดสารานุกรม
                    </button>
                    <button
                      type="button"
                      onClick={() => onAddMatchedPlant(result.matchedPlant)}
                      className="inline-flex items-center gap-1 rounded-md bg-[#14532D] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#114224] whitespace-nowrap cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      เพิ่มลงสวน
                    </button>
                  </div>
                </div>
              )}

              {/* Top-3 Candidates + Confidence Bars */}
              <ConfidenceCandidates
                candidates={result.candidates}
                onInspectScientificName={onInspectScientificName}
              />

              {/* Care Guide + Common Diseases + Diagnosis Tabs */}
              <CareAndDiseaseReport
                careGuide={result.careGuide}
                commonDiseases={result.commonDiseases}
                diagnosis={result.diagnosis}
              />

              {/* Footer Actions: Feedback, Add to Garden, Ask AI */}
              <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[#E4DDD0] pt-4">
                <div className="flex items-center gap-2 text-xs text-[#57534E]">
                  <span>ผลลัพธ์ตรงกับต้นไม้ของคุณหรือไม่</span>
                  {feedbackSent ? (
                    <span className="inline-flex items-center gap-1 font-medium text-[#14532D]">
                      <Check className="h-3.5 w-3.5" />
                      ขอบคุณสำหรับข้อมูล
                    </span>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => handleFeedback('accurate')}
                        className="inline-flex items-center gap-1 rounded border border-[#D6CEBE] px-2.5 py-1 hover:bg-[#F3EFE7] cursor-pointer"
                      >
                        <ThumbsUp className="h-3 w-3" />
                        ตรง
                      </button>
                      <button
                        type="button"
                        onClick={() => handleFeedback('inaccurate')}
                        className="inline-flex items-center gap-1 rounded border border-[#D6CEBE] px-2.5 py-1 hover:bg-[#F3EFE7] cursor-pointer"
                      >
                        <ThumbsDown className="h-3 w-3" />
                        ไม่ตรง
                      </button>
                    </>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {onAskAiAboutTaxon && topCandidate && (
                    <button
                      type="button"
                      onClick={() =>
                        onAskAiAboutTaxon(
                          topCandidate.commonNameTh,
                          topCandidate.scientificName
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#D6CEBE] bg-white px-3 py-1.5 text-xs font-medium text-[#1C1917] hover:bg-[#F3EFE7] whitespace-nowrap cursor-pointer"
                    >
                      <MessageSquare className="h-3.5 w-3.5" />
                      ปรึกษา AI ต่อ
                    </button>
                  )}
                  {!result.matchedPlant && topCandidate && (
                    <button
                      type="button"
                      onClick={() =>
                        onAddMatchedPlant(
                          null,
                          `${topCandidate.commonNameTh} (${topCandidate.scientificName})`
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-md bg-[#14532D] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#114224] whitespace-nowrap cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      บันทึกเข้าสวนของฉัน
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Recent Scans Strip for Logged-in Users */}
      <ScanHistoryStrip
        scans={recentScans}
        onSelectScientificName={onInspectScientificName}
      />
    </div>
  );
}
