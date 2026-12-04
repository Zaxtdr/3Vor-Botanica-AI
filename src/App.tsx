import { useState } from 'react';
import { AiComingSoonView } from './components/AiComingSoonView';
import { Navbar, type AppView } from './components/Navbar';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ScanView } from './features/ai-vision/ScanView';
import { AssistantView } from './features/care-assistant/AssistantView';
import { EncyclopediaView } from './features/encyclopedia/EncyclopediaView';
import { PlantDetailDrawer } from './features/encyclopedia/PlantDetailDrawer';
import { getPlantEncyclopediaDetail } from './features/encyclopedia/services/encyclopediaApi';
import { AddGardenModal } from './features/my-garden/AddGardenModal';
import { MyGardenView } from './features/my-garden/MyGardenView';
import { PUBLIC_RELEASE_CONFIG } from './lib/features';
import type {
  EncyclopediaSearchItem,
  EncyclopediaTaxonDetail,
  GardenItem,
  PlantRecord,
} from './types/botanica';

function BotanicaShell() {
  const { firebaseUser, signInWithGoogle } = useAuth();
  const [activeView, setActiveView] = useState<AppView>('encyclopedia');

  const [selectedDetail, setSelectedDetail] = useState<EncyclopediaTaxonDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const [addModalOpen, setAddModalOpen] = useState(false);
  const [modalInitialPlant, setModalInitialPlant] = useState<PlantRecord | null>(null);
  const [modalInitialCustomName, setModalInitialCustomName] = useState<string | undefined>(
    undefined
  );
  const [gardenRefreshSignal, setGardenRefreshSignal] = useState(0);

  const [pendingGardenContext, setPendingGardenContext] = useState<GardenItem | null>(null);
  const [pendingPlantPrompt, setPendingPlantPrompt] = useState<string | null>(null);
  const [comingSoonPlantLabel, setComingSoonPlantLabel] = useState<string | null>(null);

  const handleSelectSearchItem = async (item: EncyclopediaSearchItem) => {
    setLoadingDetail(true);
    setSelectedDetail(null);
    try {
      const detail = await getPlantEncyclopediaDetail({
        slug: item.slug,
        gbifKey: item.gbifKey,
        inatId: item.inatId,
        scientificName: item.canonicalName || item.scientificName,
      });
      setSelectedDetail(detail);
    } catch {
      // Fallback minimal detail if external enrichment fails transiently
      setSelectedDetail({
        id: item.id,
        commonNameTh: item.commonNameTh,
        commonNameEn: item.commonNameEn,
        thaiNames: [item.commonNameTh],
        scientificName: item.scientificName,
        canonicalName: item.canonicalName,
        authorship: null,
        familyName: item.familyName,
        rank: item.rank,
        summaryTh: item.summaryTh,
        sources: item.sources,
        gallery: item.imageUrl
          ? [{ url: item.imageUrl, source: item.sources[0] || 'local' }]
          : [],
        localPlant: item.localPlant,
        gbif: null,
        inaturalist: null,
      });
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleSelectLocalPlant = async (plant: PlantRecord) => {
    setLoadingDetail(true);
    setSelectedDetail(null);
    try {
      const detail = await getPlantEncyclopediaDetail({
        slug: plant.slug,
        scientificName: plant.scientificName,
      });
      setSelectedDetail(detail);
    } catch {
      setSelectedDetail({
        id: `local:${plant.slug}`,
        commonNameTh: plant.commonNameTh,
        commonNameEn: plant.commonNameEn,
        thaiNames: [plant.commonNameTh, ...plant.otherNamesTh],
        scientificName: plant.scientificName,
        canonicalName: plant.scientificName,
        authorship: null,
        familyName: plant.familyName,
        rank: 'SPECIES',
        summaryTh: plant.descriptionTh,
        sources: ['local'],
        gallery: plant.imageUrl ? [{ url: plant.imageUrl, source: 'local' }] : [],
        localPlant: plant,
        gbif: null,
        inaturalist: null,
      });
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleRequestAddPlant = async (plant: PlantRecord | null, customName?: string) => {
    if (!firebaseUser) {
      await signInWithGoogle();
    }
    setSelectedDetail(null);
    setModalInitialPlant(plant);
    setModalInitialCustomName(customName);
    setAddModalOpen(true);
  };

  const handleAskAiAboutTaxon = async (commonNameTh: string, scientificName: string) => {
    if (!PUBLIC_RELEASE_CONFIG.aiPlantDoctorEnabled) {
      setSelectedDetail(null);
      setComingSoonPlantLabel(`${commonNameTh} (${scientificName})`);
      setActiveView('assistant');
      return;
    }
    if (!firebaseUser) {
      await signInWithGoogle();
    }
    setSelectedDetail(null);
    setPendingGardenContext(null);
    setPendingPlantPrompt(
      `ขอคำแนะนำการดูแลต้น ${commonNameTh} (${scientificName}) ในสภาพอากาศเมืองไทยทั้งเรื่องแสง รดน้ำ และเครื่องปลูก`
    );
    setActiveView('assistant');
  };

  const handleInspectScientificName = async (scientificName: string) => {
    setLoadingDetail(true);
    setSelectedDetail(null);
    try {
      const detail = await getPlantEncyclopediaDetail({ scientificName });
      setSelectedDetail(detail);
    } catch {
      setSelectedDetail(null);
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleAskAiForGardenItem = (item: GardenItem) => {
    if (!PUBLIC_RELEASE_CONFIG.aiPlantDoctorEnabled) {
      const species = item.plant?.commonNameTh || item.customPlantName || '';
      setComingSoonPlantLabel(species ? `${item.nickname} · ${species}` : item.nickname);
      setActiveView('assistant');
      return;
    }
    setPendingPlantPrompt(null);
    setPendingGardenContext(item);
    setActiveView('assistant');
  };

  const handleNavigate = (view: AppView) => {
    setComingSoonPlantLabel(null);
    setActiveView(view);
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#FBF9F5] text-[#1C1917] pb-16 md:pb-0">
      <Navbar activeView={activeView} onNavigate={handleNavigate} />

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 lg:py-10">
        {activeView === 'encyclopedia' && (
          <EncyclopediaView
            onOpenScanner={() => handleNavigate('scan')}
            onSelectSearchItem={(item) => {
              void handleSelectSearchItem(item);
            }}
          />
        )}

        {activeView === 'scan' &&
          (PUBLIC_RELEASE_CONFIG.aiScannerEnabled ? (
            <ScanView
              onSelectPlant={(plant) => {
                void handleSelectLocalPlant(plant);
              }}
              onInspectScientificName={(sci) => {
                void handleInspectScientificName(sci);
              }}
              onAddMatchedPlant={(plant, customName) => {
                void handleRequestAddPlant(plant, customName);
              }}
              onAskAiAboutTaxon={(commonNameTh, scientificName) => {
                void handleAskAiAboutTaxon(commonNameTh, scientificName);
              }}
            />
          ) : (
            <AiComingSoonView
              feature="scanner"
              onExploreEncyclopedia={() => handleNavigate('encyclopedia')}
              onSwitchFeature={(target) =>
                handleNavigate(target === 'scanner' ? 'scan' : 'assistant')
              }
            />
          ))}

        {activeView === 'garden' && (
          <MyGardenView
            refreshSignal={gardenRefreshSignal}
            onOpenAddModal={() => {
              void handleRequestAddPlant(null);
            }}
            onAskAiForGardenItem={handleAskAiForGardenItem}
          />
        )}

        {activeView === 'assistant' &&
          (PUBLIC_RELEASE_CONFIG.aiPlantDoctorEnabled ? (
            <AssistantView
              pendingGardenContext={pendingGardenContext}
              pendingPlantPrompt={pendingPlantPrompt}
              onClearPendingContext={() => {
                setPendingGardenContext(null);
                setPendingPlantPrompt(null);
              }}
            />
          ) : (
            <AiComingSoonView
              feature="doctor"
              contextPlantLabel={comingSoonPlantLabel}
              onExploreEncyclopedia={() => handleNavigate('encyclopedia')}
              onSwitchFeature={(target) =>
                handleNavigate(target === 'scanner' ? 'scan' : 'assistant')
              }
            />
          ))}
      </main>

      <footer className="border-t border-[#E4DDD0] bg-[#FBF9F5] py-6">
        <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 text-xs text-[#6B655B] sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <span>3Vor Botanica AI · สารานุกรมไม้ประดับไทยและคู่มือดูแลต้นไม้</span>
          <span>ออกแบบเพื่อผู้รักต้นไม้ในสภาพอากาศเขตร้อน</span>
        </div>
      </footer>

      <PlantDetailDrawer
        detail={selectedDetail}
        loading={loadingDetail}
        onClose={() => {
          setSelectedDetail(null);
          setLoadingDetail(false);
        }}
        onAddToGarden={(plant, customName) => {
          void handleRequestAddPlant(plant, customName);
        }}
        onAskAiAboutTaxon={(commonNameTh, scientificName) => {
          void handleAskAiAboutTaxon(commonNameTh, scientificName);
        }}
      />

      <AddGardenModal
        open={addModalOpen}
        initialPlant={modalInitialPlant}
        initialCustomName={modalInitialCustomName}
        onClose={() => setAddModalOpen(false)}
        onCreated={() => {
          setGardenRefreshSignal((n) => n + 1);
          setActiveView('garden');
        }}
      />
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <BotanicaShell />
    </AuthProvider>
  );
}
