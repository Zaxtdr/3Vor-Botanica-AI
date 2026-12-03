export interface PlantNetCandidate {
  scientificName: string;
  canonicalBinomial: string;
  familyName: string | null;
  commonNames: string[];
  score: number;
  imageUrls: string[];
}

export interface PlantNetIdentifyResponse {
  configured: boolean;
  detected: boolean;
  candidates: PlantNetCandidate[];
  errorCode?: string;
}

interface PlantNetApiResultItem {
  score?: number;
  species?: {
    scientificNameWithoutAuthor?: string;
    scientificName?: string;
    genus?: { scientificNameWithoutAuthor?: string };
    family?: { scientificNameWithoutAuthor?: string };
    commonNames?: string[];
  };
  images?: Array<{
    url?: {
      o?: string;
      m?: string;
      s?: string;
    };
  }>;
}

interface PlantNetApiRawResponse {
  bestMatch?: string;
  results?: PlantNetApiResultItem[];
}

export function normalizeBinomialName(rawName: string): string {
  const cleaned = rawName
    .replace(/[×✕]/g, ' ')
    .replace(/['"].*?['"]/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const tokens = cleaned.split(' ').filter(Boolean);
  if (tokens.length === 0) return '';
  if (tokens.length === 1) {
    return tokens[0].charAt(0).toUpperCase() + tokens[0].slice(1).toLowerCase();
  }
  const genus = tokens[0].charAt(0).toUpperCase() + tokens[0].slice(1).toLowerCase();
  const epithet = tokens[1].toLowerCase();
  return `${genus} ${epithet}`;
}

export function isPlantNetConfigured(): boolean {
  return Boolean(process.env.PLANTNET_API_KEY && process.env.PLANTNET_API_KEY.trim().length > 0);
}

function getFileExtension(mimeType: 'image/jpeg' | 'image/png' | 'image/webp'): string {
  if (mimeType === 'image/png') return 'png';
  if (mimeType === 'image/webp') return 'webp';
  return 'jpg';
}

export async function identifyWithPlantNet(params: {
  imageBase64: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
}): Promise<PlantNetIdentifyResponse> {
  const apiKey = process.env.PLANTNET_API_KEY?.trim();
  if (!apiKey) {
    return {
      configured: false,
      detected: false,
      candidates: [],
      errorCode: 'PLANTNET_NOT_CONFIGURED',
    };
  }

  try {
    const buffer = Buffer.from(params.imageBase64, 'base64');
    const blob = new Blob([buffer], { type: params.mimeType });
    const formData = new FormData();
    formData.append('images', blob, `plant-scan.${getFileExtension(params.mimeType)}`);
    formData.append('organs', 'auto');

    const endpoint = new URL('https://my-api.plantnet.org/v2/identify/all');
    endpoint.searchParams.set('api-key', apiKey);
    endpoint.searchParams.set('lang', 'en');
    endpoint.searchParams.set('nb-results', '5');
    endpoint.searchParams.set('include-related-images', 'true');

    const response = await fetch(endpoint.toString(), {
      method: 'POST',
      body: formData,
      signal: AbortSignal.timeout(9500),
      headers: {
        'User-Agent': '3VorBotanicaAI/1.0',
      },
    });

    if (response.status === 404) {
      // PlantNet returns 404 when no plant species matches the image
      return {
        configured: true,
        detected: false,
        candidates: [],
        errorCode: 'SPECIES_NOT_FOUND',
      };
    }

    if (!response.ok) {
      console.warn(`PlantNet API returned HTTP ${response.status}`);
      return {
        configured: true,
        detected: false,
        candidates: [],
        errorCode: `HTTP_${response.status}`,
      };
    }

    const payload = (await response.json()) as PlantNetApiRawResponse;
    const rawResults = Array.isArray(payload.results) ? payload.results : [];

    const candidates: PlantNetCandidate[] = [];
    for (const item of rawResults.slice(0, 5)) {
      const rawScientific =
        item.species?.scientificNameWithoutAuthor || item.species?.scientificName || '';
      const canonicalBinomial = normalizeBinomialName(rawScientific);
      if (!canonicalBinomial) continue;

      const score =
        typeof item.score === 'number' && Number.isFinite(item.score)
          ? Math.max(0, Math.min(1, item.score))
          : 0;

      const imageUrls = (item.images || [])
        .map((img) => img.url?.m || img.url?.o || img.url?.s || '')
        .filter((url) => url.startsWith('http'))
        .slice(0, 4);

      candidates.push({
        scientificName: rawScientific.trim() || canonicalBinomial,
        canonicalBinomial,
        familyName: item.species?.family?.scientificNameWithoutAuthor?.trim() || null,
        commonNames: Array.isArray(item.species?.commonNames)
          ? item.species!.commonNames!.filter((n): n is string => typeof n === 'string' && n.trim().length > 0)
          : [],
        score,
        imageUrls,
      });
    }

    return {
      configured: true,
      detected: candidates.length > 0 && candidates[0].score >= 0.18,
      candidates: candidates.slice(0, 3),
    };
  } catch (err) {
    console.warn('PlantNet recognition fallback triggered:', err instanceof Error ? err.message : 'unknown error');
    return {
      configured: true,
      detected: false,
      candidates: [],
      errorCode: 'PLANTNET_NETWORK_ERROR',
    };
  }
}
