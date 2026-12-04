/**
 * Public release feature switches for 3Vor Botanica AI.
 * Keeps the Plant Encyclopedia, Search, Categories, Featured Plants, and Plant Detail Pages live
 * while temporarily disabling Gemini-powered features until public AI launch.
 */
export const PUBLIC_RELEASE_CONFIG = {
  aiScannerEnabled: false,
  aiPlantDoctorEnabled: false,
  aiBackgroundEnrichmentEnabled: false,
} as const;

export function isPublicAiEnabled(): boolean {
  return (
    PUBLIC_RELEASE_CONFIG.aiScannerEnabled ||
    PUBLIC_RELEASE_CONFIG.aiPlantDoctorEnabled ||
    PUBLIC_RELEASE_CONFIG.aiBackgroundEnrichmentEnabled
  );
}
