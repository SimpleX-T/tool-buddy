import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  Cpu,
  Database,
  KeyRound,
  Loader2,
  Save,
  Server,
  Sliders,
  Sparkles,
  XCircle,
} from 'lucide-react';
import type { HealthStatus, ProviderMode, PublicSettings } from '@shared/types';
import { api } from '../lib/api';

interface SettingsPanelProps {
  settings: PublicSettings;
  health: HealthStatus | null;
  onSettingsUpdated: (next: PublicSettings) => void;
}

const HF_MODEL_PRESETS = [
  'Qwen/Qwen3.8-27B',
  'google/gemma-4-26B-A4B-it',
  'zai-org/GLM-5.3-Flash',
  'Qwen/Qwen3.5-9B',
  'google/gemma-3-27b-it',
];

const PROVIDER_CARDS: Array<{
  mode: ProviderMode;
  title: string;
  badge: string;
  desc: string;
  icon: React.FC<{ className?: string }>;
}> = [
  {
    mode: 'hybrid',
    title: 'Hybrid Smart Watch',
    badge: 'RECOMMENDED',
    desc: 'Local motion-settle detects when you put a tool down, then calls Hugging Face VLM once to log exact placement.',
    icon: Sparkles,
  },
  {
    mode: 'huggingface',
    title: 'Hugging Face Online VLM',
    badge: 'CLOUD VLM',
    desc: 'Continuously analyzes camera frames using your Hugging Face token via HF Inference Router.',
    icon: Cloud,
  },
  {
    mode: 'local-trained',
    title: 'Local Trained Model',
    badge: '100% OFFLINE',
    desc: 'Runs your custom on-device TF.js neural model trained on your own tools + calibrated zones.',
    icon: Cpu,
  },
  {
    mode: 'ollama',
    title: 'Local Ollama / llama.cpp',
    badge: 'SELF-HOSTED',
    desc: 'Connects to a local vision model like qwen2.5vl:3b or moondream running on your machine.',
    icon: Server,
  },
];

export const SettingsPanel: React.FC<SettingsPanelProps> = ({
  settings,
  health,
  onSettingsUpdated,
}) => {
  const [providerMode, setProviderMode] = useState<ProviderMode>(settings.providerMode);
  const [hfTokenInput, setHfTokenInput] = useState('');
  const [hfModel, setHfModel] = useState(settings.hfModel);
  const [ollamaUrl, setOllamaUrl] = useState(settings.ollamaUrl);
  const [ollamaModel, setOllamaModel] = useState(settings.ollamaModel);
  const [watchIntervalSec, setWatchIntervalSec] = useState(settings.watchIntervalSec);
  const [checkpointIntervalMin, setCheckpointIntervalMin] = useState(
    settings.checkpointIntervalMin || 10
  );
  const [motionThreshold, setMotionThreshold] = useState(settings.motionThreshold);
  const [settleDelayMs, setSettleDelayMs] = useState(settings.settleDelayMs);
  const [voiceReplyEnabled, setVoiceReplyEnabled] = useState(settings.voiceReplyEnabled);
  const [workspaceContext, setWorkspaceContext] = useState(settings.workspaceContext);

  const [saving, setSaving] = useState(false);
  const [savedToast, setSavedToast] = useState<string | null>(null);
  const [section, setSection] = useState<'ai' | 'watch' | 'storage'>('ai');

  const [hfTesting, setHfTesting] = useState(false);
  const [hfTestResult, setHfTestResult] = useState<{ ok: boolean; msg: string } | null>(null);
  const [liveHfModels, setLiveHfModels] = useState<Array<{ id: string; providerCount: number }>>(
    HF_MODEL_PRESETS.map((id) => ({ id, providerCount: 0 }))
  );

  useEffect(() => {
    void api
      .listHfVisionModels()
      .then((res) => {
        if (res.models?.length) setLiveHfModels(res.models.slice(0, 8));
      })
      .catch(() => {});
  }, []);

  const [ollamaTesting, setOllamaTesting] = useState(false);
  const [ollamaModels, setOllamaModels] = useState<string[]>([]);
  const [ollamaTestResult, setOllamaTestResult] = useState<{ ok: boolean; msg: string } | null>(
    null
  );

  useEffect(() => {
    setProviderMode(settings.providerMode);
    setHfModel(settings.hfModel);
    setOllamaUrl(settings.ollamaUrl);
    setOllamaModel(settings.ollamaModel);
    setWatchIntervalSec(settings.watchIntervalSec);
    setCheckpointIntervalMin(settings.checkpointIntervalMin || 10);
    setMotionThreshold(settings.motionThreshold);
    setSettleDelayMs(settings.settleDelayMs);
    setVoiceReplyEnabled(settings.voiceReplyEnabled);
    setWorkspaceContext(settings.workspaceContext);
  }, [settings]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedToast(null);
    try {
      const updated = await api.updateSettings({
        providerMode,
        hfToken: hfTokenInput.trim() ? hfTokenInput.trim() : undefined,
        hfModel,
        ollamaUrl,
        ollamaModel,
        watchIntervalSec,
        checkpointIntervalMin,
        motionThreshold,
        settleDelayMs,
        voiceReplyEnabled,
        workspaceContext,
      });
      setHfTokenInput('');
      onSettingsUpdated(updated);
      setSavedToast('Settings saved.');
    } finally {
      setSaving(false);
    }
  };

  const handleTestHf = async () => {
    setHfTesting(true);
    setHfTestResult(null);
    try {
      const res = await api.testHf(hfTokenInput.trim() || undefined, hfModel);
      if (res.warning) {
        setHfTestResult({ ok: false, msg: res.warning });
      } else {
        setHfTestResult({
          ok: true,
          msg: `Verified! Connected as ${res.user} and "${hfModel.split('/').pop()}" responded on HF Router.`,
        });
      }
    } catch (err) {
      setHfTestResult({ ok: false, msg: err instanceof Error ? err.message : 'Connection failed' });
    } finally {
      setHfTesting(false);
    }
  };

  const handleTestOllama = async () => {
    setOllamaTesting(true);
    setOllamaTestResult(null);
    try {
      const res = await api.testOllama(ollamaUrl);
      setOllamaModels(res.models);
      setOllamaTestResult({
        ok: true,
        msg: `Connected! Found ${res.models.length} local model${res.models.length === 1 ? '' : 's'}.`,
      });
      if (res.models.length > 0 && !res.models.includes(ollamaModel)) {
        const visionPick =
          res.models.find((m) => /vl|vision|llava|moondream|gemma3|minicpm/i.test(m)) ??
          res.models[0];
        setOllamaModel(visionPick);
      }
    } catch (err) {
      setOllamaTestResult({
        ok: false,
        msg: err instanceof Error ? err.message : 'Connection failed',
      });
    } finally {
      setOllamaTesting(false);
    }
  };

  return (
    <form onSubmit={handleSave} className="space-y-5 max-w-4xl">
      {/* Focused 3-Tab Settings Switch */}
      <div className="inline-flex items-center bg-white rounded-full p-1 border border-[#E2E4DE]">
        {[
          { id: 'ai' as const, label: 'AI Provider' },
          { id: 'watch' as const, label: 'Watch & Diff' },
          { id: 'storage' as const, label: 'Database' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSection(t.id)}
            className={`px-4 py-1.5 rounded-full text-xs font-bold cursor-pointer transition ${
              section === t.id ? 'bg-[#161716] text-white' : 'text-[#6F736B] hover:text-[#161716]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Storage Card */}
      {section === 'storage' && (
      <div className="bento-obsidian p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-2xl bg-[#D8F738] text-[#161716] flex items-center justify-center shrink-0">
            <Database className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-bold">
              Storage Engine:{' '}
              {health?.storageDriver === 'postgres'
                ? 'Render PostgreSQL (DATABASE_URL)'
                : 'Local SQLite (data/tool-buddy.db)'}
            </h3>
            <p className="text-xs text-white/65 mt-0.5">
              Snapshots, workspace scans, diff checkpoints, and local neural weights persist cleanly in
              your database.
            </p>
          </div>
        </div>
        {health && (
          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
            <span className="px-3 py-1 rounded-full bg-white/10 text-white">
              {health.scanCount} scans
            </span>
            <span className="px-3 py-1 rounded-full bg-white/10 text-white">
              {health.checkpointCount} diffs
            </span>
            <span className="px-3 py-1 rounded-full bg-white/10 text-[#D8F738]">
              {health.localModelCount} local models
            </span>
          </div>
        )}
      </div>
      )}

      {/* Mode Switcher */}
      {section === 'ai' && (
      <>
      <div className="bento-card p-5 space-y-3">
        <h2 className="text-base font-extrabold text-[#161716]">Vision &amp; Recall Engine</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {PROVIDER_CARDS.map((card) => {
            const Icon = card.icon;
            const selected = providerMode === card.mode;
            return (
              <button
                key={card.mode}
                type="button"
                onClick={() => setProviderMode(card.mode)}
                className={`text-left p-4 rounded-2xl border transition cursor-pointer ${
                  selected
                    ? 'bg-[#161716] text-white border-[#161716] shadow-md'
                    : 'bg-[#FAFAF8] text-[#161716] border-[#E4E6E0] hover:border-[#161716]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Icon className={`w-4 h-4 ${selected ? 'text-[#D8F738]' : 'text-[#6F736B]'}`} />
                    <span className="text-sm font-bold">{card.title}</span>
                  </div>
                  <span
                    className={`font-mono text-[10px] px-2 py-0.5 rounded-full font-bold ${
                      selected ? 'bg-[#D8F738] text-[#161716]' : 'bg-[#ECEEE8] text-[#5A5E56]'
                    }`}
                  >
                    {card.badge}
                  </span>
                </div>
                <p
                  className={`text-xs mt-2 leading-relaxed ${
                    selected ? 'text-white/75' : 'text-[#6F736B]'
                  }`}
                >
                  {card.desc}
                </p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Hugging Face Config */}
      {(providerMode === 'hybrid' || providerMode === 'huggingface') && (
      <div className="bento-card p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-[#161716]" />
            <h2 className="text-base font-extrabold text-[#161716]">Hugging Face Online VLM</h2>
          </div>
          {settings.hfTokenSet && (
            <span className="font-mono text-[11px] px-3 py-1 rounded-full bg-[#E7F4E8] text-emerald-900 font-semibold">
              Saved ({settings.hfTokenPreview})
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block font-mono text-[10px] uppercase tracking-wider text-[#6F736B] mb-1">
              Hugging Face Token (hf_...)
            </label>
            <div className="flex gap-2">
              <input
                type="password"
                value={hfTokenInput}
                onChange={(e) => setHfTokenInput(e.target.value)}
                placeholder={
                  settings.hfTokenSet
                    ? 'Leave blank to keep saved token'
                    : 'Paste your hf_... token'
                }
                className="flex-1 bg-[#F5F5F2] border border-[#E2E4DE] focus:border-[#161716] focus:bg-white rounded-xl px-3 py-2 text-xs focus:outline-none"
              />
              <button
                type="button"
                onClick={handleTestHf}
                disabled={hfTesting}
                className="px-4 py-2 rounded-full bg-[#161716] hover:bg-[#2B2D2B] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                {hfTesting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Test
              </button>
            </div>
            {hfTestResult && (
              <p
                className={`mt-1.5 text-xs font-medium flex items-center gap-1.5 ${
                  hfTestResult.ok ? 'text-emerald-700' : 'text-rose-600'
                }`}
              >
                {hfTestResult.ok ? (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                ) : (
                  <XCircle className="w-3.5 h-3.5" />
                )}
                {hfTestResult.msg}
              </p>
            )}
          </div>

          <div>
            <label className="block font-mono text-[10px] uppercase tracking-wider text-[#6F736B] mb-1">
              Vision Model ID
            </label>
            <input
              value={hfModel}
              onChange={(e) => setHfModel(e.target.value)}
              className="w-full bg-[#F5F5F2] border border-[#E2E4DE] focus:border-[#161716] focus:bg-white rounded-xl px-3 py-2 text-xs font-mono focus:outline-none"
            />
            <div className="flex flex-wrap gap-1.5 mt-2">
              {liveHfModels.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setHfModel(m.id)}
                  className={`font-mono text-[10px] px-2.5 py-0.5 rounded-full cursor-pointer transition ${
                    hfModel === m.id
                      ? 'bg-[#161716] text-[#D8F738]'
                      : 'bg-[#F5F5F2] hover:bg-[#161716] hover:text-white text-[#5A5E56]'
                  }`}
                >
                  {m.id.split('/')[1] || m.id}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
      )}

      {/* Ollama Local Server */}
      {providerMode === 'ollama' && (
      <div className="bento-card p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Server className="w-4 h-4 text-[#161716]" />
          <h2 className="text-base font-extrabold text-[#161716]">Local Ollama / llama.cpp</h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block font-mono text-[10px] uppercase tracking-wider text-[#6F736B] mb-1">
              Server URL
            </label>
            <div className="flex gap-2">
              <input
                value={ollamaUrl}
                onChange={(e) => setOllamaUrl(e.target.value)}
                placeholder="http://localhost:11434"
                className="flex-1 bg-[#F5F5F2] border border-[#E2E4DE] focus:border-[#161716] focus:bg-white rounded-xl px-3 py-2 text-xs font-mono focus:outline-none"
              />
              <button
                type="button"
                onClick={handleTestOllama}
                disabled={ollamaTesting}
                className="px-4 py-2 rounded-full bg-[#F5F5F2] hover:bg-[#161716] hover:text-white text-[#161716] text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0 transition"
              >
                {ollamaTesting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Detect
              </button>
            </div>
            {ollamaTestResult && (
              <p
                className={`mt-1.5 text-xs font-medium flex items-center gap-1.5 ${
                  ollamaTestResult.ok ? 'text-emerald-700' : 'text-rose-600'
                }`}
              >
                {ollamaTestResult.ok ? (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                ) : (
                  <XCircle className="w-3.5 h-3.5" />
                )}
                {ollamaTestResult.msg}
              </p>
            )}
          </div>

          <div>
            <label className="block font-mono text-[10px] uppercase tracking-wider text-[#6F736B] mb-1">
              Model Tag
            </label>
            {ollamaModels.length > 0 ? (
              <select
                value={ollamaModel}
                onChange={(e) => setOllamaModel(e.target.value)}
                className="w-full bg-[#F5F5F2] border border-[#E2E4DE] rounded-xl px-3 py-2 text-xs font-mono"
              >
                {ollamaModels.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            ) : (
              <input
                value={ollamaModel}
                onChange={(e) => setOllamaModel(e.target.value)}
                className="w-full bg-[#F5F5F2] border border-[#E2E4DE] focus:border-[#161716] focus:bg-white rounded-xl px-3 py-2 text-xs font-mono focus:outline-none"
              />
            )}
          </div>
        </div>
      </div>
      )}
      </>
      )}

      {/* Watch & Diff Interval Tuning */}
      {section === 'watch' && (
      <div className="bento-card p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Sliders className="w-4 h-4 text-[#161716]" />
          <h2 className="text-base font-extrabold text-[#161716]">
            Watch Sensitivity, Diff Intervals &amp; Context
          </h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label className="block font-mono text-[10px] uppercase text-[#6F736B] mb-1">
              Motion Sensitivity: {motionThreshold}
            </label>
            <input
              type="range"
              min={6}
              max={45}
              value={motionThreshold}
              onChange={(e) => setMotionThreshold(Number(e.target.value))}
              className="w-full accent-[#161716]"
            />
          </div>

          <div>
            <label className="block font-mono text-[10px] uppercase text-[#6F736B] mb-1">
              Settle Delay: {(settleDelayMs / 1000).toFixed(1)}s
            </label>
            <input
              type="range"
              min={600}
              max={4000}
              step={200}
              value={settleDelayMs}
              onChange={(e) => setSettleDelayMs(Number(e.target.value))}
              className="w-full accent-[#161716]"
            />
          </div>

          <div>
            <label className="block font-mono text-[10px] uppercase text-[#6F736B] mb-1">
              Poll Interval: {watchIntervalSec}s
            </label>
            <input
              type="range"
              min={3}
              max={30}
              value={watchIntervalSec}
              onChange={(e) => setWatchIntervalSec(Number(e.target.value))}
              className="w-full accent-[#161716]"
            />
          </div>

          <div>
            <label className="block font-mono text-[10px] uppercase text-[#6F736B] mb-1">
              Diff Checkpoint: every {checkpointIntervalMin}m
            </label>
            <input
              type="range"
              min={1}
              max={60}
              value={checkpointIntervalMin}
              onChange={(e) => setCheckpointIntervalMin(Number(e.target.value))}
              className="w-full accent-[#161716]"
            />
          </div>
        </div>

        <div>
          <label className="block font-mono text-[10px] uppercase tracking-wider text-[#6F736B] mb-1">
            Workspace Spatial Notes
          </label>
          <textarea
            rows={3}
            value={workspaceContext}
            onChange={(e) => setWorkspaceContext(e.target.value)}
            className="w-full bg-[#F5F5F2] border border-[#E2E4DE] focus:border-[#161716] focus:bg-white rounded-2xl px-3.5 py-2.5 text-xs text-[#161716] focus:outline-none"
          />
        </div>

        <label className="flex items-center gap-2 text-xs text-[#3D403A] cursor-pointer">
          <input
            type="checkbox"
            checked={voiceReplyEnabled}
            onChange={(e) => setVoiceReplyEnabled(e.target.checked)}
            className="accent-[#161716]"
          />
          Read recall answers aloud automatically (hands-free mode)
        </label>
      </div>
      )}

      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={saving}
          className="px-6 py-2.5 rounded-full bg-[#161716] hover:bg-[#2B2D2B] disabled:opacity-45 text-white font-bold text-xs flex items-center gap-2 cursor-pointer transition"
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4 text-[#D8F738]" />}
          Save Settings
        </button>
        {savedToast && (
          <span className="text-xs text-emerald-700 font-semibold flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4" />
            {savedToast}
          </span>
        )}
      </div>
    </form>
  );
};
