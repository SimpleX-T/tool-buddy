import React, { useCallback, useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Activity,
  BookmarkPlus,
  Camera,
  Columns2,
  Compass,
  Eye,
  EyeOff,
  Globe,
  ImageUp,
  LayoutGrid,
  Loader2,
  MapPin,
  Pencil,
  Plus,
  Sparkles,
  Square,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import type {
  AnalyzeFrameDetection,
  LocalModelMetadata,
  NormalizedBox,
  PublicSettings,
  SightingEvent,
  ToolAction,
  ToolRecord,
  WorkspaceCheckpoint,
  WorkspaceScan,
  WorkspaceZone,
} from '@shared/types';
import { api, formatRelativeTime } from '../lib/api';
import { localClassifier } from '../lib/localTrainer';
import type { AvailableCameraDevice, ConnectedCamera } from '../lib/useMultiCamera';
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
  checkpoints: WorkspaceCheckpoint[];
  latestScan: WorkspaceScan | null;
  activeLocalModel: LocalModelMetadata | null;
  cameras: ConnectedCamera[];
  availableDevices: AvailableCameraDevice[];
  cameraError: string | null;
  onConnectWebcam: (deviceId?: string, label?: string) => Promise<ConnectedCamera | null>;
  onAddNetworkCamera: (url: string, label: string) => ConnectedCamera | null;
  onAddPhotoFeed: (dataUrl: string, label?: string) => ConnectedCamera | null;
  onRenameCamera: (id: string, label: string) => void;
  onDisconnectCamera: (id: string) => void;
  onRefreshAll: () => Promise<void>;
  onNavigate: (tab: 'watch' | 'diff' | 'scan' | 'train' | 'ledger' | 'settings') => void;
}

const ACTION_PILL: Record<ToolAction, { label: string; cls: string }> = {
  placed: { label: 'Placed', cls: 'bg-[#E7F4E8] text-emerald-900' },
  picked_up: { label: 'Picked Up', cls: 'bg-[#E8F1FD] text-sky-900' },
  in_use: { label: 'In Use', cls: 'bg-[#FBF4DF] text-amber-900' },
  spotted: { label: 'Spotted', cls: 'bg-[#F2F3EF] text-[#4B4F48]' },
};

interface CameraFeedTileProps {
  cam: ConnectedCamera;
  isWatching: boolean;
  showZones: boolean;
  zones: WorkspaceZone[];
  settings: PublicSettings;
  isBusy: boolean;
  detections: AnalyzeFrameDetection[];
  onAnalyze: (cam: ConnectedCamera, dataUrl: string, boxHint: NormalizedBox | null) => Promise<void>;
  onCheckpoint: (cam: ConnectedCamera, dataUrl: string) => Promise<void>;
  onRename: (id: string, label: string) => void;
  onDisconnect: (id: string) => void;
  registerCaptureFn: (id: string, fn: (() => string | null) | null) => void;
}

const CameraFeedTile: React.FC<CameraFeedTileProps> = ({
  cam,
  isWatching,
  showZones,
  zones,
  settings,
  isBusy,
  detections,
  onAnalyze,
  onCheckpoint,
  onRename,
  onDisconnect,
  registerCaptureFn,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const detectorRef = useRef<MotionSettleDetector | null>(null);
  const lastPollRef = useRef<number>(Date.now());
  const [motionScore, setMotionScore] = useState(0);
  const [changeBbox, setChangeBbox] = useState<NormalizedBox | null>(null);
  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState(cam.label);

  useEffect(() => {
    detectorRef.current = new MotionSettleDetector();
  }, []);

  useEffect(() => {
    if (cam.kind === 'webcam' && cam.stream && videoRef.current) {
      videoRef.current.srcObject = cam.stream;
      void videoRef.current.play().catch(() => {});
    }
  }, [cam.kind, cam.stream]);

  const captureFrame = useCallback((): string | null => {
    if (cam.kind === 'webcam' && videoRef.current && videoRef.current.videoWidth > 0) {
      return captureElementToDataUrl(videoRef.current, 960, 0.84);
    }
    if (cam.kind === 'photo' && cam.snapshotUrl) {
      return cam.snapshotUrl;
    }
    if (cam.kind === 'network' && imgRef.current && imgRef.current.naturalWidth > 0) {
      return captureElementToDataUrl(imgRef.current, 960, 0.84);
    }
    return null;
  }, [cam.kind, cam.snapshotUrl]);

  useEffect(() => {
    registerCaptureFn(cam.id, captureFrame);
    return () => registerCaptureFn(cam.id, null);
  }, [cam.id, captureFrame, registerCaptureFn]);

  // Independent per-camera motion-settle + interval watch loop
  useEffect(() => {
    if (!isWatching || cam.kind !== 'webcam') return;
    lastPollRef.current = Date.now();

    const interval = window.setInterval(() => {
      const video = videoRef.current;
      const detector = detectorRef.current;
      if (!video || !detector) return;

      const tick = detector.tick(video, settings.motionThreshold, settings.settleDelayMs);
      setMotionScore(tick.motionScore);

      if (tick.settledEvent) {
        setChangeBbox(tick.changeBbox);
        const frame = captureFrame();
        if (frame) {
          lastPollRef.current = Date.now();
          void onAnalyze(cam, frame, tick.changeBbox);
        }
        return;
      }

      if (settings.providerMode === 'huggingface' || settings.providerMode === 'ollama') {
        const elapsed = (Date.now() - lastPollRef.current) / 1000;
        if (elapsed >= settings.watchIntervalSec) {
          const frame = captureFrame();
          if (frame) {
            lastPollRef.current = Date.now();
            void onAnalyze(cam, frame, null);
          }
        }
      }
    }, 280);

    return () => window.clearInterval(interval);
  }, [
    cam,
    captureFrame,
    isWatching,
    onAnalyze,
    settings.motionThreshold,
    settings.providerMode,
    settings.settleDelayMs,
    settings.watchIntervalSec,
  ]);

  return (
    <div className="bento-card overflow-hidden flex flex-col">
      {/* Tile Top Header */}
      <div className="px-4 py-3 border-b border-[#ECEEE8] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`w-2.5 h-2.5 rounded-full shrink-0 ${
              isWatching ? 'bg-[#D8F738] ring-4 ring-[#D8F738]/35' : 'bg-emerald-500'
            }`}
          />
          {editingName ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (draftName.trim()) onRename(cam.id, draftName.trim());
                setEditingName(false);
              }}
              className="flex items-center gap-1"
            >
              <input
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                autoFocus
                onBlur={() => {
                  if (draftName.trim()) onRename(cam.id, draftName.trim());
                  setEditingName(false);
                }}
                className="bg-[#F5F5F2] border border-[#161716] rounded-lg px-2 py-0.5 text-xs font-semibold text-[#161716] focus:outline-none"
              />
            </form>
          ) : (
            <button
              onClick={() => {
                setDraftName(cam.label);
                setEditingName(true);
              }}
              className="text-xs font-bold text-[#161716] hover:underline truncate flex items-center gap-1 cursor-pointer"
              title="Rename camera angle"
            >
              <span className="truncate">{cam.label}</span>
              <Pencil className="w-3 h-3 text-[#8E9289] shrink-0" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {cam.kind === 'webcam' && (
            <div className="hidden sm:flex items-center gap-1.5 font-mono text-[10px] text-[#6F736B]">
              <span>MOT</span>
              <div className="w-10 h-1.5 rounded-full bg-[#ECEEE8] overflow-hidden">
                <div
                  className="h-full bg-[#161716] transition-all duration-150"
                  style={{ width: `${Math.min(100, motionScore * 2)}%` }}
                />
              </div>
            </div>
          )}

          <button
            onClick={() => {
              const frame = captureFrame();
              if (frame) void onAnalyze(cam, frame, changeBbox);
            }}
            disabled={isBusy}
            className="px-2.5 py-1 rounded-full bg-[#161716] hover:bg-[#2A2C2A] disabled:opacity-40 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition"
          >
            {isBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3 text-[#D8F738]" />}
            Scan
          </button>

          <button
            onClick={() => {
              const frame = captureFrame();
              if (frame) void onCheckpoint(cam, frame);
            }}
            title="Save diff checkpoint from this angle"
            className="p-1.5 rounded-full bg-[#F5F5F2] hover:bg-[#D8F738] text-[#161716] cursor-pointer transition"
          >
            <BookmarkPlus className="w-3.5 h-3.5" />
          </button>

          <button
            onClick={() => onDisconnect(cam.id)}
            title="Disconnect camera"
            className="p-1.5 rounded-full bg-[#F5F5F2] hover:bg-rose-100 text-[#6F736B] hover:text-rose-600 cursor-pointer transition"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Video Surface */}
      <div className="relative aspect-video bg-[#111211] overflow-hidden">
        {cam.kind === 'webcam' ? (
          <video ref={videoRef} playsInline muted className="w-full h-full object-cover" />
        ) : (
          <img
            ref={imgRef}
            src={cam.snapshotUrl}
            crossOrigin="anonymous"
            alt={cam.label}
            className="w-full h-full object-cover"
          />
        )}

        {/* SVG Zone + Detection Overlay */}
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
              const p0 = zone.polygon[0];
              return (
                <g key={zone.id}>
                  <polygon
                    points={pts}
                    fill={zone.color}
                    fillOpacity={0.14}
                    stroke={zone.color}
                    strokeWidth={2}
                    strokeDasharray="6 4"
                  />
                  {p0 && (
                    <text
                      x={p0.x * 1000 + 8}
                      y={Math.max(22, p0.y * 562.5 + 20)}
                      fill="#FFFFFF"
                      fontSize="13"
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
              stroke="#D8F738"
              strokeWidth={2.5}
              strokeDasharray="8 4"
            />
          )}

          {detections.map((det, idx) => {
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
                  fill="#D8F738"
                  fillOpacity={0.18}
                  stroke="#D8F738"
                  strokeWidth={3}
                  rx={6}
                />
                <rect
                  x={x}
                  y={Math.max(0, y - 24)}
                  width={Math.max(120, det.toolName.length * 9 + 52)}
                  height={22}
                  fill="#161716"
                  rx={6}
                />
                <text
                  x={x + 8}
                  y={Math.max(15, y - 8)}
                  fill="#D8F738"
                  fontSize="12"
                  fontFamily="JetBrains Mono, monospace"
                  fontWeight="700"
                >
                  {det.toolName} {Math.round(det.confidence * 100)}%
                </text>
              </g>
            );
          })}
        </svg>

        <div className="absolute bottom-2.5 left-2.5 px-2.5 py-1 rounded-full bg-[#161716]/80 text-white/90 font-mono text-[10px] backdrop-blur-sm">
          {cam.angleNote}
        </div>
      </div>
    </div>
  );
};

export const WatchConsole: React.FC<WatchConsoleProps> = ({
  settings,
  zones,
  tools,
  events,
  checkpoints,
  latestScan,
  activeLocalModel,
  cameras,
  availableDevices,
  cameraError,
  onConnectWebcam,
  onAddNetworkCamera,
  onAddPhotoFeed,
  onRenameCamera,
  onDisconnectCamera,
  onRefreshAll,
  onNavigate,
}) => {
  const [isWatching, setIsWatching] = useState(false);
  const [showZones, setShowZones] = useState(true);
  const [gridLayout, setGridLayout] = useState<'auto' | 'single' | 'split'>('auto');
  const [busyCameras, setBusyCameras] = useState<Record<string, boolean>>({});
  const [detectionsByCam, setDetectionsByCam] = useState<Record<string, AnalyzeFrameDetection[]>>({});
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Add camera modal/drawer inline
  const [showAddCam, setShowAddCam] = useState(false);
  const [selectedDevice, setSelectedDevice] = useState('');
  const [customCamLabel, setCustomCamLabel] = useState('');
  const [ipCamUrl, setIpCamUrl] = useState('');
  const [ipCamLabel, setIpCamLabel] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Quick manual log
  const [showManualLog, setShowManualLog] = useState(false);
  const [manualTool, setManualTool] = useState('');
  const [manualLocation, setManualLocation] = useState('');

  // Store capture functions per camera for periodic auto-checkpoints
  const captureFnsRef = useRef<Map<string, () => string | null>>(new Map());
  const registerCaptureFn = useCallback((id: string, fn: (() => string | null) | null) => {
    if (fn) captureFnsRef.current.set(id, fn);
    else captureFnsRef.current.delete(id);
  }, []);

  const handleAnalyzeCameraFrame = useCallback(
    async (cam: ConnectedCamera, dataUrl: string, boxHint: NormalizedBox | null) => {
      if (busyCameras[cam.id]) return;
      setBusyCameras((prev) => ({ ...prev, [cam.id]: true }));
      setErrorBanner(null);

      try {
        if (settings.providerMode === 'local-trained') {
          if (!localClassifier.isLoaded()) {
            setErrorBanner(
              'No trained local model loaded yet. Train one in "Train Local Model" or switch provider mode in Settings.'
            );
            return;
          }

          const img = new Image();
          await new Promise<void>((resolve, reject) => {
            img.onload = () => resolve();
            img.onerror = () => reject(new Error('Image load failed'));
            img.src = dataUrl;
          });

          const cropUrl = boxHint ? cropElementToDataUrl(img, boxHint, 224) : null;
          const target = cropUrl
            ? await new Promise<HTMLImageElement>((resolve) => {
                const cImg = new Image();
                cImg.onload = () => resolve(cImg);
                cImg.src = cropUrl;
              })
            : img;

          const preds = await localClassifier.predict(target);
          const topTool = preds.find((p) => p.kind === 'tool' && p.confidence >= 0.42);
          if (!topTool) {
            setStatusBanner(
              `${cam.label}: no trained tool above 42% confidence${
                preds[0] ? ` (closest: ${preds[0].name} ${Math.round(preds[0].confidence * 100)}%)` : ''
              }.`
            );
            return;
          }

          const zone = resolveZoneForBox(boxHint, zones);
          const locDesc = zone
            ? `${zone.name}${zone.landmarkNote ? ` (${zone.landmarkNote})` : ''} · via ${cam.label}`
            : `visible in ${cam.label}`;

          await api.recordEvent({
            toolName: topTool.name,
            action: boxHint ? 'placed' : 'spotted',
            locationDescription: locDesc,
            zoneId: zone?.id ?? null,
            zoneName: zone?.name ?? null,
            confidence: topTool.confidence,
            source: 'local-trained',
            imageDataUrl: dataUrl,
            cropDataUrl: cropUrl ?? undefined,
            bbox: boxHint ?? { x: 0.25, y: 0.25, w: 0.5, h: 0.5 },
            rawSummary: `Local model matched ${topTool.name} via ${cam.label}`,
          });

          setDetectionsByCam((prev) => ({
            ...prev,
            [cam.id]: [
              {
                toolName: topTool.name,
                action: boxHint ? 'placed' : 'spotted',
                locationDescription: locDesc,
                zoneName: zone?.name ?? null,
                confidence: topTool.confidence,
                bbox: boxHint ?? { x: 0.25, y: 0.25, w: 0.5, h: 0.5 },
              },
            ],
          }));
          setStatusBanner(`Logged ${topTool.name} at ${locDesc}`);
          await onRefreshAll();
          return;
        }

        const result = await api.analyzeFrame({
          imageDataUrl: dataUrl,
          providerOverride: settings.providerMode === 'ollama' ? 'ollama' : 'huggingface',
          changeBbox: boxHint,
          cameraLabel: cam.label,
        });

        setDetectionsByCam((prev) => ({ ...prev, [cam.id]: result.detections }));
        setStatusBanner(
          `${cam.label} (${result.provider.toUpperCase()}, ${(result.latencyMs / 1000).toFixed(1)}s): ${result.summary}`
        );
        await onRefreshAll();
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Frame analysis failed');
      } finally {
        setBusyCameras((prev) => ({ ...prev, [cam.id]: false }));
      }
    },
    [busyCameras, onRefreshAll, settings.providerMode, zones]
  );

  const handleSaveCheckpoint = useCallback(
    async (cam: ConnectedCamera, dataUrl: string, customLabel?: string) => {
      try {
        const cp = await api.createCheckpoint({
          label:
            customLabel ||
            `${cam.label} · ${new Date().toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            })}`,
          cameraId: cam.id,
          cameraLabel: cam.label,
          imageDataUrl: dataUrl,
        });
        setStatusBanner(`Saved workspace checkpoint #${cp.shortHash} (${cp.label})`);
        await onRefreshAll();
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Checkpoint save failed');
      }
    },
    [onRefreshAll]
  );

  // Automatic interval checkpoints for Git-style Workspace Diff while watching
  useEffect(() => {
    if (!isWatching || cameras.length === 0) return;
    const ms = Math.max(1, settings.checkpointIntervalMin || 10) * 60 * 1000;
    const timer = window.setInterval(() => {
      const primaryCam = cameras[0];
      const cap = captureFnsRef.current.get(primaryCam.id);
      const dataUrl = cap?.();
      if (dataUrl) {
        void handleSaveCheckpoint(
          primaryCam,
          dataUrl,
          `Auto · ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
        );
      }
    }, ms);
    return () => window.clearInterval(timer);
  }, [cameras, handleSaveCheckpoint, isWatching, settings.checkpointIntervalMin]);

  const handleSaveAllCheckpoints = async () => {
    for (const cam of cameras) {
      const dataUrl = captureFnsRef.current.get(cam.id)?.();
      if (dataUrl) await handleSaveCheckpoint(cam, dataUrl);
    }
  };

  const handlePhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      onAddPhotoFeed(String(reader.result), customCamLabel.trim() || file.name.replace(/\.[^.]+$/, ''));
      setCustomCamLabel('');
      setShowAddCam(false);
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleManualLogSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualTool.trim() || !manualLocation.trim()) return;
    const primarySnap = cameras[0] ? captureFnsRef.current.get(cameras[0].id)?.() : undefined;
    await api.recordEvent({
      toolName: manualTool.trim(),
      action: 'placed',
      locationDescription: manualLocation.trim(),
      confidence: 1,
      source: 'manual',
      imageDataUrl: primarySnap ?? undefined,
    });
    setManualTool('');
    setManualLocation('');
    setShowManualLog(false);
    await onRefreshAll();
  };

  const trackedCount = tools.filter((t) => t.lastSeenLocation).length;
  const gridColsClass =
    gridLayout === 'single' || cameras.length <= 1
      ? 'grid-cols-1'
      : 'grid-cols-1 md:grid-cols-2';

  return (
    <div className="space-y-5">
      {/* TOP BENTO OVERVIEW STRIP (Inspired by iDraft + Whale Loans) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Obsidian Hero Card */}
        <div className="lg:col-span-5 bento-obsidian p-5 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-xs font-medium text-white/60">Bench Overview</p>
              <div className="flex items-baseline gap-5 mt-1.5">
                <div>
                  <span className="text-4xl font-extrabold tracking-tight">{trackedCount}</span>
                  <span className="text-xs text-white/55 ml-2">tools located</span>
                </div>
                <div className="border-l border-white/15 pl-5">
                  <span className="text-4xl font-extrabold tracking-tight text-[#D8F738]">
                    {cameras.length}
                  </span>
                  <span className="text-xs text-white/55 ml-2">
                    cam{cameras.length === 1 ? '' : 's'} live
                  </span>
                </div>
              </div>
            </div>
            <button
              onClick={() => onNavigate('diff')}
              className="px-3 py-1.5 rounded-full bg-white/10 hover:bg-white/20 text-[11px] font-mono text-white cursor-pointer transition"
            >
              {checkpoints.length} diffs
            </button>
          </div>

          {/* 3 White Inner Mini-Metric Cards (Signature iDraft Bento Pattern) */}
          <div className="grid grid-cols-3 gap-2.5">
            <button
              onClick={() => onNavigate('ledger')}
              className="rounded-2xl bg-white text-[#161716] p-3 text-left hover:scale-[1.02] transition cursor-pointer"
            >
              <p className="text-xl font-extrabold leading-none">{tools.length}</p>
              <p className="text-[11px] font-medium text-[#6F736B] mt-1">Catalog</p>
            </button>
            <button
              onClick={() => onNavigate('scan')}
              className="rounded-2xl bg-white text-[#161716] p-3 text-left hover:scale-[1.02] transition cursor-pointer"
            >
              <p className="text-xl font-extrabold leading-none">{zones.length}</p>
              <p className="text-[11px] font-medium text-[#6F736B] mt-1">Zones</p>
            </button>
            <button
              onClick={() => onNavigate('train')}
              className="rounded-2xl bg-white text-[#161716] p-3 text-left hover:scale-[1.02] transition cursor-pointer"
            >
              <p className="text-xl font-extrabold leading-none">
                {activeLocalModel ? `${Math.round(activeLocalModel.finalAccuracy * 100)}%` : '—'}
              </p>
              <p className="text-[11px] font-medium text-[#6F736B] mt-1">Local AI</p>
            </button>
          </div>
        </div>

        {/* Spatial Context Card */}
        <div className="lg:col-span-4 bento-card p-5 flex flex-col justify-between gap-3">
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-full bg-[#F5F5F2] flex items-center justify-center">
                  <Compass className="w-4 h-4 text-[#161716]" />
                </div>
                <span className="text-sm font-bold text-[#161716]">Spatial Context</span>
              </div>
              <span
                className={`font-mono text-[10px] px-2.5 py-1 rounded-full font-semibold ${
                  latestScan
                    ? 'bg-[#E7F4E8] text-emerald-900'
                    : 'bg-[#FBF4DF] text-amber-900'
                }`}
              >
                {latestScan ? `${latestScan.landmarks.length} LANDMARKS` : 'NOT SCANNED'}
              </span>
            </div>

            <p className="text-xs text-[#5A5E56] mt-3 leading-relaxed line-clamp-3">
              {latestScan
                ? latestScan.spatialSummary
                : 'Scan 2–4 angles of your workspace before working so Tool Buddy knows tables, doors, mats, and shelves.'}
            </p>
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-[#ECEEE8]">
            <span className="font-mono text-[10px] text-[#868B82]">
              {latestScan ? formatRelativeTime(latestScan.createdAt) : 'Step 1 recommended'}
            </span>
            <button
              onClick={() => onNavigate('scan')}
              className="px-3.5 py-1.5 rounded-full bg-[#161716] hover:bg-[#2B2D2B] text-white text-xs font-semibold cursor-pointer transition"
            >
              {latestScan ? 'Rescan Room' : 'Scan Workspace'}
            </button>
          </div>
        </div>

        {/* Live Watch & Checkpoint Deck Card */}
        <div className="lg:col-span-3 bento-card p-5 flex flex-col justify-between gap-3">
          <div>
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold text-[#161716]">Watch Controls</span>
              <span
                className={`w-2.5 h-2.5 rounded-full ${
                  isWatching && cameras.length > 0
                    ? 'bg-[#D8F738] ring-4 ring-[#D8F738]/40'
                    : 'bg-[#D0D3CB]'
                }`}
              />
            </div>
            <p className="text-xs text-[#6F736B] mt-1">
              Auto-checkpoints every {settings.checkpointIntervalMin}m for Git-style diffing.
            </p>
          </div>

          <div className="space-y-2">
            <button
              onClick={async () => {
                if (cameras.length === 0) {
                  const cam = await onConnectWebcam();
                  if (cam) setIsWatching(true);
                } else {
                  setIsWatching((w) => !w);
                }
              }}
              className={`w-full py-2.5 rounded-full font-bold text-xs flex items-center justify-center gap-2 cursor-pointer transition ${
                isWatching && cameras.length > 0
                  ? 'bg-[#D8F738] hover:bg-[#cae92b] text-[#161716]'
                  : 'bg-[#161716] hover:bg-[#2A2C2A] text-white'
              }`}
            >
              <Activity className="w-4 h-4" />
              {isWatching && cameras.length > 0
                ? 'Watching · Pause'
                : cameras.length === 0
                  ? 'Connect & Watch'
                  : 'Start Auto-Watch'}
            </button>

            <button
              onClick={() => void handleSaveAllCheckpoints()}
              disabled={cameras.length === 0}
              className="w-full py-2 rounded-full bg-[#F5F5F2] hover:bg-[#E7E9E3] disabled:opacity-40 text-[#161716] text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition"
            >
              <BookmarkPlus className="w-3.5 h-3.5" />
              Save Diff Checkpoint
            </button>
          </div>
        </div>
      </div>

      {/* MAIN BODY: MULTI-CAM VIEWPORT (8 cols) + LIVE TIMELINE (4 cols) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div className="xl:col-span-8 space-y-4">
          {/* Camera Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <div className="flex items-center gap-2">
              <h2 className="text-base font-bold text-[#161716]">
                Connected Cameras ({cameras.length})
              </h2>
              <button
                onClick={() => setShowAddCam((v) => !v)}
                className="px-3 py-1 rounded-full bg-[#161716] hover:bg-[#2B2D2B] text-white text-xs font-semibold flex items-center gap-1 cursor-pointer transition"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Angle
              </button>
            </div>

            <div className="flex items-center gap-2">
              <div className="flex items-center bg-white rounded-full p-1 border border-[#E2E4DE]">
                <button
                  onClick={() => setGridLayout('single')}
                  title="Single focus"
                  className={`p-1.5 rounded-full cursor-pointer transition ${
                    gridLayout === 'single' ? 'bg-[#161716] text-white' : 'text-[#6F736B]'
                  }`}
                >
                  <Square className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => setGridLayout('split')}
                  title="Split 2-cam"
                  className={`p-1.5 rounded-full cursor-pointer transition ${
                    gridLayout === 'split' ? 'bg-[#161716] text-white' : 'text-[#6F736B]'
                  }`}
                >
                  <Columns2 className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => setGridLayout('auto')}
                  title="Auto multi-cam grid"
                  className={`p-1.5 rounded-full cursor-pointer transition ${
                    gridLayout === 'auto' ? 'bg-[#161716] text-white' : 'text-[#6F736B]'
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                </button>
              </div>

              <button
                onClick={() => setShowZones((v) => !v)}
                className={`px-3 py-1.5 rounded-full text-xs font-semibold border flex items-center gap-1.5 cursor-pointer transition ${
                  showZones
                    ? 'bg-[#161716] text-white border-[#161716]'
                    : 'bg-white text-[#5A5E56] border-[#E2E4DE]'
                }`}
              >
                {showZones ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                Zones
              </button>
            </div>
          </div>

          {/* Add Camera Drawer */}
          <AnimatePresence>
            {showAddCam && (
              <motion.div
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                className="bento-card p-5 space-y-4"
              >
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-bold text-[#161716]">Connect Another Camera Angle</h3>
                    <p className="text-xs text-[#6F736B]">
                      Run multiple USB/built-in webcams simultaneously, link a phone/IP snapshot URL, or
                      upload a bench photo.
                    </p>
                  </div>
                  <button
                    onClick={() => setShowAddCam(false)}
                    className="w-7 h-7 rounded-full bg-[#F5F5F2] flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {/* Option 1: USB / Built-in Webcam */}
                  <div className="rounded-2xl bg-[#F7F7F4] border border-[#E6E8E2] p-3.5 space-y-2.5">
                    <div className="flex items-center gap-2 text-xs font-bold text-[#161716]">
                      <Video className="w-4 h-4" />
                      USB / Built-in Webcam
                    </div>
                    <select
                      value={selectedDevice}
                      onChange={(e) => setSelectedDevice(e.target.value)}
                      className="w-full bg-white border border-[#DCDFD8] rounded-xl px-2.5 py-2 text-xs text-[#161716]"
                    >
                      <option value="">Default available camera</option>
                      {availableDevices.map((d) => (
                        <option key={d.deviceId} value={d.deviceId}>
                          {d.label}
                        </option>
                      ))}
                    </select>
                    <input
                      value={customCamLabel}
                      onChange={(e) => setCustomCamLabel(e.target.value)}
                      placeholder="Angle name (e.g. Door Table)"
                      className="w-full bg-white border border-[#DCDFD8] rounded-xl px-2.5 py-1.5 text-xs"
                    />
                    <button
                      onClick={async () => {
                        await onConnectWebcam(selectedDevice || undefined, customCamLabel || undefined);
                        setCustomCamLabel('');
                        setShowAddCam(false);
                      }}
                      className="w-full py-2 rounded-full bg-[#161716] hover:bg-[#2B2D2B] text-white text-xs font-semibold cursor-pointer"
                    >
                      Connect Webcam
                    </button>
                  </div>

                  {/* Option 2: Phone / IP Camera URL */}
                  <div className="rounded-2xl bg-[#F7F7F4] border border-[#E6E8E2] p-3.5 space-y-2.5">
                    <div className="flex items-center gap-2 text-xs font-bold text-[#161716]">
                      <Globe className="w-4 h-4" />
                      Phone / IP Camera Feed
                    </div>
                    <input
                      value={ipCamUrl}
                      onChange={(e) => setIpCamUrl(e.target.value)}
                      placeholder="DroidCam: http://192.168.1.50:4747/video"
                      className="w-full bg-white border border-[#DCDFD8] rounded-xl px-2.5 py-2 text-xs font-mono"
                    />
                    <input
                      value={ipCamLabel}
                      onChange={(e) => setIpCamLabel(e.target.value)}
                      placeholder="Angle name (e.g. Phone Overhead)"
                      className="w-full bg-white border border-[#DCDFD8] rounded-xl px-2.5 py-1.5 text-xs"
                    />
                    <button
                      onClick={() => {
                        if (!ipCamUrl.trim()) return;
                        onAddNetworkCamera(ipCamUrl, ipCamLabel || 'Phone Camera');
                        setIpCamUrl('');
                        setIpCamLabel('');
                        setShowAddCam(false);
                      }}
                      disabled={!ipCamUrl.trim()}
                      className="w-full py-2 rounded-full bg-[#161716] hover:bg-[#2B2D2B] disabled:opacity-35 text-white text-xs font-semibold cursor-pointer"
                    >
                      Add Network Cam
                    </button>
                  </div>

                  {/* Option 3: Upload Photo Feed */}
                  <div className="rounded-2xl bg-[#F7F7F4] border border-[#E6E8E2] p-3.5 flex flex-col justify-between gap-2.5">
                    <div>
                      <div className="flex items-center gap-2 text-xs font-bold text-[#161716]">
                        <ImageUp className="w-4 h-4" />
                        Test with Photo Feed
                      </div>
                      <p className="text-[11px] text-[#6F736B] mt-1.5 leading-relaxed">
                        Upload any bench photo to simulate a camera angle, run VLM analysis, or save diff
                        checkpoints.
                      </p>
                    </div>
                    <button
                      onClick={() => fileInputRef.current?.click()}
                      className="w-full py-2 rounded-full bg-white border border-[#161716] hover:bg-[#161716] hover:text-white text-[#161716] text-xs font-semibold cursor-pointer transition"
                    >
                      Choose Image
                    </button>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            onChange={handlePhotoUpload}
            className="hidden"
          />

          {/* Status / Error Toast */}
          {(statusBanner || errorBanner || cameraError) && (
            <div
              className={`rounded-2xl px-4 py-2.5 text-xs flex items-center justify-between gap-2 ${
                errorBanner || cameraError
                  ? 'bg-[#FBEAE8] text-rose-900 border border-rose-200'
                  : 'bg-[#E7F4E8] text-emerald-950 border border-emerald-200'
              }`}
            >
              <span>{errorBanner || cameraError || statusBanner}</span>
              <button
                onClick={() => {
                  setStatusBanner(null);
                  setErrorBanner(null);
                }}
                className="opacity-60 hover:opacity-100 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Multi-Camera Bento Grid */}
          {cameras.length === 0 ? (
            <div className="bento-dashed p-10 text-center flex flex-col items-center justify-center min-h-[340px]">
              <div className="w-14 h-14 rounded-2xl bg-[#161716] text-[#D8F738] flex items-center justify-center mb-4">
                <Camera className="w-6 h-6" />
              </div>
              <h3 className="text-lg font-bold text-[#161716]">Connect your first camera</h3>
              <p className="text-xs text-[#6F736B] max-w-md mt-1.5 leading-relaxed">
                Start your webcam to watch your bench, connect a second USB/phone camera for side tables,
                or upload a photo to test immediately.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2.5 mt-5">
                <button
                  onClick={() => void onConnectWebcam()}
                  className="px-5 py-2.5 rounded-full bg-[#161716] hover:bg-[#2B2D2B] text-white text-xs font-bold flex items-center gap-2 cursor-pointer transition"
                >
                  <Camera className="w-4 h-4 text-[#D8F738]" />
                  Enable Primary Camera
                </button>
                <button
                  onClick={() => setShowAddCam(true)}
                  className="px-4 py-2.5 rounded-full bg-white border border-[#DCDFD8] hover:border-[#161716] text-[#161716] text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add IP Cam / Photo
                </button>
              </div>
            </div>
          ) : (
            <div className={`grid ${gridColsClass} gap-4`}>
              {cameras.map((cam) => (
                <CameraFeedTile
                  key={cam.id}
                  cam={cam}
                  isWatching={isWatching}
                  showZones={showZones}
                  zones={zones}
                  settings={settings}
                  isBusy={!!busyCameras[cam.id]}
                  detections={detectionsByCam[cam.id] ?? []}
                  onAnalyze={handleAnalyzeCameraFrame}
                  onCheckpoint={handleSaveCheckpoint}
                  onRename={onRenameCamera}
                  onDisconnect={onDisconnectCamera}
                  registerCaptureFn={registerCaptureFn}
                />
              ))}

              {/* Signature iDraft Dashed "+ Add Camera Angle" Slot */}
              <button
                onClick={() => setShowAddCam(true)}
                className="bento-dashed min-h-[200px] flex flex-col items-center justify-center gap-2 text-[#5A5E56] hover:text-[#161716] hover:border-[#161716] cursor-pointer transition p-6"
              >
                <div className="w-10 h-10 rounded-full bg-white border border-[#DCDFD8] flex items-center justify-center">
                  <Plus className="w-4 h-4" />
                </div>
                <span className="text-xs font-bold">Connect another camera angle</span>
                <span className="text-[11px] text-[#868B82]">USB webcam, phone IP cam, or photo</span>
              </button>
            </div>
          )}
        </div>

        {/* RIGHT 4 COLS: LIVE SIGHTINGS STREAM */}
        <div className="xl:col-span-4">
          <div className="bento-card flex flex-col h-full min-h-[480px] max-h-[760px] overflow-hidden">
            <div className="px-5 py-4 border-b border-[#ECEEE8] flex items-center justify-between">
              <div>
                <h2 className="text-sm font-bold text-[#161716]">Recent Placements</h2>
                <p className="font-mono text-[11px] text-[#868B82]">
                  {events.length} logged event{events.length === 1 ? '' : 's'}
                </p>
              </div>
              <button
                onClick={() => setShowManualLog((v) => !v)}
                className="px-3 py-1.5 rounded-full bg-[#F5F5F2] hover:bg-[#161716] hover:text-white text-[#161716] text-xs font-semibold flex items-center gap-1 cursor-pointer transition"
              >
                <Plus className="w-3.5 h-3.5" />
                Log
              </button>
            </div>

            <AnimatePresence>
              {showManualLog && (
                <motion.form
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  onSubmit={handleManualLogSubmit}
                  className="px-5 py-3.5 border-b border-[#ECEEE8] bg-[#F7F7F4] space-y-2 overflow-hidden"
                >
                  <input
                    value={manualTool}
                    onChange={(e) => setManualTool(e.target.value)}
                    placeholder="Tool (e.g. Tweezers)"
                    className="w-full bg-white border border-[#DCDFD8] rounded-xl px-3 py-2 text-xs focus:outline-none focus:border-[#161716]"
                  />
                  <input
                    value={manualLocation}
                    onChange={(e) => setManualLocation(e.target.value)}
                    placeholder="Location (e.g. beside the brown table beside the door)"
                    className="w-full bg-white border border-[#DCDFD8] rounded-xl px-3 py-2 text-xs focus:outline-none focus:border-[#161716]"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowManualLog(false)}
                      className="text-xs text-[#6F736B] px-2 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="px-3.5 py-1.5 rounded-full bg-[#161716] text-white text-xs font-semibold cursor-pointer"
                    >
                      Save
                    </button>
                  </div>
                </motion.form>
              )}
            </AnimatePresence>

            <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5">
              {events.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center px-5 py-12">
                  <div className="w-11 h-11 rounded-2xl bg-[#F5F5F2] flex items-center justify-center mb-3">
                    <MapPin className="w-5 h-5 text-[#868B82]" />
                  </div>
                  <p className="text-sm font-semibold text-[#161716]">No sightings yet</p>
                  <p className="text-xs text-[#868B82] mt-1">
                    Connect a camera and click Scan, or click <strong>+ Log</strong> to add your first
                    placement.
                  </p>
                </div>
              ) : (
                events.map((ev) => {
                  const pill = ACTION_PILL[ev.action] ?? ACTION_PILL.spotted;
                  return (
                    <div
                      key={ev.id}
                      className="rounded-2xl border border-[#ECEEE8] bg-[#FAFAF8] hover:bg-white hover:border-[#D4D7CF] p-3 transition group"
                    >
                      <div className="flex gap-3">
                        {ev.snapshotUrl && (
                          <img
                            src={ev.snapshotUrl}
                            alt={ev.toolName}
                            className="w-16 h-12 rounded-xl object-cover border border-[#E2E4DE] shrink-0"
                          />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="text-xs font-bold text-[#161716] truncate">
                              {ev.toolName}
                            </span>
                            <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${pill.cls}`}>
                              {pill.label}
                            </span>
                          </div>
                          <p className="text-xs text-[#555952] mt-0.5 leading-snug">
                            {ev.locationDescription}
                          </p>
                          <div className="flex items-center justify-between mt-1.5 font-mono text-[10px] text-[#8E9289]">
                            <span>
                              {formatRelativeTime(ev.createdAt)} · {ev.source}
                            </span>
                            <button
                              onClick={async () => {
                                await api.deleteEvent(ev.id);
                                await onRefreshAll();
                              }}
                              className="opacity-0 group-hover:opacity-100 text-rose-500 cursor-pointer transition"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
