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

  // Training config & telemetry
  const [modelName, setModelName] = useState('My Workbench Model v1');
  const [epochs, setEpochs] = useState(24);
  const [preferMobileNet, setPreferMobileNet] = useState(true);
  const [useAugment, setUseAugment] = useState(true);
  const [isTraining, setIsTraining] = useState(false);
  const [trainProgress, setTrainProgress] = useState(0);
  const [trainStatus, setTrainStatus] = useState('');
  const [trainHistory, setTrainHistory] = useState<TrainingHistoryPoint[]>([]);
  const [trainError, setTrainError] = useState<string | null>(null);

  // Live inference test
  const [testPredictions, setTestPredictions] = useState<LocalPrediction[]>([]);
  const [isTesting, setIsTesting] = useState(false);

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

      setTrainStatus('Saving trained model weights to database...');
      setTrainProgress(96);

      const saved = await api.saveLocalModel({
        ...metadata,
        weightsPayload,
      });

      await localClassifier.loadSavedModel(saved, weightsPayload as SerializedWeightsPayload);
      setTrainProgress(100);
      setTrainStatus(
        `Model "${saved.name}" trained & activated (${(saved.finalAccuracy * 100).toFixed(1)}% accuracy).`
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
      setTrainError('Train or load a saved local model first.');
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
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
      {/* COLUMN 1 (3 cols): TOOL & ZONE CLASSES */}
      <div className="xl:col-span-3 space-y-4">
        <div className="instrument-card rounded-2xl p-4 space-y-4">
          <div>
            <h2 className="font-display text-sm font-bold text-[#F3F1EA] flex items-center gap-2">
              <Wrench className="w-4 h-4 text-amber-400" />
              Training Classes
            </h2>
            <p className="text-[11px] text-[#8E9688] mt-0.5">
              Add your tools & capture 4+ photos each from different angles.
            </p>
          </div>

          <form onSubmit={handleAddTool} className="space-y-2">
            <input
              value={newToolName}
              onChange={(e) => setNewToolName(e.target.value)}
              placeholder="Add tool (e.g. Tweezers)"
              className="w-full bg-[#131612] border border-[#30362D] rounded-lg px-3 py-1.5 text-xs text-[#F3F1EA] focus:outline-none focus:border-amber-500"
            />
            <input
              value={newToolAliases}
              onChange={(e) => setNewToolAliases(e.target.value)}
              placeholder="Aliases (optional: forceps, pincer)"
              className="w-full bg-[#131612] border border-[#30362D] rounded-lg px-3 py-1.5 text-xs text-[#F3F1EA] focus:outline-none focus:border-amber-500"
            />
            <button
              type="submit"
              disabled={!newToolName.trim()}
              className="w-full py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-[#111311] text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Tool Class
            </button>
          </form>

          <div className="space-y-1.5 max-h-[340px] overflow-y-auto pr-1">
            <p className="font-mono text-[10px] uppercase text-[#7E8778] pt-1">
              Tools ({tools.length})
            </p>
            {tools.map((tool) => {
              const count = samples.filter((s) => s.kind === 'tool' && s.targetId === tool.id).length;
              const isSelected = effectiveTarget?.kind === 'tool' && effectiveTarget.id === tool.id;
              return (
                <button
                  key={tool.id}
                  onClick={() => setSelectedTarget({ kind: 'tool', id: tool.id, name: tool.name })}
                  className={`w-full text-left px-3 py-2 rounded-xl border flex items-center justify-between gap-2 cursor-pointer transition ${
                    isSelected
                      ? 'bg-amber-500/15 border-amber-500/50 text-[#FEF3C7]'
                      : 'bg-[#151814] border-[#2A3027] text-[#D2D5CC] hover:border-[#3D4639]'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: tool.color }} />
                    <span className="text-xs font-medium truncate">{tool.name}</span>
                  </div>
                  <span
                    className={`font-mono text-[10px] px-1.5 py-0.5 rounded ${
                      count >= 4
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-[#222620] text-[#9CA396]'
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}

            {zones.length > 0 && (
              <>
                <p className="font-mono text-[10px] uppercase text-[#7E8778] pt-3">
                  Workspace Landmarks ({zones.length})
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
                      className={`w-full text-left px-3 py-2 rounded-xl border flex items-center justify-between gap-2 cursor-pointer transition ${
                        isSelected
                          ? 'bg-amber-500/15 border-amber-500/50 text-[#FEF3C7]'
                          : 'bg-[#151814] border-[#2A3027] text-[#D2D5CC] hover:border-[#3D4639]'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-sm shrink-0"
                          style={{ backgroundColor: zone.color }}
                        />
                        <span className="text-xs font-medium truncate">{zone.name}</span>
                      </div>
                      <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[#222620] text-[#9CA396]">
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

      {/* COLUMN 2 (5 cols): LIVE SAMPLE CAPTURE & GALLERY */}
      <div className="xl:col-span-5 space-y-4">
        <div className="instrument-card rounded-2xl p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="font-mono text-[10px] uppercase text-amber-400">
                CAPTURING SAMPLES FOR
              </span>
              <h3 className="font-display text-base font-bold text-[#F3F1EA]">
                {effectiveTarget ? effectiveTarget.name : 'Create a Tool Class First'}
              </h3>
            </div>
            <div className="flex items-center gap-1.5">
              {!isStreaming ? (
                <button
                  onClick={() => void startCamera()}
                  className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-[#111311] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Camera className="w-3.5 h-3.5" />
                  Camera
                </button>
              ) : (
                <button
                  onClick={stopCamera}
                  className="px-2.5 py-1.5 rounded-lg bg-[#222620] border border-[#343B31] text-xs text-[#C8CBC2] cursor-pointer"
                >
                  Stop
                </button>
              )}
              <button
                onClick={() => fileInputRef.current?.click()}
                disabled={!effectiveTarget}
                className="px-3 py-1.5 rounded-lg bg-[#222620] hover:bg-[#2C3229] disabled:opacity-40 border border-[#343B31] text-xs text-[#F3F1EA] flex items-center gap-1.5 cursor-pointer"
              >
                <ImageUp className="w-3.5 h-3.5 text-amber-400" />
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

          <div className="relative aspect-video rounded-xl overflow-hidden border border-[#30362D] bg-[#0B0D0B] bench-grid">
            <video
              ref={videoRef}
              playsInline
              muted
              className={`w-full h-full object-cover ${isStreaming ? 'block' : 'hidden'}`}
            />
            {!isStreaming && (
              <div className="absolute inset-0 flex flex-col items-center justify-center p-5 text-center">
                <Camera className="w-7 h-7 text-[#556050] mb-2" />
                <p className="text-xs text-[#9CA396] max-w-xs">
                  Hold your tool in front of the camera and use <strong>Burst 5x</strong> while slowly
                  rotating it — or upload photos from your device.
                </p>
                {cameraError && <p className="text-xs text-rose-400 mt-2">{cameraError}</p>}
              </div>
            )}

            {isStreaming && effectiveTarget && (
              <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => void captureOneSample()}
                    className="px-3 py-1.5 rounded-lg bg-[#141713]/90 hover:bg-[#1E231D] border border-amber-500/50 text-amber-300 text-xs font-semibold cursor-pointer backdrop-blur-sm"
                  >
                    Snap 1 Photo
                  </button>
                  <button
                    onClick={() => void handleBurstCapture()}
                    disabled={isBursting}
                    className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-[#111311] text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Zap className="w-3.5 h-3.5" />
                    {isBursting ? `Burst ${burstCount}/5...` : 'Burst 5x'}
                  </button>
                </div>

                {localClassifier.isLoaded() && (
                  <button
                    onClick={() => void handleTestLive()}
                    disabled={isTesting}
                    className="px-3 py-1.5 rounded-lg bg-emerald-500/90 hover:bg-emerald-400 text-[#0B120D] text-xs font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <FlaskConical className="w-3.5 h-3.5" />
                    Test Live
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Live Test Predictions */}
          {testPredictions.length > 0 && (
            <div className="rounded-xl border border-emerald-500/35 bg-emerald-950/20 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[11px] uppercase text-emerald-300">
                  Live Local Model Prediction
                </span>
                <button
                  onClick={() => setTestPredictions([])}
                  className="text-[11px] text-[#8E9688] hover:text-white cursor-pointer"
                >
                  Clear
                </button>
              </div>
              {testPredictions.map((p) => (
                <div key={`${p.kind}-${p.classId}`} className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="text-[#F3F1EA] font-medium">{p.name}</span>
                    <span className="font-mono text-emerald-300">
                      {(p.confidence * 100).toFixed(1)}%
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-[#1C231D] overflow-hidden">
                    <div
                      className="h-full bg-emerald-400 rounded-full"
                      style={{ width: `${Math.round(p.confidence * 100)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Sample Gallery for Selected Class */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="font-mono text-[11px] uppercase text-[#8E9688]">
                Samples for {effectiveTarget?.name ?? '—'} ({targetSamples.length})
              </span>
              <span className="font-mono text-[10px] text-[#7E8778]">
                Total dataset: {samples.length} photos across {distinctClassesReady} classes
              </span>
            </div>
            {targetSamples.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#30362D] bg-[#141713] p-5 text-center text-xs text-[#889082]">
                No photos captured for this class yet. Aim for 4–8 varied angles.
              </div>
            ) : (
              <div className="grid grid-cols-4 sm:grid-cols-5 gap-2 max-h-44 overflow-y-auto pr-1">
                {targetSamples.map((s) => (
                  <div
                    key={s.id}
                    className="relative aspect-square rounded-lg overflow-hidden border border-[#30362D] bg-black group"
                  >
                    <img src={s.imageUrl} alt={s.targetName} className="w-full h-full object-cover" />
                    <button
                      onClick={async () => {
                        await api.deleteSample(s.id);
                        await onRefreshAll();
                      }}
                      className="absolute top-1 right-1 p-1 rounded bg-black/80 text-rose-300 opacity-0 group-hover:opacity-100 cursor-pointer"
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

      {/* COLUMN 3 (4 cols): NEURAL TRAINER & SAVED LOCAL MODELS */}
      <div className="xl:col-span-4 space-y-4">
        <div className="instrument-card rounded-2xl p-4 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-sm font-bold text-[#F3F1EA] flex items-center gap-2">
              <Brain className="w-4 h-4 text-amber-400" />
              On-Device Neural Trainer
            </h2>
            <a
              href="/api/training/export"
              download="tool-buddy-vlm-dataset.jsonl"
              className="px-2.5 py-1 rounded-lg bg-[#222620] hover:bg-[#2C3229] border border-[#343B31] text-[11px] font-mono text-amber-300 flex items-center gap-1"
              title="Export labeled dataset for LoRA / Hugging Face fine-tuning"
            >
              <Download className="w-3 h-3" />
              Export JSONL
            </a>
          </div>

          <div className="space-y-3">
            <div>
              <label className="block font-mono text-[10px] uppercase text-[#8E9688] mb-1">
                Model Name
              </label>
              <input
                value={modelName}
                onChange={(e) => setModelName(e.target.value)}
                className="w-full bg-[#131612] border border-[#30362D] rounded-lg px-3 py-1.5 text-xs text-[#F3F1EA] focus:outline-none focus:border-amber-500"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block font-mono text-[10px] uppercase text-[#8E9688] mb-1">
                  Epochs: {epochs}
                </label>
                <input
                  type="range"
                  min={10}
                  max={50}
                  step={2}
                  value={epochs}
                  onChange={(e) => setEpochs(Number(e.target.value))}
                  className="w-full accent-amber-500"
                />
              </div>
              <div>
                <label className="block font-mono text-[10px] uppercase text-[#8E9688] mb-1">
                  Backbone
                </label>
                <select
                  value={preferMobileNet ? 'mobilenet' : 'offline'}
                  onChange={(e) => setPreferMobileNet(e.target.value === 'mobilenet')}
                  className="w-full bg-[#131612] border border-[#30362D] rounded-lg px-2 py-1.5 text-xs text-[#F3F1EA]"
                >
                  <option value="mobilenet">MobileNetV2 (Best)</option>
                  <option value="offline">Offline Patch-HOG</option>
                </select>
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs text-[#C8CBC2] cursor-pointer">
              <input
                type="checkbox"
                checked={useAugment}
                onChange={(e) => setUseAugment(e.target.checked)}
                className="accent-amber-500"
              />
              4x Data Augmentation (flip + lighting + zoom)
            </label>

            <button
              onClick={handleTrainModel}
              disabled={isTraining || distinctClassesReady < 2}
              className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-45 text-[#111311] font-display font-bold text-sm flex items-center justify-center gap-2 cursor-pointer transition"
            >
              {isTraining ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Training Local Model ({trainProgress}%)
                </>
              ) : (
                <>
                  <Play className="w-4 h-4 fill-current" />
                  Train Local Model ({distinctClassesReady} classes)
                </>
              )}
            </button>

            {distinctClassesReady < 2 && (
              <p className="text-[11px] font-mono text-amber-300/80">
                Capture photos for at least 2 different tools/zones to enable training.
              </p>
            )}

            {(isTraining || trainStatus) && (
              <div className="space-y-2 rounded-xl border border-[#2C3229] bg-[#141713] p-3">
                <div className="h-1.5 w-full rounded-full bg-[#242922] overflow-hidden">
                  <motion.div
                    className="h-full bg-amber-400"
                    animate={{ width: `${trainProgress}%` }}
                  />
                </div>
                <p className="font-mono text-[11px] text-[#C8CBC2]">{trainStatus}</p>

                {/* Live Loss / Accuracy Mini Chart */}
                {trainHistory.length > 1 && (
                  <div className="pt-1">
                    <svg viewBox="0 0 260 72" className="w-full h-18 bg-[#0E110E] rounded-lg border border-[#252B23]">
                      <polyline
                        fill="none"
                        stroke="#4ADE80"
                        strokeWidth={2}
                        points={trainHistory
                          .map((pt, i) => {
                            const x = (i / Math.max(1, trainHistory.length - 1)) * 248 + 6;
                            const y = 66 - Math.min(1, pt.accuracy) * 58;
                            return `${x.toFixed(1)},${y.toFixed(1)}`;
                          })
                          .join(' ')}
                      />
                      <polyline
                        fill="none"
                        stroke="#F59E0B"
                        strokeWidth={1.5}
                        strokeDasharray="4 3"
                        points={trainHistory
                          .map((pt, i) => {
                            const x = (i / Math.max(1, trainHistory.length - 1)) * 248 + 6;
                            const y = 66 - Math.min(1, pt.loss / 2) * 58;
                            return `${x.toFixed(1)},${y.toFixed(1)}`;
                          })
                          .join(' ')}
                      />
                    </svg>
                    <div className="flex justify-between font-mono text-[10px] text-[#848C7E] mt-1">
                      <span className="text-emerald-400">― Accuracy</span>
                      <span className="text-amber-400">-- Loss</span>
                    </div>
                  </div>
                )}
              </div>
            )}

            {trainError && <p className="font-mono text-xs text-rose-400">{trainError}</p>}
          </div>
        </div>

        {/* Saved Local Models stored in PostgreSQL / SQLite */}
        <div className="instrument-card rounded-2xl p-4 space-y-3">
          <h3 className="font-display text-sm font-bold text-[#F3F1EA] flex items-center gap-2">
            <Layers className="w-4 h-4 text-amber-400" />
            Saved Local Models ({localModels.length})
          </h3>
          {localModels.length === 0 ? (
            <p className="text-xs text-[#889082]">
              Trained models are saved automatically to your database and ready offline.
            </p>
          ) : (
            <div className="space-y-2 max-h-56 overflow-y-auto">
              {localModels.map((m) => {
                const isActive = activeLocalModel?.id === m.id;
                return (
                  <div
                    key={m.id}
                    className={`rounded-xl border p-3 ${
                      isActive
                        ? 'bg-emerald-950/25 border-emerald-500/40'
                        : 'bg-[#151814] border-[#2C3229]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold text-[#F3F1EA] flex items-center gap-1.5">
                          {m.name}
                          {isActive && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />}
                        </p>
                        <p className="font-mono text-[10px] text-[#8E9688] mt-0.5">
                          {m.classes.length} classes · {(m.finalAccuracy * 100).toFixed(1)}% acc ·{' '}
                          {m.backbone} · {formatRelativeTime(m.trainedAt)}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {!isActive && (
                          <button
                            onClick={() => void onActivateModel(m)}
                            className="px-2 py-1 rounded-md bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-300 text-[10px] font-mono cursor-pointer flex items-center gap-1"
                          >
                            <Sparkles className="w-3 h-3" />
                            Load
                          </button>
                        )}
                        <button
                          onClick={async () => {
                            await api.deleteLocalModel(m.id);
                            await onRefreshAll();
                          }}
                          className="text-[#788074] hover:text-rose-400 cursor-pointer"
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
    </div>
  );
};
