import { apiRequest } from '../../../lib/api';
import type {
  ScanHistorySummary,
  ScanMode,
  VisionScanResult,
} from '../../../types/botanica';

export interface ScanPlantRequest {
  imageBase64: string;
  mimeType: 'image/jpeg' | 'image/webp' | 'image/png';
  mode: ScanMode;
  note?: string;
}

export async function scanPlantImage(
  payload: ScanPlantRequest
): Promise<VisionScanResult> {
  return apiRequest<VisionScanResult>('/api/v1/ai/identify', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function submitScanFeedback(
  scanId: number,
  feedback: 'accurate' | 'inaccurate'
): Promise<void> {
  await apiRequest(`/api/v1/ai/scans/${scanId}/feedback`, {
    method: 'POST',
    body: JSON.stringify({ feedback }),
  });
}

export async function fetchRecentScans(): Promise<ScanHistorySummary[]> {
  return apiRequest<ScanHistorySummary[]>('/api/v1/ai/scans');
}
