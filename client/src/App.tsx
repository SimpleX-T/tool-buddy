import React, { useCallback, useEffect, useState } from 'react';
import { motion } from 'motion/react';
import {
  Brain,
  Camera,
  Compass,
  GitCompareArrows,
  HelpCircle,
  Menu,
  Search,
  Settings,
  Wrench,
  X,
} from 'lucide-react';
import type {
  HealthStatus,
  LocalModelMetadata,
  PublicSettings,
  SightingEvent,
  ToolRecord,
  TrainingSample,
  WorkspaceCheckpoint,
  WorkspaceScan,
  WorkspaceZone,
} from '@shared/types';
import { api } from './lib/api';
import { localClassifier, type SerializedWeightsPayload } from './lib/localTrainer';
import { useMultiCamera } from './lib/useMultiCamera';
import { AskHome } from './components/AskHome';
import { WatchConsole } from './components/WatchConsole';
import { WorkspaceDiff } from './components/WorkspaceDiff';
import { WorkspaceScanner } from './components/WorkspaceScanner';
import { TrainStudio } from './components/TrainStudio';
import { SettingsPanel } from './components/SettingsPanel';
import { WalkthroughModal } from './components/WalkthroughModal';

type TabId = 'ask' | 'watch' | 'diff' | 'scan' | 'train' | 'settings';

const PRIMARY_NAV: Array<{ id: TabId; label: string; icon: React.FC<{ className?: string }> }> = [
  { id: 'ask', label: 'Ask & Find', icon: Search },
  { id: 'watch', label: 'Watch Bench', icon: Camera },
  { id: 'diff', label: 'Workspace Diff', icon: GitCompareArrows },
  { id: 'scan', label: 'Scan Room', icon: Compass },
  { id: 'train', label: 'Train Local AI', icon: Brain },
];

const TAB_TITLES: Record<TabId, { title: string; subtitle: string }> = {
  ask: {
    title: 'Ask & Find',
    subtitle: 'Find lost tools or inspect what your camera sees right now',
  },
  watch: {
    title: 'Watch Bench',
    subtitle: 'Connect one or more cameras to track tool placements automatically',
  },
  diff: {
    title: 'Workspace Diff',
    subtitle: 'Compare your desk between any two checkpoints like git diff',
  },
  scan: {
    title: 'Scan Room',
    subtitle: 'Give Tool Buddy spatial landmarks and named zones before working',
  },
  train: {
    title: 'Train Local AI',
    subtitle: '3-step offline neural model trainer for your own tools',
  },
  settings: {
    title: 'Settings',
    subtitle: 'AI provider, watch intervals, and database status',
  },
};

const TOUR_STORAGE_KEY = 'tool-buddy-tour-seen-v1';

export function App() {
  const [activeTab, setActiveTab] = useState<TabId>('ask');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [walkthroughOpen, setWalkthroughOpen] = useState(false);

  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [settings, setSettings] = useState<PublicSettings | null>(null);
  const [zones, setZones] = useState<WorkspaceZone[]>([]);
  const [tools, setTools] = useState<ToolRecord[]>([]);
  const [events, setEvents] = useState<SightingEvent[]>([]);
  const [scans, setScans] = useState<WorkspaceScan[]>([]);
  const [checkpoints, setCheckpoints] = useState<WorkspaceCheckpoint[]>([]);
  const [samples, setSamples] = useState<TrainingSample[]>([]);
  const [localModels, setLocalModels] = useState<LocalModelMetadata[]>([]);
  const [activeLocalModel, setActiveLocalModel] = useState<LocalModelMetadata | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);

  const multiCam = useMultiCamera();

  useEffect(() => {
    try {
      if (!localStorage.getItem(TOUR_STORAGE_KEY)) {
        setWalkthroughOpen(true);
      }
    } catch {
      // ignore
    }
  }, []);

  const closeWalkthrough = () => {
    setWalkthroughOpen(false);
    try {
      localStorage.setItem(TOUR_STORAGE_KEY, '1');
    } catch {
      // ignore
    }
  };

  const activateModel = useCallback(async (model: LocalModelMetadata) => {
    try {
      const { metadata, weightsPayload } = await api.getLocalModelWeights(model.id);
      await localClassifier.loadSavedModel(metadata, weightsPayload as SerializedWeightsPayload);
      setActiveLocalModel(metadata);
    } catch {
      // ignore
    }
  }, []);

  const refreshAll = useCallback(async () => {
    try {
      const [h, s, z, t, e, sc, cp, smp, mdls] = await Promise.all([
        api.getHealth(),
        api.getSettings(),
        api.listZones(),
        api.listTools(),
        api.listEvents(80),
        api.listScans(),
        api.listCheckpoints(60),
        api.listSamples(),
        api.listLocalModels(),
      ]);
      setHealth(h);
      setSettings(s);
      setZones(z);
      setTools(t);
      setEvents(e);
      setScans(sc);
      setCheckpoints(cp);
      setSamples(smp);
      setLocalModels(mdls);
      setBootError(null);
      return mdls;
    } catch (err) {
      setBootError(err instanceof Error ? err.message : 'Failed to connect to Tool Buddy API');
      return [];
    }
  }, []);

  useEffect(() => {
    void (async () => {
      const mdls = await refreshAll();
      if (mdls.length > 0 && !localClassifier.isLoaded()) {
        await activateModel(mdls[0]);
      }
    })();
  }, [activateModel, refreshAll]);

  const selectTab = (tab: TabId) => {
    setActiveTab(tab);
    setMobileNavOpen(false);
  };

  const aiConnected =
    settings &&
    (((settings.providerMode === 'hybrid' || settings.providerMode === 'huggingface') &&
      settings.hfTokenSet) ||
      settings.providerMode === 'ollama' ||
      Boolean(activeLocalModel));

  const SidebarContent = (
    <div className="flex flex-col h-full justify-between p-4">
      <div className="space-y-6">
        <div className="flex items-center justify-between px-2 pt-1">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-2xl bg-[#161716] text-[#D8F738] flex items-center justify-center">
              <Wrench className="w-4 h-4" />
            </div>
            <div>
              <span className="font-display text-base font-extrabold tracking-tight text-[#161716] block leading-none">
                Tool Buddy
              </span>
              <span className="font-mono text-[10px] text-[#868B82]">spatial memory</span>
            </div>
          </div>
          <button
            onClick={() => setMobileNavOpen(false)}
            className="lg:hidden w-8 h-8 rounded-full bg-[#F5F5F2] flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="space-y-1">
          {PRIMARY_NAV.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            const badge =
              item.id === 'watch' && multiCam.cameras.length > 0
                ? `${multiCam.cameras.length} live`
                : item.id === 'diff' && checkpoints.length > 0
                  ? String(checkpoints.length)
                  : null;
            return (
              <button
                key={item.id}
                onClick={() => selectTab(item.id)}
                className={`w-full px-3.5 py-2.5 rounded-2xl text-xs font-semibold flex items-center justify-between gap-2 cursor-pointer transition ${
                  active
                    ? 'bg-[#161716] text-white shadow-sm'
                    : 'text-[#5A5E56] hover:text-[#161716] hover:bg-[#F5F5F2]'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className={`w-4 h-4 ${active ? 'text-[#D8F738]' : ''}`} />
                  {item.label}
                </span>
                {badge && (
                  <span
                    className={`font-mono text-[10px] px-2 py-0.5 rounded-full ${
                      active ? 'bg-white/15 text-[#D8F738]' : 'bg-[#ECEEE8] text-[#4A4E47]'
                    }`}
                  >
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="space-y-1 pt-4 border-t border-[#ECEEE8]">
        <button
          onClick={() => {
            setMobileNavOpen(false);
            setWalkthroughOpen(true);
          }}
          className="w-full px-3.5 py-2.5 rounded-2xl text-xs font-semibold text-[#5A5E56] hover:text-[#161716] hover:bg-[#F5F5F2] flex items-center gap-2.5 cursor-pointer transition"
        >
          <HelpCircle className="w-4 h-4" />
          App Guide
        </button>

        <button
          onClick={() => selectTab('settings')}
          className={`w-full px-3.5 py-2.5 rounded-2xl text-xs font-semibold flex items-center gap-2.5 cursor-pointer transition ${
            activeTab === 'settings'
              ? 'bg-[#161716] text-white'
              : 'text-[#5A5E56] hover:text-[#161716] hover:bg-[#F5F5F2]'
          }`}
        >
          <Settings className={`w-4 h-4 ${activeTab === 'settings' ? 'text-[#D8F738]' : ''}`} />
          Settings
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen p-3 sm:p-5 lg:p-6">
      <div className="max-w-[1440px] mx-auto flex gap-6">
        {/* Desktop Sidebar */}
        <aside className="hidden lg:block w-56 shrink-0">
          <div className="sticky top-6 h-[calc(100vh-3rem)] bg-white rounded-[28px] border border-[#E2E4DE] shadow-[0_6px_28px_rgba(22,23,22,0.04)] overflow-y-auto">
            {SidebarContent}
          </div>
        </aside>

        {/* Mobile Drawer */}
        {mobileNavOpen && (
          <div
            className="fixed inset-0 z-40 bg-[#161716]/40 backdrop-blur-xs lg:hidden"
            onClick={() => setMobileNavOpen(false)}
          >
            <div className="w-64 h-full bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
              {SidebarContent}
            </div>
          </div>
        )}

        {/* Focused Single-Task Stage */}
        <div className="flex-1 min-w-0 space-y-6">
          <header className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex items-center gap-3">
              <button
                onClick={() => setMobileNavOpen(true)}
                className="lg:hidden w-10 h-10 rounded-full bg-white border border-[#E2E4DE] flex items-center justify-center text-[#161716] cursor-pointer"
                aria-label="Open menu"
              >
                <Menu className="w-4 h-4" />
              </button>
              <div>
                <h1 className="font-display text-2xl sm:text-[26px] font-extrabold tracking-tight text-[#161716] leading-tight">
                  {TAB_TITLES[activeTab].title}
                </h1>
                <p className="text-xs text-[#6F736B] mt-0.5">{TAB_TITLES[activeTab].subtitle}</p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {settings && (
                <button
                  onClick={() => selectTab('settings')}
                  className={`flex items-center gap-2 px-3.5 py-2 rounded-full border text-xs font-semibold cursor-pointer transition ${
                    aiConnected
                      ? 'bg-[#E7F4E8] border-emerald-300 text-emerald-950'
                      : 'bg-[#FBF4DF] border-amber-300 text-amber-950'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      aiConnected ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'
                    }`}
                  />
                  <span>
                    {(settings.providerMode === 'hybrid' ||
                      settings.providerMode === 'huggingface') &&
                    settings.hfTokenSet
                      ? `HF · ${settings.hfModel.split('/').pop()}`
                      : settings.providerMode === 'ollama'
                        ? `Ollama · ${settings.ollamaModel}`
                        : activeLocalModel
                          ? `Local · ${activeLocalModel.name}`
                          : 'AI Offline · Setup'}
                  </span>
                </button>
              )}

              {activeTab !== 'ask' && (
                <button
                  onClick={() => selectTab('ask')}
                  title="Jump to Ask & Find"
                  className="w-10 h-10 rounded-full bg-white hover:bg-[#161716] hover:text-white border border-[#E2E4DE] flex items-center justify-center text-[#161716] cursor-pointer transition"
                >
                  <Search className="w-4 h-4" />
                </button>
              )}

              <button
                onClick={() => setWalkthroughOpen(true)}
                title="App Guide"
                className="w-10 h-10 rounded-full bg-white hover:bg-[#D8F738] border border-[#E2E4DE] flex items-center justify-center text-[#161716] cursor-pointer transition"
              >
                <HelpCircle className="w-4 h-4" />
              </button>
            </div>
          </header>

          {bootError && (
            <div className="rounded-2xl border border-rose-200 bg-[#FBEAE8] px-4 py-3 text-xs font-mono text-rose-900">
              API connection error: {bootError}
            </div>
          )}

          {settings && (
            <motion.main
              key={activeTab}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.16 }}
            >
              {activeTab === 'ask' && (
                <AskHome
                  settings={settings}
                  tools={tools}
                  events={events}
                  latestScan={scans[0] ?? null}
                  checkpoints={checkpoints}
                  cameraCount={multiCam.cameras.length}
                  onCaptureLiveFrame={multiCam.capturePrimarySnapshot}
                  onNavigate={selectTab}
                  onRefreshAll={async () => {
                    await refreshAll();
                  }}
                />
              )}

              {activeTab === 'watch' && (
                <WatchConsole
                  settings={settings}
                  zones={zones}
                  events={events}
                  cameras={multiCam.cameras}
                  availableDevices={multiCam.availableDevices}
                  cameraError={multiCam.globalError}
                  onConnectWebcam={multiCam.connectWebcam}
                  onAddNetworkCamera={multiCam.addNetworkCamera}
                  onAddPhotoFeed={multiCam.addPhotoFeed}
                  onRenameCamera={multiCam.renameCamera}
                  onDisconnectCamera={multiCam.disconnectCamera}
                  onRefreshAll={async () => {
                    await refreshAll();
                  }}
                />
              )}

              {activeTab === 'diff' && (
                <WorkspaceDiff
                  checkpoints={checkpoints}
                  onRefreshAll={async () => {
                    await refreshAll();
                  }}
                />
              )}

              {activeTab === 'scan' && (
                <WorkspaceScanner
                  settings={settings}
                  scans={scans}
                  zones={zones}
                  onRefreshAll={async () => {
                    await refreshAll();
                  }}
                />
              )}

              {activeTab === 'train' && (
                <TrainStudio
                  tools={tools}
                  zones={zones}
                  samples={samples}
                  localModels={localModels}
                  activeLocalModel={activeLocalModel}
                  onActivateModel={activateModel}
                  onRefreshAll={async () => {
                    await refreshAll();
                  }}
                />
              )}

              {activeTab === 'settings' && (
                <SettingsPanel
                  settings={settings}
                  health={health}
                  onSettingsUpdated={(next) => {
                    setSettings(next);
                    void refreshAll();
                  }}
                />
              )}
            </motion.main>
          )}
        </div>
      </div>

      <WalkthroughModal open={walkthroughOpen} onClose={closeWalkthrough} onJumpTo={selectTab} />
    </div>
  );
}

export default App;
