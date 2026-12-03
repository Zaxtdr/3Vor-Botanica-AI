export interface CompressedImageResult {
  base64: string;
  mimeType: 'image/jpeg' | 'image/webp' | 'image/png';
  previewUrl: string;
  originalKb: number;
  compressedKb: number;
}

export async function compressImageFile(
  file: File,
  maxDimension = 1024,
  quality = 0.84
): Promise<CompressedImageResult> {
  const originalKb = Math.max(1, Math.round(file.size / 1024));

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('ไม่สามารถอ่านไฟล์ภาพได้'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('ไฟล์ภาพไม่สมบูรณ์'));
    image.src = dataUrl;
  });

  let { width, height } = img;
  if (width > maxDimension || height > maxDimension) {
    if (width >= height) {
      height = Math.round((height * maxDimension) / width);
      width = maxDimension;
    } else {
      width = Math.round((width * maxDimension) / height);
      height = maxDimension;
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('ไม่สามารถประมวลผลภาพบนเบราว์เซอร์ได้');
  }
  ctx.drawImage(img, 0, 0, width, height);

  const outputMime: 'image/jpeg' | 'image/webp' = 'image/jpeg';
  const compressedDataUrl = canvas.toDataURL(outputMime, quality);
  const base64 = compressedDataUrl.split(',')[1] || '';
  const compressedKb = Math.max(1, Math.round((base64.length * 3) / 4 / 1024));

  return {
    base64,
    mimeType: outputMime,
    previewUrl: compressedDataUrl,
    originalKb,
    compressedKb,
  };
}
