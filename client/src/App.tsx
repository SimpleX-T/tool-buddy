import React, { useCallback, useEffect, useState } from 'react';
import { motion } from 'motion/react';
import {
  Brain,
  Camera,
  Compass,
  Database,
  Settings,
  Wrench,
} from 'lucide-react';
import type {
  HealthStatus,
  LocalModelMetadata,
  PublicSettings,
  SightingEvent,
  ToolRecord,
  TrainingSample,
  WorkspaceScan,
  WorkspaceZone,
} from '@shared/types';
import { api } from './lib/api';
import { localClassifier, type SerializedWeightsPayload } from './lib/localTrainer';
import { RecallBar } from './components/RecallBar';
import { WatchConsole } from './components/WatchConsole';
import { WorkspaceScanner } from './components/WorkspaceScanner';
import { TrainStudio } from './components/TrainStudio';
import { ToolLedger } from './components/ToolLedger';
import { SettingsPanel } from './components/SettingsPanel';

type TabId = 'watch' | 'scan' | 'train' | 'ledger' | 'settings';

const NAV_TABS: Array<{ id: TabId; label: string; icon: React.FC<{ className?: string }> }> = [
  { id: 'watch', label: 'Watch Bench', icon: Camera },
  { id: 'scan', label: 'Workspace Scan', icon: Compass },
  { id: 'train', label: 'Train Local Model', icon: Brain },
  { id: 'ledger', label: 'Tool Ledger', icon: Wrench },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export function App() {
  const [activeTab, setActiveTab] = useState<TabId>('watch');
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [settings, setSettings] = useState<PublicSettings | null>(null);
  const [zones, setZones] = useState<WorkspaceZone[]>([]);
  const [tools, setTools] = useState<ToolRecord[]>([]);
  const [events, setEvents] = useState<SightingEvent[]>([]);
  const [scans, setScans] = useState<WorkspaceScan[]>([]);
  const [samples, setSamples] = useState<TrainingSample[]>([]);
  const [localModels, setLocalModels] = useState<LocalModelMetadata[]>([]);
  const [activeLocalModel, setActiveLocalModel] = useState<LocalModelMetadata | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);

  const activateModel = useCallback(async (model: LocalModelMetadata) => {
    try {
      const { metadata, weightsPayload } = await api.getLocalModelWeights(model.id);
      await localClassifier.loadSavedModel(metadata, weightsPayload as SerializedWeightsPayload);
      setActiveLocalModel(metadata);
    } catch {
      // ignore if weights corrupt
    }
  }, []);

  const refreshAll = useCallback(async () => {
    try {
      const [h, s, z, t, e, sc, smp, mdls] = await Promise.all([
        api.getHealth(),
        api.getSettings(),
        api.listZones(),
        api.listTools(),
        api.listEvents(80),
        api.listScans(),
        api.listSamples(),
        api.listLocalModels(),
      ]);
      setHealth(h);
      setSettings(s);
      setZones(z);
      setTools(t);
      setEvents(e);
      setScans(sc);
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

  return (
    <div className="min-h-screen flex flex-col">
      {/* Top Instrument Header */}
      <header className="sticky top-0 z-30 border-b border-[#2A3027] bg-[#111311]/90 backdrop-blur-md">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-amber-400 to-orange-600 flex items-center justify-center shadow-[0_0_20px_rgba(245,158,11,0.3)]">
              <Wrench className="w-5 h-5 text-[#111311]" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="font-display text-lg font-bold tracking-tight text-[#F3F1EA]">
                  TOOL BUDDY
                </h1>
                <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
                  v1.0
                </span>
              </div>
              <p className="text-[11px] text-[#8E9688] hidden sm:block">
                Spatial Workshop Memory · Online HF VLM + On-Device Local Training
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            {health && (
              <div className="hidden md:flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#191D17] border border-[#2C3229] font-mono text-[11px] text-[#A9B1A2]">
                <Database className="w-3.5 h-3.5 text-emerald-400" />
                {health.storageDriver === 'postgres' ? 'POSTGRES' : 'SQLITE'}
              </div>
            )}
            {settings && (
              <button
                onClick={() => setActiveTab('settings')}
                className="px-3 py-1.5 rounded-lg bg-[#1C201A] hover:bg-[#262C24] border border-[#343B31] font-mono text-[11px] text-amber-300 uppercase cursor-pointer transition"
              >
                MODE: {settings.providerMode}
              </button>
            )}
          </div>
        </div>

        {/* Navigation Strip */}
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 flex items-center gap-1 overflow-x-auto pb-2">
          {NAV_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`relative px-3.5 py-2 rounded-xl text-xs font-medium flex items-center gap-2 shrink-0 cursor-pointer transition ${
                  active
                    ? 'text-[#111311] font-bold'
                    : 'text-[#A9B1A2] hover:text-[#F3F1EA] hover:bg-[#1C201A]'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="active-nav-pill"
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                    className="absolute inset-0 rounded-xl bg-amber-500 -z-10"
                  />
                )}
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
                {tab.id === 'ledger' && tools.length > 0 && (
                  <span
                    className={`font-mono text-[10px] px-1.5 rounded ${
                      active ? 'bg-black/20 text-[#111311]' : 'bg-[#262B23] text-[#9CA396]'
                    }`}
                  >
                    {tools.length}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-5 space-y-5">
        {bootError && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-950/30 px-4 py-3 text-xs font-mono text-rose-300">
            API connection error: {bootError}
          </div>
        )}

        {/* Always-on "Where is my tool?" Recall Command Bar */}
        {settings && <RecallBar settings={settings} tools={tools} />}

        {/* Active View */}
        {settings && (
          <motion.div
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
                latestScan={scans[0] ?? null}
                activeLocalModel={activeLocalModel}
                onRefreshAll={async () => {
                  await refreshAll();
                }}
                onNavigate={setActiveTab}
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

            {activeTab === 'ledger' && (
              <ToolLedger
                tools={tools}
                events={events}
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
          </motion.div>
        )}
      </main>
    </div>
  );
}

export default App;
