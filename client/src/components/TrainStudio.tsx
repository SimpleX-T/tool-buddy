import React, { useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  Brain,
  Camera,
  CheckCircle2,
  Download,
  FlaskConical,
  ImageUp,
  Layers,
  Loader2,
  Play,
  Plus,
  Sparkles,
  Trash2,
  Wrench,
  Zap,
} from 'lucide-react';
import type {
  LocalModelMetadata,
  ToolRecord,
  TrainingHistoryPoint,
  TrainingSample,
  WorkspaceZone,
} from '@shared/types';
import { api, formatRelativeTime } from '../lib/api';
import {
  localClassifier,
  type LocalPrediction,
  type SerializedWeightsPayload,
} from '../lib/localTrainer';
import { useCamera } from '../lib/useCamera';
import { captureElementToDataUrl } from '../lib/vision';

interface TrainStudioProps {
  tools: ToolRecord[];
  zones: WorkspaceZone[];
  samples: TrainingSample[];
  localModels: LocalModelMetadata[];
  activeLocalModel: LocalModelMetadata | null;
  onActivateModel: (model: LocalModelMetadata) => Promise<void>;
  onRefreshAll: () => Promise<void>;
}

export const TrainStudio: React.FC<TrainStudioProps> = ({
  tools,
  zones,
  samples,
  localModels,
  activeLocalModel,
  onActivateModel,
  onRefreshAll,
}) => {
  const { videoRef, isStreaming, error: cameraError, startCamera, stopCamera } = useCamera();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [newToolName, setNewToolName] = useState('');
  const [newToolAliases, setNewToolAliases] = useState('');
  const [selectedTarget, setSelectedTarget] = useState<{
    kind: 'tool' | 'zone';
    id: string;
    name: string;
  } | null>(null);

  const [isBursting, setIsBursting] = useState(false);
  const [burstCount, setBurstCount] = useState(0);

  const [modelName, setModelName] = useState('My Workbench Model v1');
  const [epochs, setEpochs] = useState(24);
  const [preferMobileNet, setPreferMobileNet] = useState(true);
  const [useAugment, setUseAugment] = useState(true);
  const [isTraining, setIsTraining] = useState(false);
  const [trainProgress, setTrainProgress] = useState(0);
  const [trainStatus, setTrainStatus] = useState('');
  const [trainHistory, setTrainHistory] = useState<TrainingHistoryPoint[]>([]);
  const [trainError, setTrainError] = useState<string | null>(null);

  const [testPredictions, setTestPredictions] = useState<LocalPrediction[]>([]);
  const [isTesting, setIsTesting] = useState(false);
  const [step, setStep] = useState<1 | 2 | 3>(1);

  const effectiveTarget = useMemo(() => {
    if (selectedTarget) return selectedTarget;
    if (tools[0]) return { kind: 'tool' as const, id: tools[0].id, name: tools[0].name };
    if (zones[0]) return { kind: 'zone' as const, id: zones[0].id, name: zones[0].name };
    return null;
  }, [selectedTarget, tools, zones]);

  const targetSamples = useMemo(() => {
    if (!effectiveTarget) return [];
    return samples.filter(
      (s) => s.kind === effectiveTarget.kind && s.targetId === effectiveTarget.id
    );
  }, [effectiveTarget, samples]);

  const distinctClassesReady = useMemo(() => {
    const keys = new Set(samples.map((s) => `${s.kind}:${s.targetId}`));
    return keys.size;
  }, [samples]);

  const handleAddTool = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newToolName.trim()) return;
    const aliases = newToolAliases
      .split(',')
      .map((a) => a.trim())
      .filter(Boolean);
    const created = await api.createTool({ name: newToolName.trim(), aliases });
    setNewToolName('');
    setNewToolAliases('');
    setSelectedTarget({ kind: 'tool', id: created.id, name: created.name });
    await onRefreshAll();
  };

  const captureOneSample = async () => {
    if (!effectiveTarget || !videoRef.current || !isStreaming) return;
    const dataUrl = captureElementToDataUrl(videoRef.current, 480, 0.85);
    if (!dataUrl) return;
    await api.addSample({
      kind: effectiveTarget.kind,
      targetId: effectiveTarget.id,
      targetName: effectiveTarget.name,
      imageDataUrl: dataUrl,
    });
    await onRefreshAll();
  };

  const handleBurstCapture = async () => {
    if (!effectiveTarget || !videoRef.current || !isStreaming || isBursting) return;
    setIsBursting(true);
    setBurstCount(0);
    try {
      for (let i = 1; i <= 5; i++) {
        const dataUrl = captureElementToDataUrl(videoRef.current, 480, 0.85);
        if (dataUrl) {
          await api.addSample({
            kind: effectiveTarget.kind,
            targetId: effectiveTarget.id,
            targetName: effectiveTarget.name,
            imageDataUrl: dataUrl,
          });
          setBurstCount(i);
        }
        if (i < 5) await new Promise((r) => setTimeout(r, 420));
      }
      await onRefreshAll();
    } finally {
      setIsBursting(false);
    }
  };

  const handleUploadSamples = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (!files.length || !effectiveTarget) return;
    for (const file of files) {
      const dataUrl = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.readAsDataURL(file);
      });
      await api.addSample({
        kind: effectiveTarget.kind,
        targetId: effectiveTarget.id,
        targetName: effectiveTarget.name,
        imageDataUrl: dataUrl,
      });
    }
    e.target.value = '';
    await onRefreshAll();
  };

  const handleTrainModel = async () => {
    setIsTraining(true);
    setTrainError(null);
    setTrainHistory([]);
    setTrainProgress(4);
    setTrainStatus('Preparing training dataset...');

    try {
      const { metadata, weightsPayload } = await localClassifier.trainFromSamples(samples, {
        modelName,
        epochs,
        preferMobileNet,
        augment: useAugment,
        onProgress: (upd) => {
          setTrainProgress(upd.progress);
          setTrainStatus(upd.message);
          if (upd.historyPoint) {
            setTrainHistory((prev) => [...prev, upd.historyPoint!]);
          }
        },
      });

      setTrainStatus('Saving model weights to database...');
      setTrainProgress(96);

      const saved = await api.saveLocalModel({ ...metadata, weightsPayload });
      await localClassifier.loadSavedModel(saved, weightsPayload as SerializedWeightsPayload);
      setTrainProgress(100);
      setTrainStatus(
        `Model "${saved.name}" trained & active (${(saved.finalAccuracy * 100).toFixed(1)}% accuracy).`
      );
      await onActivateModel(saved);
      await onRefreshAll();
    } catch (err) {
      setTrainError(err instanceof Error ? err.message : 'Training failed');
    } finally {
      setIsTraining(false);
    }
  };

  const handleTestLive = async () => {
    if (!videoRef.current || !isStreaming) return;
    if (!localClassifier.isLoaded()) {
      setTrainError('Train or load a local model first.');
      return;
    }
    setIsTesting(true);
    try {
      const preds = await localClassifier.predict(videoRef.current);
      setTestPredictions(preds.slice(0, 5));
    } finally {
      setIsTesting(false);
    }
  };

  return (
    <div className="space-y-5 max-w-4xl">
      {/* Clean 3-Step Guided Wizard Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center bg-white rounded-full p-1 border border-[#E2E4DE]">
          {[
            { id: 1 as const, label: `1. Pick Tools (${tools.length})` },
            { id: 2 as const, label: `2. Capture Photos (${samples.length})` },
            { id: 3 as const, label: `3. Train & Test` },
          ].map((s) => (
            <button
              key={s.id}
              onClick={() => setStep(s.id)}
              className={`px-4 py-1.5 rounded-full text-xs font-bold cursor-pointer transition ${
                step === s.id ? 'bg-[#161716] text-white' : 'text-[#6F736B] hover:text-[#161716]'
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>

        {step < 3 && (
          <button
            onClick={() => setStep((s) => (s === 1 ? 2 : 3))}
            className="px-4 py-2 rounded-full bg-[#161716] text-white text-xs font-bold cursor-pointer"
          >
            Next Step →
          </button>
        )}
      </div>

      {/* STEP 1: DATASET CLASSES */}
      {step === 1 && (
      <div className="max-w-2xl">
        <div className="bento-card p-6 space-y-4">
          <div>
            <h2 className="text-sm font-extrabold text-[#161716] flex items-center gap-2">
              <Wrench className="w-4 h-4" />
              Training Classes
            </h2>
            <p className="text-xs text-[#6F736B] mt-0.5">
              Add tools and capture 4+ angles each.
            </p>
          </div>

          <form onSubmit={handleAddTool} className="space-y-2">
            <input
              value={newToolName}
              onChange={(e) => setNewToolName(e.target.value)}
              placeholder="Tool name (e.g. Tweezers)"
              className="w-full bg-[#F5F5F2] border border-[#E2E4DE] focus:border-[#161716] focus:bg-white rounded-xl px-3 py-2 text-xs focus:outline-none"
            />
            <input
              value={newToolAliases}
              onChange={(e) => setNewToolAliases(e.target.value)}
              placeholder="Aliases (optional)"
              className="w-full bg-[#F5F5F2] border border-[#E2E4DE] focus:border-[#161716] focus:bg-white rounded-xl px-3 py-2 text-xs focus:outline-none"
            />
            <button
              type="submit"
              disabled={!newToolName.trim()}
              className="w-full py-2 rounded-full bg-[#161716] hover:bg-[#2B2D2B] disabled:opacity-35 text-white text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Class
            </button>
          </form>

          <div className="space-y-1.5 max-h-[360px] overflow-y-auto pr-1">
            <p className="font-mono text-[10px] uppercase text-[#868B82] pt-1">
              Tools ({tools.length})
            </p>
            {tools.map((tool) => {
              const count = samples.filter((s) => s.kind === 'tool' && s.targetId === tool.id).length;
              const isSelected = effectiveTarget?.kind === 'tool' && effectiveTarget.id === tool.id;
              return (
                <button
                  key={tool.id}
                  onClick={() => setSelectedTarget({ kind: 'tool', id: tool.id, name: tool.name })}
                  className={`w-full text-left px-3 py-2 rounded-2xl border flex items-center justify-between gap-2 cursor-pointer transition ${
                    isSelected
                      ? 'bg-[#161716] border-[#161716] text-white'
                      : 'bg-[#FAFAF8] border-[#E6E8E2] text-[#161716] hover:border-[#161716]'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: tool.color }} />
                    <span className="text-xs font-semibold truncate">{tool.name}</span>
                  </div>
                  <span
                    className={`font-mono text-[10px] px-2 py-0.5 rounded-full font-bold ${
                      isSelected
                        ? 'bg-[#D8F738] text-[#161716]'
                        : count >= 4
                          ? 'bg-[#E7F4E8] text-emerald-900'
                          : 'bg-[#ECEEE8] text-[#6F736B]'
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}

            {zones.length > 0 && (
              <>
                <p className="font-mono text-[10px] uppercase text-[#868B82] pt-3">
                  Zones ({zones.length})
                </p>
                {zones.map((zone) => {
                  const count = samples.filter(
                    (s) => s.kind === 'zone' && s.targetId === zone.id
                  ).length;
                  const isSelected =
                    effectiveTarget?.kind === 'zone' && effectiveTarget.id === zone.id;
                  return (
                    <button
                      key={zone.id}
                      onClick={() =>
                        setSelectedTarget({ kind: 'zone', id: zone.id, name: zone.name })
                      }
                      className={`w-full text-left px-3 py-2 rounded-2xl border flex items-center justify-between gap-2 cursor-pointer transition ${
                        isSelected
                          ? 'bg-[#161716] border-[#161716] text-white'
                          : 'bg-[#FAFAF8] border-[#E6E8E2] text-[#161716] hover:border-[#161716]'
                      }`}
                    >
                      <span className="text-xs font-semibold truncate">{zone.name}</span>
                      <span className="font-mono text-[10px] px-2 py-0.5 rounded-full bg-[#ECEEE8] text-[#4A4E47]">
                        {count}
                      </span>
                    </button>
                  );
                })}
              </>
            )}
          </div>
        </div>
      </div>
      )}

      {/* STEP 2: LIVE CAPTURE STAGE */}
      {step === 2 && (
      <div>
        <div className="bento-card p-6 space-y-4">
          {/* Quick class selector chips */}
          {tools.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pb-2 border-b border-[#ECEEE8]">
              {tools.map((t) => {
                const cnt = samples.filter((s) => s.kind === 'tool' && s.targetId === t.id).length;
                const sel = effectiveTarget?.kind === 'tool' && effectiveTarget.id === t.id;
                return (
                  <button
                    key={t.id}
                    onClick={() => setSelectedTarget({ kind: 'tool', id: t.id, name: t.name })}
                    className={`px-3 py-1.5 rounded-full text-xs font-semibold cursor-pointer transition ${
                      sel
                        ? 'bg-[#161716] text-white'
                        : 'bg-[#F5F5F2] text-[#4A4E47] hover:bg-[#E7E9E3]'
                    }`}
                  >
                    {t.name} ({cnt})
                  </button>
                );
              })}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="font-mono text-[10px] uppercase tracking-wider text-[#6F736B]">
                Capturing samples for
              </span>
              <h3 className="text-base font-extrabold text-[#161716]">
                {effectiveTarget ? effectiveTarget.name : 'Create a tool class first'}
              </h3>
            </div>
            <div className="flex items-center gap-1.5">
              {!isStreaming ? (
                <button
                  onClick={() => void startCamera()}
                  className="px-3.5 py-1.5 rounded-full bg-[#161716] hover:bg-[#2B2D2B] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Camera className="w-3.5 h-3.5 text-[#D8F738]" />
                  Camera
                </button>
              ) : (
                <button
                  onClick={stopCamera}
                  className="px-3 py-1.5 rounded-full bg-[#F5F5F2] text-xs font-semibold text-[#161716] cursor-pointer"
                >
                  Stop
                </button>
              )}
              <button
                onClick={() => fileInputRef.current?.click()}
                disabled={!effectiveTarget}
                className="px-3.5 py-1.5 rounded-full bg-[#F5F5F2] hover:bg-[#E7E9E3] disabled:opacity-40 text-xs font-semibold text-[#161716] flex items-center gap-1.5 cursor-pointer"
              >
                <ImageUp className="w-3.5 h-3.5" />
                Upload
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                multiple
                onChange={handleUploadSamples}
                className="hidden"
              />
            </div>
          </div>

          <div className="relative aspect-video rounded-[20px] overflow-hidden border border-[#E2E4DE] bg-[#F7F7F4] soft-grid">
            <video
              ref={videoRef}
              playsInline
              muted
              className={`w-full h-full object-cover ${isStreaming ? 'block' : 'hidden'}`}
            />
            {!isStreaming && (
              <div className="absolute inset-0 flex flex-col items-center justify-center p-5 text-center">
                <Camera className="w-7 h-7 text-[#868B82] mb-2" />
                <p className="text-xs text-[#6F736B] max-w-xs">
                  Hold your tool in front of the camera and click <strong>Burst 5x</strong> while
                  rotating it — or upload photos.
                </p>
                {cameraError && <p className="text-xs text-rose-600 mt-2">{cameraError}</p>}
              </div>
            )}

            {isStreaming && effectiveTarget && (
              <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => void captureOneSample()}
                    className="px-3.5 py-1.5 rounded-full bg-white/95 hover:bg-white text-[#161716] text-xs font-bold cursor-pointer shadow"
                  >
                    Snap 1
                  </button>
                  <button
                    onClick={() => void handleBurstCapture()}
                    disabled={isBursting}
                    className="px-3.5 py-1.5 rounded-full bg-[#D8F738] hover:bg-[#cae92b] text-[#161716] text-xs font-bold flex items-center gap-1 cursor-pointer shadow"
                  >
                    <Zap className="w-3.5 h-3.5" />
                    {isBursting ? `Burst ${burstCount}/5...` : 'Burst 5x'}
                  </button>
                </div>

                {localClassifier.isLoaded() && (
                  <button
                    onClick={() => void handleTestLive()}
                    disabled={isTesting}
                    className="px-3.5 py-1.5 rounded-full bg-[#161716] text-[#D8F738] text-xs font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <FlaskConical className="w-3.5 h-3.5" />
                    Test Live
                  </button>
                )}
              </div>
            )}
          </div>

          {testPredictions.length > 0 && (
            <div className="rounded-2xl bg-[#161716] text-white p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[10px] uppercase text-[#D8F738]">
                  Live Local Inference
                </span>
                <button
                  onClick={() => setTestPredictions([])}
                  className="text-[11px] text-white/60 hover:text-white cursor-pointer"
                >
                  Clear
                </button>
              </div>
              {testPredictions.map((p) => (
                <div key={`${p.kind}-${p.classId}`} className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="font-semibold">{p.name}</span>
                    <span className="font-mono text-[#D8F738]">
                      {(p.confidence * 100).toFixed(1)}%
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-white/15 overflow-hidden">
                    <div
                      className="h-full bg-[#D8F738] rounded-full"
                      style={{ width: `${Math.round(p.confidence * 100)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}

          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="font-mono text-[10px] uppercase text-[#6F736B]">
                Samples ({targetSamples.length})
              </span>
              <span className="font-mono text-[10px] text-[#868B82]">
                {samples.length} total · {distinctClassesReady} classes ready
              </span>
            </div>
            {targetSamples.length === 0 ? (
              <div className="bento-dashed p-5 text-center text-xs text-[#868B82]">
                No photos yet for this class. Capture 4–8 angles.
              </div>
            ) : (
              <div className="grid grid-cols-4 sm:grid-cols-5 gap-2 max-h-44 overflow-y-auto pr-1">
                {targetSamples.map((s) => (
                  <div
                    key={s.id}
                    className="relative aspect-square rounded-xl overflow-hidden border border-[#E2E4DE] group"
                  >
                    <img src={s.imageUrl} alt={s.targetName} className="w-full h-full object-cover" />
                    <button
                      onClick={async () => {
                        await api.deleteSample(s.id);
                        await onRefreshAll();
                      }}
                      className="absolute top-1 right-1 p-1 rounded-full bg-[#161716]/80 text-white opacity-0 group-hover:opacity-100 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
      )}

      {/* STEP 3: NEURAL TRAINER & SAVED MODELS */}
      {step === 3 && (
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <div className="bento-obsidian p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold flex items-center gap-2">
              <Brain className="w-4 h-4 text-[#D8F738]" />
              On-Device Neural Trainer
            </h2>
            <a
              href="/api/training/export"
              download="tool-buddy-vlm-dataset.jsonl"
              className="px-2.5 py-1 rounded-full bg-white/10 hover:bg-white/20 text-[10px] font-mono text-[#D8F738] flex items-center gap-1"
            >
              <Download className="w-3 h-3" />
              Export JSONL
            </a>
          </div>

          <div className="space-y-3">
            <input
              value={modelName}
              onChange={(e) => setModelName(e.target.value)}
              className="w-full bg-white/10 border border-white/15 focus:border-[#D8F738] rounded-xl px-3 py-2 text-xs text-white focus:outline-none"
            />

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-mono text-[10px] uppercase text-white/60 mb-1">
                  Epochs: {epochs}
                </label>
                <input
                  type="range"
                  min={10}
                  max={50}
                  step={2}
                  value={epochs}
                  onChange={(e) => setEpochs(Number(e.target.value))}
                  className="w-full accent-[#D8F738]"
                />
              </div>
              <div>
                <label className="block font-mono text-[10px] uppercase text-white/60 mb-1">
                  Backbone
                </label>
                <select
                  value={preferMobileNet ? 'mobilenet' : 'offline'}
                  onChange={(e) => setPreferMobileNet(e.target.value === 'mobilenet')}
                  className="w-full bg-white/10 border border-white/15 rounded-xl px-2.5 py-1.5 text-xs text-white"
                >
                  <option value="mobilenet" className="text-black">
                    MobileNetV2
                  </option>
                  <option value="offline" className="text-black">
                    Offline HOG
                  </option>
                </select>
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs text-white/80 cursor-pointer">
              <input
                type="checkbox"
                checked={useAugment}
                onChange={(e) => setUseAugment(e.target.checked)}
                className="accent-[#D8F738]"
              />
              4x Data Augmentation (flip + lighting + zoom)
            </label>

            <button
              onClick={handleTrainModel}
              disabled={isTraining || distinctClassesReady < 2}
              className="w-full py-2.5 rounded-full bg-[#D8F738] hover:bg-[#cae92b] disabled:opacity-35 text-[#161716] font-extrabold text-xs flex items-center justify-center gap-2 cursor-pointer transition"
            >
              {isTraining ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Training ({trainProgress}%)
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5 fill-current" />
                  Train Local Model ({distinctClassesReady} classes)
                </>
              )}
            </button>

            {(isTraining || trainStatus) && (
              <div className="rounded-2xl bg-white/5 border border-white/10 p-3 space-y-2">
                <div className="h-1.5 rounded-full bg-white/15 overflow-hidden">
                  <motion.div className="h-full bg-[#D8F738]" animate={{ width: `${trainProgress}%` }} />
                </div>
                <p className="font-mono text-[10px] text-white/80">{trainStatus}</p>

                {trainHistory.length > 1 && (
                  <svg viewBox="0 0 260 68" className="w-full h-16 bg-black/30 rounded-xl">
                    <polyline
                      fill="none"
                      stroke="#D8F738"
                      strokeWidth={2}
                      points={trainHistory
                        .map((pt, i) => {
                          const x = (i / Math.max(1, trainHistory.length - 1)) * 248 + 6;
                          const y = 62 - Math.min(1, pt.accuracy) * 54;
                          return `${x.toFixed(1)},${y.toFixed(1)}`;
                        })
                        .join(' ')}
                    />
                    <polyline
                      fill="none"
                      stroke="#FFFFFF"
                      strokeOpacity={0.5}
                      strokeWidth={1.5}
                      strokeDasharray="4 3"
                      points={trainHistory
                        .map((pt, i) => {
                          const x = (i / Math.max(1, trainHistory.length - 1)) * 248 + 6;
                          const y = 62 - Math.min(1, pt.loss / 2) * 54;
                          return `${x.toFixed(1)},${y.toFixed(1)}`;
                        })
                        .join(' ')}
                    />
                  </svg>
                )}
              </div>
            )}

            {trainError && <p className="font-mono text-xs text-rose-400">{trainError}</p>}
          </div>
        </div>

        {/* Saved Models Card */}
        <div className="bento-card p-5 space-y-3">
          <h3 className="text-sm font-bold text-[#161716] flex items-center gap-2">
            <Layers className="w-4 h-4" />
            Saved Models ({localModels.length})
          </h3>
          {localModels.length === 0 ? (
            <p className="text-xs text-[#868B82]">
              Trained weights save directly into PostgreSQL/SQLite and load offline.
            </p>
          ) : (
            <div className="space-y-2 max-h-56 overflow-y-auto">
              {localModels.map((m) => {
                const isActive = activeLocalModel?.id === m.id;
                return (
                  <div
                    key={m.id}
                    className={`rounded-2xl border p-3 ${
                      isActive
                        ? 'bg-[#E7F4E8] border-emerald-300'
                        : 'bg-[#FAFAF8] border-[#E4E6E0]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-xs font-bold text-[#161716] flex items-center gap-1.5">
                          {m.name}
                          {isActive && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />}
                        </p>
                        <p className="font-mono text-[10px] text-[#6F736B] mt-0.5">
                          {m.classes.length} classes · {(m.finalAccuracy * 100).toFixed(1)}% acc ·{' '}
                          {formatRelativeTime(m.trainedAt)}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {!isActive && (
                          <button
                            onClick={() => void onActivateModel(m)}
                            className="px-2.5 py-1 rounded-full bg-[#161716] text-white text-[10px] font-semibold flex items-center gap-1 cursor-pointer"
                          >
                            <Sparkles className="w-3 h-3 text-[#D8F738]" />
                            Load
                          </button>
                        )}
                        <button
                          onClick={async () => {
                            await api.deleteLocalModel(m.id);
                            await onRefreshAll();
                          }}
                          className="text-[#868B82] hover:text-rose-600 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
      )}
    </div>
  );
};
