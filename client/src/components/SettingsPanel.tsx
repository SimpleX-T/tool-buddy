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
  'Qwen/Qwen2.5-VL-7B-Instruct',
  'Qwen/Qwen2.5-VL-72B-Instruct',
  'meta-llama/Llama-3.2-11B-Vision-Instruct',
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
    desc: 'Local motion-settle detects when you set a tool down, then calls Hugging Face VLM once to describe exact placement.',
    icon: Sparkles,
  },
  {
    mode: 'huggingface',
    title: 'Hugging Face Online VLM',
    badge: 'CLOUD VLM',
    desc: 'Continuously analyzes frames using your Hugging Face token via HF Inference Router.',
    icon: Cloud,
  },
  {
    mode: 'local-trained',
    title: 'Local Trained Model',
    badge: '100% OFFLINE',
    desc: 'Runs your custom TF.js neural model trained on your own tools + calibrated Workspace Zones.',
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
  const [motionThreshold, setMotionThreshold] = useState(settings.motionThreshold);
  const [settleDelayMs, setSettleDelayMs] = useState(settings.settleDelayMs);
  const [voiceReplyEnabled, setVoiceReplyEnabled] = useState(settings.voiceReplyEnabled);
  const [workspaceContext, setWorkspaceContext] = useState(settings.workspaceContext);

  const [saving, setSaving] = useState(false);
  const [savedToast, setSavedToast] = useState<string | null>(null);

  const [hfTesting, setHfTesting] = useState(false);
  const [hfTestResult, setHfTestResult] = useState<{ ok: boolean; msg: string } | null>(null);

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
        motionThreshold,
        settleDelayMs,
        voiceReplyEnabled,
        workspaceContext,
      });
      setHfTokenInput('');
      onSettingsUpdated(updated);
      setSavedToast('Settings saved to database.');
    } finally {
      setSaving(false);
    }
  };

  const handleTestHf = async () => {
    setHfTesting(true);
    setHfTestResult(null);
    try {
      const res = await api.testHf(hfTokenInput.trim() || undefined);
      setHfTestResult({ ok: true, msg: `Connected to Hugging Face as ${res.user}` });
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
    <form onSubmit={handleSave} className="space-y-5 max-w-5xl">
      {/* Storage & Render Status Banner */}
      <div className="instrument-card rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
            <Database className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-display text-sm font-bold text-[#F3F1EA]">
              Storage Engine:{' '}
              {health?.storageDriver === 'postgres'
                ? 'Render PostgreSQL (DATABASE_URL)'
                : 'Local SQLite (data/tool-buddy.db)'}
            </h3>
            <p className="text-xs text-[#9CA396]">
              All snapshots, workspace scans, tool history, and trained local model weights persist in
              the database (stateless-ready for Render).
            </p>
          </div>
        </div>
        {health && (
          <div className="flex items-center gap-2 font-mono text-[11px] text-[#C8CBC2]">
            <span className="px-2.5 py-1 rounded-lg bg-[#151814] border border-[#2C3229]">
              {health.scanCount} scans
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-[#151814] border border-[#2C3229]">
              {health.toolCount} tools
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-[#151814] border border-[#2C3229]">
              {health.localModelCount} local models
            </span>
          </div>
        )}
      </div>

      {/* Mode Switcher */}
      <div className="instrument-card rounded-2xl p-5 space-y-3">
        <h2 className="font-display text-base font-bold text-[#F3F1EA]">Active Vision & Recall Mode</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {PROVIDER_CARDS.map((card) => {
            const Icon = card.icon;
            const selected = providerMode === card.mode;
            return (
              <button
                key={card.mode}
                type="button"
                onClick={() => setProviderMode(card.mode)}
                className={`text-left p-4 rounded-xl border transition cursor-pointer ${
                  selected
                    ? 'bg-amber-500/12 border-amber-500/60 shadow-[0_0_24px_rgba(245,158,11,0.12)]'
                    : 'bg-[#141713] border-[#2C3229] hover:border-[#3D4639]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Icon className={`w-4 h-4 ${selected ? 'text-amber-400' : 'text-[#8E9688]'}`} />
                    <span className="font-display text-sm font-semibold text-[#F3F1EA]">
                      {card.title}
                    </span>
                  </div>
                  <span
                    className={`font-mono text-[10px] px-1.5 py-0.5 rounded ${
                      selected
                        ? 'bg-amber-500 text-[#111311] font-bold'
                        : 'bg-[#222620] text-[#9CA396]'
                    }`}
                  >
                    {card.badge}
                  </span>
                </div>
                <p className="text-xs text-[#9CA396] mt-2 leading-relaxed">{card.desc}</p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Hugging Face Online VLM Config */}
      <div className="instrument-card rounded-2xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-amber-400" />
            <h2 className="font-display text-base font-bold text-[#F3F1EA]">
              Hugging Face Online VLM
            </h2>
          </div>
          {settings.hfTokenSet && (
            <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
              Token saved ({settings.hfTokenPreview})
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block font-mono text-[11px] uppercase text-[#8E9688] mb-1">
              Hugging Face Access Token (hf_...)
            </label>
            <div className="flex gap-2">
              <input
                type="password"
                value={hfTokenInput}
                onChange={(e) => setHfTokenInput(e.target.value)}
                placeholder={
                  settings.hfTokenSet
                    ? 'Leave blank to keep saved token, or paste new hf_...'
                    : 'Paste your hf_... token'
                }
                className="flex-1 bg-[#131612] border border-[#30362D] rounded-xl px-3 py-2 text-xs text-[#F3F1EA] focus:outline-none focus:border-amber-500"
              />
              <button
                type="button"
                onClick={handleTestHf}
                disabled={hfTesting}
                className="px-3 py-2 rounded-xl bg-[#222620] hover:bg-[#2C3229] border border-[#343B31] text-xs font-medium text-[#F3F1EA] flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                {hfTesting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Test Token
              </button>
            </div>
            {hfTestResult && (
              <p
                className={`mt-1.5 text-xs flex items-center gap-1.5 ${
                  hfTestResult.ok ? 'text-emerald-400' : 'text-rose-400'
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
            <label className="block font-mono text-[11px] uppercase text-[#8E9688] mb-1">
              Hugging Face Vision Model ID
            </label>
            <input
              value={hfModel}
              onChange={(e) => setHfModel(e.target.value)}
              className="w-full bg-[#131612] border border-[#30362D] rounded-xl px-3 py-2 text-xs text-[#F3F1EA] font-mono focus:outline-none focus:border-amber-500"
            />
            <div className="flex flex-wrap gap-1.5 mt-1.5">
              {HF_MODEL_PRESETS.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setHfModel(m)}
                  className="font-mono text-[10px] px-2 py-0.5 rounded bg-[#1D211B] hover:bg-[#2A3027] border border-[#2F352C] text-[#A9B1A2] hover:text-amber-300 cursor-pointer"
                >
                  {m.split('/')[1]}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Local Ollama / llama.cpp Server */}
      <div className="instrument-card rounded-2xl p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Server className="w-4 h-4 text-amber-400" />
          <h2 className="font-display text-base font-bold text-[#F3F1EA]">
            Local Ollama / OpenAI-Compatible VLM
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block font-mono text-[11px] uppercase text-[#8E9688] mb-1">
              Server URL
            </label>
            <div className="flex gap-2">
              <input
                value={ollamaUrl}
                onChange={(e) => setOllamaUrl(e.target.value)}
                placeholder="http://localhost:11434"
                className="flex-1 bg-[#131612] border border-[#30362D] rounded-xl px-3 py-2 text-xs font-mono text-[#F3F1EA] focus:outline-none focus:border-amber-500"
              />
              <button
                type="button"
                onClick={handleTestOllama}
                disabled={ollamaTesting}
                className="px-3 py-2 rounded-xl bg-[#222620] hover:bg-[#2C3229] border border-[#343B31] text-xs font-medium text-[#F3F1EA] flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                {ollamaTesting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Detect Models
              </button>
            </div>
            {ollamaTestResult && (
              <p
                className={`mt-1.5 text-xs flex items-center gap-1.5 ${
                  ollamaTestResult.ok ? 'text-emerald-400' : 'text-rose-400'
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
            <label className="block font-mono text-[11px] uppercase text-[#8E9688] mb-1">
              Local VLM Model Tag
            </label>
            {ollamaModels.length > 0 ? (
              <select
                value={ollamaModel}
                onChange={(e) => setOllamaModel(e.target.value)}
                className="w-full bg-[#131612] border border-[#30362D] rounded-xl px-3 py-2 text-xs font-mono text-[#F3F1EA]"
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
                placeholder="qwen2.5vl:3b or moondream"
                className="w-full bg-[#131612] border border-[#30362D] rounded-xl px-3 py-2 text-xs font-mono text-[#F3F1EA] focus:outline-none focus:border-amber-500"
              />
            )}
          </div>
        </div>
      </div>

      {/* Motion & Spatial Context Tuning */}
      <div className="instrument-card rounded-2xl p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Sliders className="w-4 h-4 text-amber-400" />
          <h2 className="font-display text-base font-bold text-[#F3F1EA]">
            Watch Sensitivity & Workspace Notes
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block font-mono text-[11px] uppercase text-[#8E9688] mb-1">
              Motion Sensitivity: {motionThreshold}
            </label>
            <input
              type="range"
              min={6}
              max={45}
              value={motionThreshold}
              onChange={(e) => setMotionThreshold(Number(e.target.value))}
              className="w-full accent-amber-500"
            />
            <span className="text-[10px] text-[#7E8778]">Lower = triggers on smaller hand movements</span>
          </div>

          <div>
            <label className="block font-mono text-[11px] uppercase text-[#8E9688] mb-1">
              Settle Delay: {(settleDelayMs / 1000).toFixed(1)}s
            </label>
            <input
              type="range"
              min={600}
              max={4000}
              step={200}
              value={settleDelayMs}
              onChange={(e) => setSettleDelayMs(Number(e.target.value))}
              className="w-full accent-amber-500"
            />
            <span className="text-[10px] text-[#7E8778]">Wait time after hand leaves before scanning</span>
          </div>

          <div>
            <label className="block font-mono text-[11px] uppercase text-[#8E9688] mb-1">
              Poll Interval: {watchIntervalSec}s
            </label>
            <input
              type="range"
              min={3}
              max={30}
              value={watchIntervalSec}
              onChange={(e) => setWatchIntervalSec(Number(e.target.value))}
              className="w-full accent-amber-500"
            />
            <span className="text-[10px] text-[#7E8778]">Used in continuous HF / Ollama modes</span>
          </div>
        </div>

        <div>
          <label className="block font-mono text-[11px] uppercase text-[#8E9688] mb-1">
            Workspace Context Description (auto-updated when you run Workspace Scan)
          </label>
          <textarea
            rows={3}
            value={workspaceContext}
            onChange={(e) => setWorkspaceContext(e.target.value)}
            className="w-full bg-[#131612] border border-[#30362D] rounded-xl px-3 py-2 text-xs text-[#F3F1EA] focus:outline-none focus:border-amber-500"
          />
        </div>

        <label className="flex items-center gap-2 text-xs text-[#D2D5CC] cursor-pointer">
          <input
            type="checkbox"
            checked={voiceReplyEnabled}
            onChange={(e) => setVoiceReplyEnabled(e.target.checked)}
            className="accent-amber-500"
          />
          Speak recall answers aloud automatically (hands-free mode)
        </label>
      </div>

      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={saving}
          className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-[#111311] font-display font-bold text-sm flex items-center gap-2 cursor-pointer transition"
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
          Save Settings
        </button>
        {savedToast && (
          <span className="text-xs text-emerald-400 font-mono flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4" />
            {savedToast}
          </span>
        )}
      </div>
    </form>
  );
};
