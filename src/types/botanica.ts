export type PlantCategory =
  | 'foliage'
  | 'variegated'
  | 'air_purifying'
  | 'auspicious'
  | 'succulent'
  | 'flowering';

export type LightLevel = 'low' | 'indirect' | 'bright_indirect' | 'full_sun';
export type WaterNeed = 'low' | 'medium' | 'high';
export type DifficultyLevel = 'easy' | 'moderate' | 'expert';
export type PlacementType = 'indoor' | 'balcony' | 'shaded_outdoor' | 'full_outdoor';
export type CareActionType = 'water' | 'fertilize' | 'repot' | 'prune' | 'treat_pest' | 'photo_update';
export type ScanMode = 'identify' | 'diagnose';
export type EncyclopediaSource = 'local' | 'gbif' | 'inaturalist';

export interface PlantCareProfile {
  wateringDaysMin: number;
  wateringDaysMax: number;
  humidityPct: string;
  soilMix: string;
  fertilizerType: string;
  fertilizerDays: number;
  tempRangeC: string;
  propagation: string[];
  seasonalNoteTh: string;
}

export interface PlantIssue {
  id: number;
  plantId: number | null;
  issueNameTh: string;
  category: 'pest' | 'fungal' | 'bacterial' | 'environment';
  symptoms: string[];
  treatmentSteps: string[];
}

export interface PlantRecord {
  id: number;
  slug: string;
  accessionCode: string;
  commonNameTh: string;
  commonNameEn: string | null;
  tradeName?: string | null;
  otherNamesTh: string[];
  marketNames?: string[];
  nurseryNames?: string[];
  aliases?: string[];
  synonyms?: string[];
  scientificName: string;
  familyName: string;
  category: PlantCategory;
  difficultyLevel: DifficultyLevel;
  lightLevel: LightLevel;
  waterNeed: WaterNeed;
  petSafe: boolean;
  isThaiMarket?: boolean;
  thaiMarketRank?: number;
  descriptionTh: string;
  careProfile: PlantCareProfile;
  toxicityNote: string | null;
  imageUrl: string | null;
  galleryUrls?: Array<{ url: string; source: string; attribution?: string }>;
  gbifKey?: number | null;
  inatId?: number | null;
  sourceName?: string;
  sourceUrl?: string;
  sourceId?: string;
  issues?: PlantIssue[];
}

export interface GbifTaxonSummary {
  usageKey: number;
  scientificName: string;
  canonicalName: string;
  authorship: string | null;
  rank: string;
  taxonomicStatus: string;
  kingdom: string | null;
  phylum: string | null;
  className: string | null;
  order: string | null;
  family: string | null;
  genus: string | null;
  species: string | null;
  publishedIn: string | null;
  vernacularNamesTh: string[];
  vernacularNamesEn: string[];
  descriptions: string[];
  thailandOccurrencesCount: number;
  mediaUrls: Array<{ url: string; attribution?: string }>;
  gbifUrl: string;
}

export interface INatTaxonSummary {
  id: number;
  name: string;
  rank: string;
  preferredCommonNameTh: string | null;
  englishCommonName: string | null;
  observationsCount: number;
  wikipediaUrl: string | null;
  wikipediaSummary: string | null;
  defaultPhotoUrl: string | null;
  photos: Array<{ url: string; attribution?: string }>;
  ancestors: Array<{ rank: string; name: string; commonName?: string | null }>;
  inatUrl: string;
}

export interface EncyclopediaSearchItem {
  id: string;
  slug?: string;
  gbifKey?: number;
  inatId?: number;
  accessionCode: string;
  commonNameTh: string;
  commonNameEn: string | null;
  tradeName?: string | null;
  marketNames?: string[];
  nurseryNames?: string[];
  aliases?: string[];
  synonyms?: string[];
  scientificName: string;
  canonicalName: string;
  familyName: string;
  rank: string;
  imageUrl: string | null;
  fallbackUrls?: string[];
  summaryTh: string;
  category: PlantCategory;
  lightLevel: LightLevel;
  waterNeed: WaterNeed;
  difficultyLevel: DifficultyLevel;
  petSafe: boolean;
  isThaiMarket?: boolean;
  sources: EncyclopediaSource[];
  sourceName?: string;
  sourceUrl?: string;
  sourceId?: string;
  observationsCount?: number;
  localPlant: PlantRecord | null;
}

export interface EncyclopediaSearchResponse {
  items: EncyclopediaSearchItem[];
  totalCount: number;
  hasMore: boolean;
  sourceCounts: {
    local: number;
    inaturalist: number;
    gbif: number;
  };
}

export interface EncyclopediaTaxonDetail {
  id: string;
  commonNameTh: string;
  commonNameEn: string | null;
  tradeName?: string | null;
  thaiNames: string[];
  marketNames?: string[];
  nurseryNames?: string[];
  aliases?: string[];
  synonyms?: string[];
  scientificName: string;
  canonicalName: string;
  authorship: string | null;
  familyName: string;
  rank: string;
  summaryTh: string;
  sources: EncyclopediaSource[];
  sourceName?: string;
  sourceUrl?: string;
  sourceId?: string;
  gallery: Array<{
    url: string;
    source: EncyclopediaSource;
    attribution?: string;
  }>;
  localPlant: PlantRecord | null;
  gbif: GbifTaxonSummary | null;
  inaturalist: INatTaxonSummary | null;
}

export interface GardenItem {
  id: number;
  userId: number;
  plantId: number | null;
  customPlantName: string | null;
  nickname: string;
  placement: PlacementType;
  potSizeInch: number;
  wateringIntervalDays: number;
  fertilizingIntervalDays: number;
  nextWateringAt: string;
  nextFertilizingAt: string;
  coverImageUrl: string | null;
  createdAt: string;
  plant?: PlantRecord | null;
  recentLogs?: CareLogItem[];
}

export interface CareLogItem {
  id: number;
  gardenItemId: number;
  userId: number;
  actionType: CareActionType;
  note: string | null;
  loggedAt: string;
}

export interface IdentifyCandidate {
  commonNameTh: string;
  commonNameEn?: string | null;
  scientificName: string;
  familyName?: string | null;
  confidence: number;
  keyTraitsTh: string;
  careSummaryTh: string;
}

export interface ScanCareGuide {
  lightTh: string;
  wateringTh: string;
  humidityTh: string;
  soilMixTh: string;
  fertilizerTh: string;
  propagationTh: string;
  thaiClimateTipTh: string;
}

export interface ScanCommonDisease {
  diseaseNameTh: string;
  category: 'pest' | 'fungal' | 'bacterial' | 'environment';
  symptomsTh: string[];
  preventionAndCureTh: string;
}

export type ScanRecognitionSource =
  | 'image_cache'
  | 'plantnet_cache'
  | 'plantnet_ai_fill'
  | 'gemini_vision';

export interface VisionScanResult {
  scanId: number;
  mode: ScanMode;
  isPlantDetected: boolean;
  summaryTh: string;
  candidates: IdentifyCandidate[];
  careGuide: ScanCareGuide;
  commonDiseases: ScanCommonDisease[];
  diagnosis?: {
    conditionNameTh: string;
    severity: 'mild' | 'moderate' | 'severe';
    likelyCausesTh: string[];
    actionStepsTh: string[];
    preventionTh: string;
  };
  matchedPlant: PlantRecord | null;
  recognitionSource?: ScanRecognitionSource;
  cacheHit?: boolean;
  imageUrls?: string[];
}

export interface ScanHistorySummary {
  id: number;
  scanMode: ScanMode;
  predictedCommonTh: string | null;
  predictedScientific: string | null;
  confidenceScore: number | null;
  userFeedback: string | null;
  createdAt: string;
  matchedPlantId: number | null;
}

export interface ChatSessionItem {
  id: number;
  userId: number;
  gardenItemId: number | null;
  title: string;
  updatedAt: string;
  gardenItem?: GardenItem | null;
}

export interface ChatMessageItem {
  id: number;
  sessionId: number;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
}

export interface AppUserProfile {
  id: number;
  uid: string;
  email: string;
  displayName: string | null;
  avatarUrl: string | null;
  role: string;
  province: string;
}
