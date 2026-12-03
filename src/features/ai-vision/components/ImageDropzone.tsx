import { useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { Camera, Trash2, Upload } from 'lucide-react';
import { compressImageFile, type CompressedImageResult } from '../../../lib/image-compress';

interface ImageDropzoneProps {
  image: CompressedImageResult | null;
  disabled?: boolean;
  onImageReady: (result: CompressedImageResult) => void;
  onClear: () => void;
  onError: (message: string) => void;
}

export function ImageDropzone({
  image,
  disabled = false,
  onImageReady,
  onClear,
  onError,
}: ImageDropzoneProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const [dragActive, setDragActive] = useState(false);

  const processFile = async (file: File) => {
    if (!file.type.startsWith('image/')) {
      onError('กรุณาเลือกไฟล์ภาพ (JPG, PNG หรือ WebP)');
      return;
    }
    try {
      const compressed = await compressImageFile(file);
      onImageReady(compressed);
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : 'ไม่สามารถเตรียมไฟล์ภาพได้');
    }
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void processFile(file);
    }
    e.target.value = '';
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragActive(false);
    if (disabled) return;
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void processFile(file);
    }
  };

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        if (!disabled) setDragActive(true);
      }}
      onDragLeave={() => setDragActive(false)}
      onDrop={handleDrop}
      className={`overflow-hidden rounded-lg border transition-colors bg-white ${
        dragActive ? 'border-[#14532D] bg-[#F3EFE7]' : 'border-[#D6CEBE]'
      }`}
    >
      {image ? (
        <div className="relative">
          <div className="aspect-[4/3] w-full bg-[#F3EFE7]">
            <img
              src={image.previewUrl}
              alt="ภาพต้นไม้ที่อัปโหลดสำหรับการวิเคราะห์"
              className="h-full w-full object-cover"
            />
          </div>
          <div className="flex items-center justify-between border-t border-[#E4DDD0] bg-[#FBF9F5] px-4 py-2 text-xs text-[#6B655B]">
            <span className="font-mono tabular-nums">
              ย่อภาพอัตโนมัติ: {image.originalKb} KB → {image.compressedKb} KB
            </span>
            <button
              type="button"
              disabled={disabled}
              onClick={onClear}
              className="inline-flex items-center gap-1 text-[#9A3412] hover:underline disabled:opacity-50 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              ลบภาพ
            </button>
          </div>
        </div>
      ) : (
        <div
          onClick={() => !disabled && fileInputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if ((e.key === 'Enter' || e.key === ' ') && !disabled) {
              fileInputRef.current?.click();
            }
          }}
          className="flex aspect-[4/3] flex-col items-center justify-center p-6 text-center bg-[#F6F2EA] cursor-pointer hover:bg-[#F2ECE0] transition-colors"
        >
          <Upload className="h-8 w-8 text-[#78716C]" />
          <p className="mt-3 text-sm font-medium text-[#1C1917]">
            ลากวางภาพที่นี่ หรือคลิกเพื่อเลือกภาพถ่ายต้นไม้
          </p>
          <p className="mt-1 text-xs text-[#6B655B]">
            รองรับ JPG, PNG, WebP · ถ่ายให้เห็นแผ่นใบและก้านใบชัดเจนในแสงธรรมชาติ
          </p>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 border-t border-[#E4DDD0] p-4">
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          onChange={handleFileChange}
          className="hidden"
        />
        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          onChange={handleFileChange}
          className="hidden"
        />
        <button
          type="button"
          disabled={disabled}
          onClick={() => cameraInputRef.current?.click()}
          className="inline-flex items-center justify-center gap-2 rounded-md border border-[#D6CEBE] bg-white px-3 py-2 text-xs font-medium text-[#1C1917] hover:bg-[#F3EFE7] disabled:opacity-50 whitespace-nowrap cursor-pointer"
        >
          <Camera className="h-3.5 w-3.5" />
          เปิดกล้องถ่ายภาพ
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => fileInputRef.current?.click()}
          className="inline-flex items-center justify-center gap-2 rounded-md border border-[#D6CEBE] bg-white px-3 py-2 text-xs font-medium text-[#1C1917] hover:bg-[#F3EFE7] disabled:opacity-50 whitespace-nowrap cursor-pointer"
        >
          <Upload className="h-3.5 w-3.5" />
          เลือกไฟล์จากเครื่อง
        </button>
      </div>
    </div>
  );
}
