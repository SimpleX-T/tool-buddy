import React, { useCallback, useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Activity,
  Camera,
  CameraOff,
  Compass,
  Cpu,
  Eye,
  EyeOff,
  ImageUp,
  Loader2,
  MapPin,
  Plus,
  RefreshCw,
  ScanLine,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  AnalyzeFrameDetection,
  LocalModelMetadata,
  NormalizedBox,
  PublicSettings,
  SightingEvent,
  ToolAction,
  ToolRecord,
  WorkspaceScan,
  WorkspaceZone,
} from '@shared/types';
import { api, formatRelativeTime } from '../lib/api';
import { localClassifier } from '../lib/localTrainer';
import { useCamera } from '../lib/useCamera';
import {
  MotionSettleDetector,
  captureElementToDataUrl,
  cropElementToDataUrl,
  resolveZoneForBox,
} from '../lib/vision';

interface WatchConsoleProps {
  settings: PublicSettings;
  zones: WorkspaceZone[];
  tools: ToolRecord[];
  events: SightingEvent[];
  latestScan: WorkspaceScan | null;
  activeLocalModel: LocalModelMetadata | null;
  onRefreshAll: () => Promise<void>;
  onNavigate: (tab: 'watch' | 'scan' | 'train' | 'ledger' | 'settings') => void;
}

const ACTION_BADGE: Record<ToolAction, { label: string; cls: string }> = {
  placed: { label: 'PLACED', cls: 'bg-amber-500/20 text-amber-300 border-amber-500/40' },
  picked_up: { label: 'PICKED UP', cls: 'bg-sky-500/20 text-sky-300 border-sky-500/40' },
  in_use: { label: 'IN USE', cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' },
  spotted: { label: 'SPOTTED', cls: 'bg-zinc-500/20 text-zinc-300 border-zinc-500/40' },
};

export const WatchConsole: React.FC<WatchConsoleProps> = ({
  settings,
  zones,
  events,
  latestScan,
  activeLocalModel,
  onRefreshAll,
  onNavigate,
}) => {
  const {
    videoRef,
    devices,
    selectedDeviceId,
    setSelectedDeviceId,
    isStreaming,
    error: cameraError,
    startCamera,
    stopCamera,
  } = useCamera();

  const [isWatching, setIsWatching] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [motionScore, setMotionScore] = useState(0);
  const [motionState, setMotionState] = useState<'idle' | 'moving' | 'settled'>('idle');
  const [showZones, setShowZones] = useState(true);
  const [liveDetections, setLiveDetections] = useState<AnalyzeFrameDetection[]>([]);
  const [changeBbox, setChangeBbox] = useState<NormalizedBox | null>(null);
  const [lastSummary, setLastSummary] = useState<string>('');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [previewUpload, setPreviewUpload] = useState<string | null>(null);

  // Quick manual log
  const [showManualForm, setShowManualForm] = useState(false);
  const [manualTool, setManualTool] = useState('');
  const [manualLocation, setManualLocation] = useState('');

  const detectorRef = useRef<MotionSettleDetector | null>(null);
  const analyzingRef = useRef(false);
  const lastPollAtRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    detectorRef.current = new MotionSettleDetector();
  }, []);

  const analyzeDataUrl = useCallback(
    async (dataUrl: string, boxHint?: NormalizedBox | null) => {
      if (analyzingRef.current) return;
      analyzingRef.current = true;
      setIsAnalyzing(true);
      setErrorMsg(null);

      try {
        // LOCAL TRAINED MODEL MODE
        if (settings.providerMode === 'local-trained') {
          if (!localClassifier.isLoaded()) {
            setErrorMsg(
              'No local neural model is loaded yet. Open "Train Local Model" to train one on your tools, or switch provider mode in Settings.'
            );
            return;
          }

          const img = new Image();
          await new Promise<void>((resolve, reject) => {
            img.onload = () => resolve();
            img.onerror = () => reject(new Error('Image load error'));
            img.src = dataUrl;
          });

          const cropUrl = boxHint ? cropElementToDataUrl(img, boxHint, 224) : null;
          const predictTarget = cropUrl
            ? await new Promise<HTMLImageElement>((resolve) => {
                const cImg = new Image();
                cImg.onload = () => resolve(cImg);
                cImg.src = cropUrl;
              })
            : img;

          const predictions = await localClassifier.predict(predictTarget);
          const topTool = predictions.find((p) => p.kind === 'tool' && p.confidence >= 0.42);
          const topZonePred = predictions.find((p) => p.kind === 'zone' && p.confidence >= 0.38);

          if (!topTool) {
            setLastSummary(
              predictions[0]
                ? `Local model top guess: ${predictions[0].name} (${Math.round(
                    predictions[0].confidence * 100
                  )}% — below 42% threshold).`
                : 'No trained tool recognized in frame.'
            );
            setLiveDetections([]);
            return;
          }

          const spatialZone = resolveZoneForBox(boxHint, zones);
          const resolvedZoneName = spatialZone?.name ?? topZonePred?.name ?? null;
          const locationDesc = spatialZone
            ? spatialZone.landmarkNote
              ? `${spatialZone.name} (${spatialZone.landmarkNote})`
              : spatialZone.name
            : topZonePred
              ? `near ${topZonePred.name}`
              : 'in active camera frame';

          await api.recordEvent({
            toolName: topTool.name,
            action: boxHint ? 'placed' : 'spotted',
            locationDescription: locationDesc,
            zoneId: spatialZone?.id ?? null,
            zoneName: resolvedZoneName,
            confidence: topTool.confidence,
            source: 'local-trained',
            imageDataUrl: dataUrl,
            cropDataUrl: cropUrl ?? undefined,
            bbox: boxHint ?? { x: 0.25, y: 0.25, w: 0.5, h: 0.5 },
            rawSummary: `Local model matched ${topTool.name} (${Math.round(
              topTool.confidence * 100
            )}%) at ${locationDesc}.`,
          });

          setLiveDetections([
            {
              toolName: topTool.name,
              action: boxHint ? 'placed' : 'spotted',
              locationDescription: locationDesc,
              zoneName: resolvedZoneName,
              confidence: topTool.confidence,
              bbox: boxHint ?? { x: 0.25, y: 0.25, w: 0.5, h: 0.5 },
            },
          ]);
          setLastSummary(
            `Local model spotted ${topTool.name} (${Math.round(topTool.confidence * 100)}%) — ${locationDesc}`
          );
          await onRefreshAll();
          return;
        }

        // HUGGING FACE / HYBRID / OLLAMA VLM MODE
        const result = await api.analyzeFrame({
          imageDataUrl: dataUrl,
          providerOverride: settings.providerMode === 'ollama' ? 'ollama' : 'huggingface',
          changeBbox: boxHint ?? null,
        });

        setLastSummary(result.summary);
        setLiveDetections(result.detections);
        setStatusMessage(
          `Analyzed via ${result.provider.toUpperCase()} in ${(result.latencyMs / 1000).toFixed(1)}s — ${
            result.detections.length
          } tool${result.detections.length === 1 ? '' : 's'} logged`
        );
        await onRefreshAll();
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Analysis failed');
      } finally {
        analyzingRef.current = false;
        setIsAnalyzing(false);
      }
    },
    [onRefreshAll, settings.providerMode, zones]
  );

  const handleManualSnapshot = useCallback(async () => {
    if (previewUpload && !isStreaming) {
      await analyzeDataUrl(previewUpload, changeBbox);
      return;
    }
    if (!videoRef.current || !isStreaming) {
      setErrorMsg('Start the camera or upload a photo first.');
      return;
    }
    const frame = captureElementToDataUrl(videoRef.current, 960, 0.84);
    if (!frame) return;
    await analyzeDataUrl(frame, changeBbox);
  }, [analyzeDataUrl, changeBbox, isStreaming, previewUpload, videoRef]);

  // Continuous Watch Loop (Motion-Settle + Periodic Polling)
  useEffect(() => {
    if (!isWatching || !isStreaming) return;
    lastPollAtRef.current = Date.now();

    const timer = window.setInterval(() => {
      const video = videoRef.current;
      const detector = detectorRef.current;
      if (!video || !detector) return;

      const tick = detector.tick(video, settings.motionThreshold, settings.settleDelayMs);
      setMotionScore(tick.motionScore);
      setMotionState(tick.state);

      if (tick.settledEvent) {
        setChangeBbox(tick.changeBbox);
        const frame = captureElementToDataUrl(video, 960, 0.82);
        if (frame) {
          lastPollAtRef.current = Date.now();
          void analyzeDataUrl(frame, tick.changeBbox);
        }
        return;
      }

      // In non-hybrid modes (explicit HF or Ollama), also poll on interval
      if (settings.providerMode === 'huggingface' || settings.providerMode === 'ollama') {
        const elapsed = (Date.now() - lastPollAtRef.current) / 1000;
        if (elapsed >= settings.watchIntervalSec && !analyzingRef.current) {
          const frame = captureElementToDataUrl(video, 960, 0.82);
          if (frame) {
            lastPollAtRef.current = Date.now();
            void analyzeDataUrl(frame, null);
          }
        }
      }
    }, 260);

    return () => window.clearInterval(timer);
  }, [
    analyzeDataUrl,
    isStreaming,
    isWatching,
    settings.motionThreshold,
    settings.providerMode,
    settings.settleDelayMs,
    settings.watchIntervalSec,
    videoRef,
  ]);

  const handleUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = String(reader.result);
      setPreviewUpload(dataUrl);
      await analyzeDataUrl(dataUrl, null);
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleManualLog = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualTool.trim() || !manualLocation.trim()) return;
    const snapshot =
      videoRef.current && isStreaming ? captureElementToDataUrl(videoRef.current, 800, 0.8) : undefined;
    await api.recordEvent({
      toolName: manualTool.trim(),
      action: 'placed',
      locationDescription: manualLocation.trim(),
      confidence: 1,
      source: 'manual',
      imageDataUrl: snapshot ?? undefined,
    });
    setManualTool('');
    setManualLocation('');
    setShowManualForm(false);
    await onRefreshAll();
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
      {/* LEFT 8 COLS: CAMERA MONITOR + CONTROLS */}
      <div className="xl:col-span-8 flex flex-col gap-4">
        {/* Pre-work Workspace Spatial Context Banner */}
        <div
          className={`rounded-xl border px-4 py-3 flex flex-wrap items-center justify-between gap-3 ${
            latestScan
              ? 'bg-emerald-950/25 border-emerald-500/30'
              : 'bg-amber-950/30 border-amber-500/40'
          }`}
        >
          <div className="flex items-start gap-3 min-w-0 flex-1">
            <div
              className={`mt-0.5 p-2 rounded-lg ${
                latestScan ? 'bg-emerald-500/15 text-emerald-400' : 'bg-amber-500/15 text-amber-400'
              }`}
            >
              <Compass className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-display text-sm font-semibold text-[#F3F1EA]">
                  {latestScan ? `Spatial Context Active: ${latestScan.title}` : 'Scan Workspace Before Starting'}
                </span>
                {latestScan && (
                  <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                    {latestScan.landmarks.length} landmarks · {latestScan.frames.length} views
                  </span>
                )}
              </div>
              <p className="text-xs text-[#A9B1A2] mt-0.5 line-clamp-2">
                {latestScan
                  ? latestScan.spatialSummary
                  : 'Capture 2–4 angles of your room before working so the model knows landmarks like "brown table beside the door".'}
              </p>
            </div>
          </div>
          <button
            onClick={() => onNavigate('scan')}
            className={`shrink-0 px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
              latestScan
                ? 'bg-[#252A23] hover:bg-[#2F362C] text-[#E6E4DC] border border-[#3B4237]'
                : 'bg-amber-500 hover:bg-amber-400 text-[#111311]'
            }`}
          >
            <ScanLine className="w-3.5 h-3.5" />
            {latestScan ? 'Rescan Room' : 'Scan Workspace'}
          </button>
        </div>

        {/* Main Viewport Card */}
        <div className="instrument-card rounded-2xl overflow-hidden">
          {/* Monitor Top Telemetry Bar */}
          <div className="px-4 py-2.5 border-b border-[#2C3229] bg-[#161915] flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-2">
                <span
                  className={`w-2.5 h-2.5 rounded-full ${
                    isWatching && isStreaming
                      ? 'bg-emerald-400 animate-pulse shadow-[0_0_10px_#4ADE80]'
                      : isStreaming
                        ? 'bg-amber-400'
                        : 'bg-zinc-600'
                  }`}
                />
                <span className="font-mono text-xs uppercase tracking-wider text-[#D6D9D0]">
                  {isWatching && isStreaming
                    ? 'WATCHING BENCH'
                    : isStreaming
                      ? 'CAMERA READY'
                      : 'FEED STANDBY'}
                </span>
              </div>

              <span className="text-[#3A4137]">|</span>

              <div className="flex items-center gap-1.5 font-mono text-[11px] text-[#9CA396]">
                <Activity className="w-3.5 h-3.5 text-amber-400" />
                <span>MOTION</span>
                <div className="w-16 h-1.5 bg-[#262B24] rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all duration-150 ${
                      motionState === 'moving' ? 'bg-amber-400' : 'bg-emerald-400/70'
                    }`}
                    style={{ width: `${Math.min(100, motionScore * 2)}%` }}
                  />
                </div>
                <span className="w-7 text-right">{motionScore}</span>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {devices.length > 1 && (
                <select
                  value={selectedDeviceId}
                  onChange={(e) => {
                    setSelectedDeviceId(e.target.value);
                    if (isStreaming) void startCamera(e.target.value);
                  }}
                  className="bg-[#222620] border border-[#343B31] rounded-lg px-2 py-1 text-xs text-[#E5E3DB] focus:outline-none focus:border-amber-500"
                >
                  {devices.map((d) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label}
                    </option>
                  ))}
                </select>
              )}

              <button
                onClick={() => setShowZones((v) => !v)}
                className={`px-2.5 py-1 rounded-lg text-xs font-mono border flex items-center gap-1.5 cursor-pointer transition ${
                  showZones
                    ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                    : 'bg-[#222620] border-[#343B31] text-[#9CA396]'
                }`}
              >
                {showZones ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                Zones ({zones.length})
              </button>
            </div>
          </div>

          {/* Live Video Canvas + Overlays */}
          <div className="relative aspect-video bg-[#0B0D0B] bench-grid overflow-hidden">
            <video
              ref={videoRef}
              playsInline
              muted
              className={`w-full h-full object-cover ${isStreaming ? 'block' : 'hidden'}`}
            />

            {!isStreaming && previewUpload && (
              <img
                src={previewUpload}
                alt="Uploaded bench snapshot"
                className="w-full h-full object-contain bg-black"
              />
            )}

            {!isStreaming && !previewUpload && (
              <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center">
                <div className="w-16 h-16 rounded-2xl bg-[#1D211B] border border-[#32382F] flex items-center justify-center mb-4">
                  <Camera className="w-7 h-7 text-amber-400" />
                </div>
                <h3 className="font-display text-lg font-semibold text-[#F3F1EA]">
                  Point Camera at Your Workbench
                </h3>
                <p className="text-sm text-[#9CA396] max-w-md mt-1.5">
                  Start the webcam so Tool Buddy watches where you place tools, or upload a bench photo
                  to test vision detection immediately.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2.5 mt-5">
                  <button
                    onClick={() => void startCamera()}
                    className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-[#111311] font-semibold text-sm flex items-center gap-2 cursor-pointer transition"
                  >
                    <Camera className="w-4 h-4" />
                    Enable Camera
                  </button>
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    className="px-4 py-2.5 rounded-xl bg-[#222620] hover:bg-[#2C3129] border border-[#384035] text-[#E6E4DC] text-sm font-medium flex items-center gap-2 cursor-pointer transition"
                  >
                    <ImageUp className="w-4 h-4 text-amber-400" />
                    Test with Photo
                  </button>
                </div>
              </div>
            )}

            {/* SVG Overlay: Workspace Zones + Motion Box + Detected Tool Boxes */}
            {(isStreaming || previewUpload) && (
              <svg
                viewBox="0 0 1000 562.5"
                preserveAspectRatio="none"
                className="absolute inset-0 w-full h-full pointer-events-none"
              >
                {showZones &&
                  zones.map((zone) => {
                    const pts = zone.polygon
                      .map((p) => `${(p.x * 1000).toFixed(1)},${(p.y * 562.5).toFixed(1)}`)
                      .join(' ');
                    const first = zone.polygon[0];
                    return (
                      <g key={zone.id}>
                        <polygon
                          points={pts}
                          fill={zone.color}
                          fillOpacity={0.12}
                          stroke={zone.color}
                          strokeWidth={2}
                          strokeDasharray="6 4"
                        />
                        {first && (
                          <text
                            x={first.x * 1000 + 8}
                            y={Math.max(22, first.y * 562.5 + 20)}
                            fill={zone.color}
                            fontSize="14"
                            fontFamily="JetBrains Mono, monospace"
                            fontWeight="600"
                          >
                            {zone.name}
                          </text>
                        )}
                      </g>
                    );
                  })}

                {changeBbox && (
                  <rect
                    x={changeBbox.x * 1000}
                    y={changeBbox.y * 562.5}
                    width={changeBbox.w * 1000}
                    height={changeBbox.h * 562.5}
                    fill="none"
                    stroke="#38BDF8"
                    strokeWidth={2}
                    strokeDasharray="8 4"
                  />
                )}

                {liveDetections.map((det, idx) => {
                  if (!det.bbox) return null;
                  const x = det.bbox.x * 1000;
                  const y = det.bbox.y * 562.5;
                  const w = det.bbox.w * 1000;
                  const h = det.bbox.h * 562.5;
                  return (
                    <g key={`${det.toolName}-${idx}`}>
                      <rect
                        x={x}
                        y={y}
                        width={w}
                        height={h}
                        fill="#F59E0B"
                        fillOpacity={0.14}
                        stroke="#F59E0B"
                        strokeWidth={3}
                        rx={4}
                      />
                      <rect x={x} y={Math.max(0, y - 24)} width={Math.max(130, det.toolName.length * 10 + 54)} height={22} fill="#F59E0B" rx={3} />
                      <text
                        x={x + 6}
                        y={Math.max(15, y - 8)}
                        fill="#111311"
                        fontSize="13"
                        fontFamily="JetBrains Mono, monospace"
                        fontWeight="700"
                      >
                        {det.toolName} {Math.round(det.confidence * 100)}%
                      </text>
                    </g>
                  );
                })}
              </svg>
            )}

            {/* Analyzing Pill */}
            <AnimatePresence>
              {isAnalyzing && (
                <motion.div
                  initial={{ opacity: 0, y: -8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  className="absolute top-3 right-3 px-3 py-1.5 rounded-full bg-[#111311]/90 border border-amber-500/50 text-amber-300 font-mono text-xs flex items-center gap-2 backdrop-blur-sm"
                >
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ANALYZING FRAME...
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Monitor Control Deck */}
          <div className="p-4 border-t border-[#2C3229] bg-[#161915] flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {!isStreaming ? (
                <button
                  onClick={() => void startCamera()}
                  className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-[#111311] font-semibold text-xs flex items-center gap-1.5 cursor-pointer transition"
                >
                  <Camera className="w-4 h-4" />
                  Start Camera
                </button>
              ) : (
                <>
                  <button
                    onClick={() => {
                      if (!isWatching) detectorRef.current?.resetBaseline();
                      setIsWatching((w) => !w);
                    }}
                    className={`px-4 py-2 rounded-xl font-semibold text-xs flex items-center gap-1.5 cursor-pointer transition ${
                      isWatching
                        ? 'bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 border border-rose-500/40'
                        : 'bg-emerald-500 hover:bg-emerald-400 text-[#0B120D]'
                    }`}
                  >
                    <Activity className="w-4 h-4" />
                    {isWatching ? 'Stop Watching' : 'Start Auto-Watch'}
                  </button>

                  <button
                    onClick={() => {
                      setIsWatching(false);
                      stopCamera();
                    }}
                    className="px-3 py-2 rounded-xl bg-[#222620] hover:bg-[#2B3028] border border-[#343B31] text-[#C8CBC2] text-xs flex items-center gap-1.5 cursor-pointer transition"
                  >
                    <CameraOff className="w-3.5 h-3.5" />
                    Stop Cam
                  </button>
                </>
              )}

              <button
                onClick={() => void handleManualSnapshot()}
                disabled={isAnalyzing || (!isStreaming && !previewUpload)}
                className="px-3.5 py-2 rounded-xl bg-[#222620] hover:bg-[#2D332B] disabled:opacity-40 border border-[#384035] text-[#F3F1EA] text-xs font-medium flex items-center gap-1.5 cursor-pointer transition"
              >
                <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                Analyze Frame Now
              </button>

              <button
                onClick={() => fileInputRef.current?.click()}
                className="px-3 py-2 rounded-xl bg-[#222620] hover:bg-[#2D332B] border border-[#343B31] text-[#C8CBC2] text-xs flex items-center gap-1.5 cursor-pointer transition"
              >
                <ImageUp className="w-3.5 h-3.5" />
                Upload Photo
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleUploadFile}
                className="hidden"
              />
            </div>

            <div className="flex items-center gap-2 font-mono text-[11px] text-[#9CA396]">
              <Cpu className="w-3.5 h-3.5 text-amber-400" />
              <span>
                {settings.providerMode === 'local-trained'
                  ? activeLocalModel
                    ? `LOCAL: ${activeLocalModel.name}`
                    : 'LOCAL: No model trained'
                  : settings.providerMode === 'ollama'
                    ? `OLLAMA: ${settings.ollamaModel}`
                    : `${settings.providerMode.toUpperCase()}: ${settings.hfModel.split('/').pop()}`}
              </span>
            </div>
          </div>

          {/* Summary / Status / Errors */}
          {(lastSummary || statusMessage || errorMsg || cameraError) && (
            <div className="px-4 py-2.5 border-t border-[#262B23] bg-[#131612] text-xs space-y-1">
              {lastSummary && (
                <p className="text-[#E6E4DC]">
                  <span className="font-mono text-amber-400 mr-2">OBSERVATION:</span>
                  {lastSummary}
                </p>
              )}
              {statusMessage && <p className="font-mono text-[11px] text-emerald-400/90">{statusMessage}</p>}
              {(errorMsg || cameraError) && (
                <p className="font-mono text-[11px] text-rose-400">{errorMsg || cameraError}</p>
              )}
            </div>
          )}
        </div>
      </div>

      {/* RIGHT 4 COLS: LIVE TOOL PLACEMENT TIMELINE */}
      <div className="xl:col-span-4 flex flex-col gap-4">
        <div className="instrument-card rounded-2xl flex flex-col h-full min-h-[520px] max-h-[760px]">
          <div className="px-4 py-3 border-b border-[#2C3229] flex items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-sm font-semibold text-[#F3F1EA]">
                Live Sighting Timeline
              </h2>
              <p className="text-[11px] text-[#8E9688] font-mono">
                {events.length} tracked placement{events.length === 1 ? '' : 's'}
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => setShowManualForm((v) => !v)}
                title="Manually log a tool location"
                className="px-2.5 py-1.5 rounded-lg bg-[#222620] hover:bg-[#2C3229] border border-[#343B31] text-xs text-amber-300 flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Log
              </button>
              <button
                onClick={() => void onRefreshAll()}
                title="Refresh feed"
                className="p-1.5 rounded-lg bg-[#222620] hover:bg-[#2C3229] border border-[#343B31] text-[#9CA396] hover:text-[#F3F1EA] cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <AnimatePresence>
            {showManualForm && (
              <motion.form
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                onSubmit={handleManualLog}
                className="px-4 py-3 border-b border-[#2C3229] bg-[#1D211B] space-y-2 overflow-hidden"
              >
                <input
                  value={manualTool}
                  onChange={(e) => setManualTool(e.target.value)}
                  placeholder="Tool name (e.g. Tweezers)"
                  className="w-full bg-[#131612] border border-[#333A30] rounded-lg px-3 py-1.5 text-xs text-[#F3F1EA] focus:outline-none focus:border-amber-500"
                />
                <input
                  value={manualLocation}
                  onChange={(e) => setManualLocation(e.target.value)}
                  placeholder="Where is it? (e.g. beside the brown table beside the door)"
                  className="w-full bg-[#131612] border border-[#333A30] rounded-lg px-3 py-1.5 text-xs text-[#F3F1EA] focus:outline-none focus:border-amber-500"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowManualForm(false)}
                    className="px-2.5 py-1 text-xs text-[#9CA396] hover:text-white cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-3 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-[#111311] text-xs font-semibold cursor-pointer"
                  >
                    Save Location
                  </button>
                </div>
              </motion.form>
            )}
          </AnimatePresence>

          <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
            {events.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center px-4 py-12">
                <MapPin className="w-7 h-7 text-[#4E574A] mb-2.5" />
                <p className="text-sm font-medium text-[#C8CBC2]">No tool sightings logged yet</p>
                <p className="text-xs text-[#889082] mt-1">
                  Start Auto-Watch, analyze a camera frame, or click <strong>+ Log</strong> to add your
                  first tool placement.
                </p>
              </div>
            ) : (
              events.map((ev) => {
                const badge = ACTION_BADGE[ev.action] ?? ACTION_BADGE.spotted;
                return (
                  <motion.div
                    key={ev.id}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="rounded-xl border border-[#2C3229] bg-[#151814] p-2.5 hover:border-[#3E473A] transition group"
                  >
                    <div className="flex gap-2.5">
                      {ev.snapshotUrl && (
                        <img
                          src={ev.snapshotUrl}
                          alt={ev.toolName}
                          className="w-16 h-12 rounded-lg object-cover border border-[#30362D] shrink-0 bg-black"
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="font-display text-sm font-semibold text-[#F3F1EA] truncate">
                            {ev.toolName}
                          </span>
                          <span className={`font-mono text-[10px] px-1.5 py-0.5 rounded border ${badge.cls}`}>
                            {badge.label}
                          </span>
                        </div>
                        <p className="text-xs text-[#C8CBC2] mt-0.5 leading-snug">
                          {ev.locationDescription}
                        </p>
                        <div className="flex items-center justify-between mt-1.5 font-mono text-[10px] text-[#848C7E]">
                          <span>
                            {formatRelativeTime(ev.createdAt)} · {ev.source.toUpperCase()} ·{' '}
                            {Math.round(ev.confidence * 100)}%
                          </span>
                          <button
                            onClick={async () => {
                              await api.deleteEvent(ev.id);
                              await onRefreshAll();
                            }}
                            className="opacity-0 group-hover:opacity-100 text-rose-400/80 hover:text-rose-300 cursor-pointer transition"
                            title="Delete entry"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </motion.div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
