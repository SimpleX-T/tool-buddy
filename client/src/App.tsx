import React, { useCallback, useEffect, useState } from 'react';
import { motion } from 'motion/react';
import {
  Brain,
  Camera,
  Compass,
  Database,
  GitCompareArrows,
  HelpCircle,
  Menu,
  Plus,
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
import { RecallBar } from './components/RecallBar';
import { WatchConsole } from './components/WatchConsole';
import { WorkspaceDiff } from './components/WorkspaceDiff';
import { WorkspaceScanner } from './components/WorkspaceScanner';
import { TrainStudio } from './components/TrainStudio';
import { ToolLedger } from './components/ToolLedger';
import { SettingsPanel } from './components/SettingsPanel';
import { WalkthroughModal } from './components/WalkthroughModal';

type TabId = 'watch' | 'diff' | 'scan' | 'ledger' | 'train' | 'settings';

const PRIMARY_NAV: Array<{ id: TabId; label: string; icon: React.FC<{ className?: string }> }> = [
  { id: 'watch', label: 'Watch Bench', icon: Camera },
  { id: 'diff', label: 'Workspace Diff', icon: GitCompareArrows },
  { id: 'scan', label: 'Workspace Scan', icon: Compass },
  { id: 'ledger', label: 'Tool Ledger', icon: Wrench },
  { id: 'train', label: 'Train Local AI', icon: Brain },
];

const TAB_TITLES: Record<TabId, { title: string; subtitle: string }> = {
  watch: {
    title: 'Workshop Overview',
    subtitle: 'Multi-camera live monitoring & instant placement tracking',
  },
  diff: {
    title: 'Workspace Diff',
    subtitle: 'Git-style visual & tool movement diff across time intervals',
  },
  scan: {
    title: 'Pre-Work Room Scan',
    subtitle: 'Map your room landmarks & polygon zones before starting work',
  },
  ledger: {
    title: 'Tool Ledger',
    subtitle: 'Every tracked tool with last-known spot & visual snapshot proof',
  },
  train: {
    title: 'Local Model Studio',
    subtitle: 'Train an offline neural model on your own tools and workspace',
  },
  settings: {
    title: 'Settings & Models',
    subtitle: 'Hugging Face token, Ollama server, diff intervals & storage',
  },
};

const TOUR_STORAGE_KEY = 'tool-buddy-tour-seen-v1';

export function App() {
  const [activeTab, setActiveTab] = useState<TabId>('watch');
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

  // Show interactive walkthrough automatically on first visit
  useEffect(() => {
    try {
      if (!localStorage.getItem(TOUR_STORAGE_KEY)) {
        setWalkthroughOpen(true);
      }
    } catch {
      // ignore storage restrictions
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

  const SidebarContent = (
    <div className="flex flex-col h-full justify-between p-4">
      <div className="space-y-6">
        {/* Brand Mark */}
        <div className="flex items-center justify-between px-2 pt-1">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-2xl bg-[#161716] text-[#D8F738] flex items-center justify-center shadow-sm">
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

        {/* Main Nav Pills (Signature iDraft Rail) */}
        <nav className="space-y-1">
          {PRIMARY_NAV.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            const count =
              item.id === 'ledger'
                ? tools.length
                : item.id === 'diff'
                  ? checkpoints.length
                  : null;
            return (
              <button
                key={item.id}
                onClick={() => selectTab(item.id)}
                className={`relative w-full px-3.5 py-2.5 rounded-2xl text-xs font-semibold flex items-center justify-between gap-2 cursor-pointer transition ${
                  active
                    ? 'bg-[#161716] text-white shadow-sm'
                    : 'text-[#5A5E56] hover:text-[#161716] hover:bg-[#F5F5F2]'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className={`w-4 h-4 ${active ? 'text-[#D8F738]' : ''}`} />
                  {item.label}
                </span>
                {count !== null && count > 0 && (
                  <span
                    className={`font-mono text-[10px] px-2 py-0.5 rounded-full ${
                      active ? 'bg-white/15 text-[#D8F738]' : 'bg-[#ECEEE8] text-[#4A4E47]'
                    }`}
                  >
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Connected Cameras Section (iDraft Integrations Style) */}
        <div className="pt-4 border-t border-[#ECEEE8] space-y-2 px-1">
          <div className="flex items-center justify-between px-1">
            <span className="font-mono text-[10px] uppercase tracking-wider text-[#868B82] font-semibold">
              Cameras
            </span>
            <span className="font-mono text-[10px] text-[#6F736B]">{multiCam.cameras.length}</span>
          </div>

          {multiCam.cameras.length === 0 ? (
            <button
              onClick={() => {
                selectTab('watch');
                void multiCam.connectWebcam();
              }}
              className="w-full px-3 py-2 rounded-2xl border border-dashed border-[#CFD3CA] hover:border-[#161716] text-[11px] font-semibold text-[#5A5E56] hover:text-[#161716] flex items-center gap-2 cursor-pointer transition"
            >
              <Plus className="w-3.5 h-3.5" />
              Connect camera
            </button>
          ) : (
            <div className="space-y-1.5">
              {multiCam.cameras.map((c) => (
                <button
                  key={c.id}
                  onClick={() => selectTab('watch')}
                  className="w-full px-2.5 py-1.5 rounded-xl bg-[#F7F7F4] hover:bg-[#ECEEE8] flex items-center gap-2 text-left cursor-pointer transition"
                >
                  <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                  <span className="text-[11px] font-medium text-[#161716] truncate">{c.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Bottom System Rail */}
      <div className="space-y-1.5 pt-4 border-t border-[#ECEEE8]">
        <button
          onClick={() => {
            setMobileNavOpen(false);
            setWalkthroughOpen(true);
          }}
          className="w-full px-3.5 py-2.5 rounded-2xl text-xs font-semibold text-[#5A5E56] hover:text-[#161716] hover:bg-[#F5F5F2] flex items-center gap-2.5 cursor-pointer transition"
        >
          <HelpCircle className="w-4 h-4" />
          App Walkthrough
        </button>

        <button
          onClick={() => selectTab('settings')}
          className={`w-full px-3.5 py-2.5 rounded-2xl text-xs font-semibold flex items-center justify-between gap-2 cursor-pointer transition ${
            activeTab === 'settings'
              ? 'bg-[#161716] text-white'
              : 'text-[#5A5E56] hover:text-[#161716] hover:bg-[#F5F5F2]'
          }`}
        >
          <span className="flex items-center gap-2.5">
            <Settings className={`w-4 h-4 ${activeTab === 'settings' ? 'text-[#D8F738]' : ''}`} />
            Settings
          </span>
          {settings && (
            <span
              className={`font-mono text-[9px] uppercase px-1.5 py-0.5 rounded-full ${
                activeTab === 'settings' ? 'bg-white/15 text-[#D8F738]' : 'bg-[#ECEEE8] text-[#5A5E56]'
              }`}
            >
              {settings.providerMode === 'local-trained' ? 'LOCAL' : settings.providerMode}
            </span>
          )}
        </button>

        {health && (
          <div className="px-3 py-1.5 flex items-center gap-1.5 font-mono text-[10px] text-[#868B82]">
            <Database className="w-3 h-3 text-emerald-600" />
            <span>{health.storageDriver === 'postgres' ? 'Render Postgres' : 'Local SQLite'}</span>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen p-3 sm:p-5 lg:p-6">
      <div className="max-w-[1480px] mx-auto flex gap-5">
        {/* Desktop Floating Sidebar Rail */}
        <aside className="hidden lg:block w-60 shrink-0">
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
            <div
              className="w-68 h-full bg-white shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              {SidebarContent}
            </div>
          </div>
        )}

        {/* Main Content Workspace */}
        <div className="flex-1 min-w-0 space-y-5">
          {/* Top Header Bar */}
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
                  title="AI connection status — click to configure"
                  className={`hidden sm:flex items-center gap-2 px-3.5 py-2 rounded-full border text-xs font-semibold cursor-pointer transition ${
                    (settings.providerMode === 'hybrid' ||
                      settings.providerMode === 'huggingface') &&
                    settings.hfTokenSet
                      ? 'bg-[#E7F4E8] border-emerald-300 text-emerald-950'
                      : settings.providerMode === 'ollama'
                        ? 'bg-[#E8F1FD] border-sky-300 text-sky-950'
                        : activeLocalModel
                          ? 'bg-[#F8FCE0] border-[#D4E965] text-[#161716]'
                          : 'bg-[#FBF4DF] border-amber-300 text-amber-950'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      ((settings.providerMode === 'hybrid' ||
                        settings.providerMode === 'huggingface') &&
                        settings.hfTokenSet) ||
                      settings.providerMode === 'ollama' ||
                      activeLocalModel
                        ? 'bg-emerald-500 animate-pulse'
                        : 'bg-amber-500'
                    }`}
                  />
                  <span>
                    {(settings.providerMode === 'hybrid' ||
                      settings.providerMode === 'huggingface') &&
                    settings.hfTokenSet
                      ? `AI: HF · ${settings.hfModel.split('/').pop()}`
                      : settings.providerMode === 'ollama'
                        ? `AI: Ollama · ${settings.ollamaModel}`
                        : activeLocalModel
                          ? `AI: Local · ${activeLocalModel.name}`
                          : 'AI Offline · Add HF Token'}
                  </span>
                </button>
              )}

              <button
                onClick={() => selectTab('scan')}
                className="px-4 py-2.5 rounded-full bg-[#161716] hover:bg-[#2B2D2B] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer transition shadow-sm"
              >
                <Plus className="w-3.5 h-3.5 text-[#D8F738]" />
                Scan Room
              </button>
              <button
                onClick={() => setWalkthroughOpen(true)}
                title="How Tool Buddy works"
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

          {/* Always-on Instant Recall Command Bar */}
          {settings && (
            <RecallBar
              settings={settings}
              tools={tools}
              hasLiveCamera={multiCam.cameras.length > 0}
              onCaptureLiveFrame={multiCam.capturePrimarySnapshot}
              onOpenSettings={() => selectTab('settings')}
            />
          )}

          {/* Active Workspace View */}
          {settings && (
            <motion.main
              key={activeTab}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18 }}
            >
              {activeTab === 'watch' && (
                <WatchConsole
                  settings={settings}
                  zones={zones}
                  tools={tools}
                  events={events}
                  checkpoints={checkpoints}
                  latestScan={scans[0] ?? null}
                  activeLocalModel={activeLocalModel}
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
                  onNavigate={selectTab}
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

              {activeTab === 'ledger' && (
                <ToolLedger
                  tools={tools}
                  events={events}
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

      {/* Interactive First-Time & On-Demand App Walkthrough */}
      <WalkthroughModal open={walkthroughOpen} onClose={closeWalkthrough} onJumpTo={selectTab} />
    </div>
  );
}

export default App;
