import { apiRequest } from '../../../lib/api';
import type {
  DifficultyLevel,
  EncyclopediaSearchResponse,
  EncyclopediaTaxonDetail,
  LightLevel,
  PlantCategory,
  PlantRecord,
  WaterNeed,
} from '../../../types/botanica';

export interface EncyclopediaSearchFilters {
  q?: string;
  category?: PlantCategory | 'all';
  light?: LightLevel | 'all';
  water?: WaterNeed | 'all';
  difficulty?: DifficultyLevel | 'all';
  petSafe?: boolean;
  thaiMarketOnly?: boolean;
  source?: 'all' | 'local' | 'external';
  limit?: number;
  offset?: number;
}

export async function searchPlantsEncyclopedia(
  filters: EncyclopediaSearchFilters
): Promise<EncyclopediaSearchResponse> {
  const params = new URLSearchParams();
  if (filters.q?.trim()) params.set('q', filters.q.trim());
  if (filters.category && filters.category !== 'all') params.set('category', filters.category);
  if (filters.light && filters.light !== 'all') params.set('light', filters.light);
  if (filters.water && filters.water !== 'all') params.set('water', filters.water);
  if (filters.difficulty && filters.difficulty !== 'all') params.set('difficulty', filters.difficulty);
  if (filters.petSafe) params.set('petSafe', 'true');
  if (filters.thaiMarketOnly) params.set('thaiMarketOnly', 'true');
  if (filters.source) params.set('source', filters.source);
  if (filters.limit) params.set('limit', String(filters.limit));
  if (typeof filters.offset === 'number' && filters.offset > 0) {
    params.set('offset', String(filters.offset));
  }

  return apiRequest<EncyclopediaSearchResponse>(
    `/api/v1/encyclopedia/search?${params.toString()}`
  );
}

export async function getPlantEncyclopediaDetail(params: {
  slug?: string;
  gbifKey?: number;
  inatId?: number;
  scientificName?: string;
}): Promise<EncyclopediaTaxonDetail> {
  const query = new URLSearchParams();
  if (params.slug) query.set('slug', params.slug);
  if (params.gbifKey) query.set('gbifKey', String(params.gbifKey));
  if (params.inatId) query.set('inatId', String(params.inatId));
  if (params.scientificName) query.set('scientificName', params.scientificName);

  return apiRequest<EncyclopediaTaxonDetail>(
    `/api/v1/encyclopedia/taxon?${query.toString()}`
  );
}

export async function getLocalPlantBySlug(slug: string): Promise<PlantRecord> {
  return apiRequest<PlantRecord>(`/api/v1/plants/${slug}`);
}
