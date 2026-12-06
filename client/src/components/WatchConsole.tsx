import React, { useCallback, useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Activity,
  BookmarkPlus,
  Camera,
  Eye,
  EyeOff,
  Globe,
  ImageUp,
  ListChecks,
  Loader2,
  MapPin,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import type {
  AnalyzeFrameDetection,
  NormalizedBox,
  PublicSettings,
  SightingEvent,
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
  events: SightingEvent[];
  cameras: ConnectedCamera[];
  availableDevices: AvailableCameraDevice[];
  cameraError: string | null;
  onConnectWebcam: (deviceId?: string, label?: string) => Promise<ConnectedCamera | null>;
  onAddNetworkCamera: (url: string, label: string) => ConnectedCamera | null;
  onAddPhotoFeed: (dataUrl: string, label?: string) => ConnectedCamera | null;
  onRenameCamera: (id: string, label: string) => void;
  onDisconnectCamera: (id: string) => void;
  onRefreshAll: () => Promise<void>;
}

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
    <div className="bento-card overflow-hidden">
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
            >
              <input
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                autoFocus
                onBlur={() => {
                  if (draftName.trim()) onRename(cam.id, draftName.trim());
                  setEditingName(false);
                }}
                className="bg-[#F5F5F2] border border-[#161716] rounded-lg px-2 py-0.5 text-xs font-semibold focus:outline-none"
              />
            </form>
          ) : (
            <button
              onClick={() => {
                setDraftName(cam.label);
                setEditingName(true);
              }}
              className="text-xs font-bold text-[#161716] hover:underline truncate flex items-center gap-1 cursor-pointer"
            >
              <span className="truncate">{cam.label}</span>
              <Pencil className="w-3 h-3 text-[#8E9289] shrink-0" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {cam.kind === 'webcam' && isWatching && (
            <span className="font-mono text-[10px] text-[#6F736B] hidden sm:inline">
              MOT {motionScore}
            </span>
          )}
          <button
            onClick={() => {
              const frame = captureFrame();
              if (frame) void onAnalyze(cam, frame, changeBbox);
            }}
            disabled={isBusy}
            className="px-3 py-1 rounded-full bg-[#161716] hover:bg-[#2A2C2A] disabled:opacity-40 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
          >
            {isBusy ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <Sparkles className="w-3 h-3 text-[#D8F738]" />
            )}
            Scan Now
          </button>
          <button
            onClick={() => {
              const frame = captureFrame();
              if (frame) void onCheckpoint(cam, frame);
            }}
            title="Save Diff Checkpoint"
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

          {detections.map((det, idx) => {
            if (!det.bbox) return null;
            const x = det.bbox.x * 1000;
            const y = det.bbox.y * 562.5;
            return (
              <g key={`${det.toolName}-${idx}`}>
                <rect
                  x={x}
                  y={y}
                  width={det.bbox.w * 1000}
                  height={det.bbox.h * 562.5}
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
      </div>
    </div>
  );
};

export const WatchConsole: React.FC<WatchConsoleProps> = ({
  settings,
  zones,
  events,
  cameras,
  availableDevices,
  cameraError,
  onConnectWebcam,
  onAddNetworkCamera,
  onAddPhotoFeed,
  onRenameCamera,
  onDisconnectCamera,
  onRefreshAll,
}) => {
  const [isWatching, setIsWatching] = useState(false);
  const [showZones, setShowZones] = useState(true);
  const [showAddModal, setShowAddModal] = useState(false);
  const [showLogDrawer, setShowLogDrawer] = useState(false);
  const [busyCameras, setBusyCameras] = useState<Record<string, boolean>>({});
  const [detectionsByCam, setDetectionsByCam] = useState<Record<string, AnalyzeFrameDetection[]>>(
    {}
  );
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Add-camera modal fields
  const [addMode, setAddMode] = useState<'webcam' | 'phone' | 'photo'>('webcam');
  const [selectedDevice, setSelectedDevice] = useState('');
  const [camLabel, setCamLabel] = useState('');
  const [ipUrl, setIpUrl] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const captureFnsRef = useRef<Map<string, () => string | null>>(new Map());
  const registerCaptureFn = useCallback((id: string, fn: (() => string | null) | null) => {
    if (fn) captureFnsRef.current.set(id, fn);
    else captureFnsRef.current.delete(id);
  }, []);

  const handleAnalyze = useCallback(
    async (cam: ConnectedCamera, dataUrl: string, boxHint: NormalizedBox | null) => {
      if (busyCameras[cam.id]) return;
      setBusyCameras((prev) => ({ ...prev, [cam.id]: true }));
      setToast(null);
      try {
        if (settings.providerMode === 'local-trained') {
          if (!localClassifier.isLoaded()) {
            setToast({
              kind: 'err',
              text: 'No local model trained yet. Train one in Train Local AI or switch to Hybrid in Settings.',
            });
            return;
          }
          const img = new Image();
          await new Promise<void>((res, rej) => {
            img.onload = () => res();
            img.onerror = () => rej(new Error('Image load error'));
            img.src = dataUrl;
          });
          const cropUrl = boxHint ? cropElementToDataUrl(img, boxHint, 224) : null;
          const target = cropUrl
            ? await new Promise<HTMLImageElement>((res) => {
                const c = new Image();
                c.onload = () => res(c);
                c.src = cropUrl;
              })
            : img;
          const preds = await localClassifier.predict(target);
          const topTool = preds.find((p) => p.kind === 'tool' && p.confidence >= 0.42);
          if (!topTool) {
            setToast({ kind: 'ok', text: `${cam.label}: no trained tool recognized above 42%.` });
            return;
          }
          const zone = resolveZoneForBox(boxHint, zones);
          const loc = zone ? zone.name : `visible in ${cam.label}`;
          await api.recordEvent({
            toolName: topTool.name,
            action: boxHint ? 'placed' : 'spotted',
            locationDescription: loc,
            zoneId: zone?.id ?? null,
            zoneName: zone?.name ?? null,
            confidence: topTool.confidence,
            source: 'local-trained',
            imageDataUrl: dataUrl,
            cropDataUrl: cropUrl ?? undefined,
            bbox: boxHint ?? { x: 0.25, y: 0.25, w: 0.5, h: 0.5 },
          });
          setDetectionsByCam((prev) => ({
            ...prev,
            [cam.id]: [
              {
                toolName: topTool.name,
                action: boxHint ? 'placed' : 'spotted',
                locationDescription: loc,
                zoneName: zone?.name ?? null,
                confidence: topTool.confidence,
                bbox: boxHint ?? { x: 0.25, y: 0.25, w: 0.5, h: 0.5 },
              },
            ],
          }));
          setToast({ kind: 'ok', text: `Logged ${topTool.name} at ${loc}` });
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
        setToast({ kind: 'ok', text: `${cam.label}: ${result.summary}` });
        await onRefreshAll();
      } catch (err) {
        setToast({ kind: 'err', text: err instanceof Error ? err.message : 'Analysis failed' });
      } finally {
        setBusyCameras((prev) => ({ ...prev, [cam.id]: false }));
      }
    },
    [busyCameras, onRefreshAll, settings.providerMode, zones]
  );

  const handleSaveCheckpoint = useCallback(
    async (cam: ConnectedCamera, dataUrl: string) => {
      try {
        const cp = await api.createCheckpoint({
          label: `${cam.label} · ${new Date().toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
          })}`,
          cameraId: cam.id,
          cameraLabel: cam.label,
          imageDataUrl: dataUrl,
        });
        setToast({ kind: 'ok', text: `Saved diff checkpoint #${cp.shortHash}` });
        await onRefreshAll();
      } catch (err) {
        setToast({ kind: 'err', text: err instanceof Error ? err.message : 'Checkpoint failed' });
      }
    },
    [onRefreshAll]
  );

  // Automatic interval checkpoints while watching
  useEffect(() => {
    if (!isWatching || cameras.length === 0) return;
    const ms = Math.max(1, settings.checkpointIntervalMin || 10) * 60 * 1000;
    const timer = window.setInterval(() => {
      const first = cameras[0];
      const frame = captureFnsRef.current.get(first.id)?.();
      if (frame) void handleSaveCheckpoint(first, frame);
    }, ms);
    return () => window.clearInterval(timer);
  }, [cameras, handleSaveCheckpoint, isWatching, settings.checkpointIntervalMin]);

  const handlePhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      onAddPhotoFeed(String(reader.result), camLabel.trim() || file.name.replace(/\.[^.]+$/, ''));
      setCamLabel('');
      setShowAddModal(false);
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  return (
    <div className="space-y-5">
      {/* SINGLE CLEAN CONTROL BAR */}
      <div className="bento-card px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={async () => {
              if (cameras.length === 0) {
                const cam = await onConnectWebcam();
                if (cam) setIsWatching(true);
              } else {
                setIsWatching((w) => !w);
              }
            }}
            className={`px-5 py-2 rounded-full text-xs font-bold flex items-center gap-2 cursor-pointer transition ${
              isWatching && cameras.length > 0
                ? 'bg-[#D8F738] hover:bg-[#cae92b] text-[#161716]'
                : 'bg-[#161716] hover:bg-[#2B2D2B] text-white'
            }`}
          >
            <Activity className="w-3.5 h-3.5" />
            {isWatching && cameras.length > 0
              ? 'Watching · Pause'
              : cameras.length === 0
                ? 'Connect & Start Watching'
                : 'Start Auto-Watch'}
          </button>

          <button
            onClick={() => setShowAddModal(true)}
            className="px-4 py-2 rounded-full bg-[#F5F5F2] hover:bg-[#E7E9E3] text-[#161716] text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Camera
          </button>

          {cameras.length > 0 && (
            <button
              onClick={async () => {
                const frame = captureFnsRef.current.get(cameras[0].id)?.();
                if (frame) await handleSaveCheckpoint(cameras[0], frame);
              }}
              className="px-4 py-2 rounded-full bg-[#F5F5F2] hover:bg-[#E7E9E3] text-[#161716] text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition"
            >
              <BookmarkPlus className="w-3.5 h-3.5" />
              Save Diff Checkpoint
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setShowZones((v) => !v)}
            className={`px-3.5 py-2 rounded-full text-xs font-semibold flex items-center gap-1.5 border cursor-pointer transition ${
              showZones
                ? 'bg-[#161716] text-white border-[#161716]'
                : 'bg-white text-[#5A5E56] border-[#E2E4DE]'
            }`}
          >
            {showZones ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            Zones
          </button>

          <button
            onClick={() => setShowLogDrawer(true)}
            className="px-3.5 py-2 rounded-full bg-white hover:bg-[#F5F5F2] border border-[#E2E4DE] text-xs font-semibold text-[#161716] flex items-center gap-1.5 cursor-pointer transition"
          >
            <ListChecks className="w-3.5 h-3.5" />
            Log ({events.length})
          </button>
        </div>
      </div>

      {/* Inline Toast */}
      {(toast || cameraError) && (
        <div
          className={`rounded-2xl px-4 py-2.5 text-xs flex items-center justify-between gap-2 ${
            cameraError || toast?.kind === 'err'
              ? 'bg-[#FBEAE8] text-rose-900 border border-rose-200'
              : 'bg-[#E7F4E8] text-emerald-950 border border-emerald-200'
          }`}
        >
          <span>{cameraError || toast?.text}</span>
          <button onClick={() => setToast(null)} className="opacity-60 hover:opacity-100 cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* FULL-FOCUS CAMERA STAGE */}
      {cameras.length === 0 ? (
        <div className="bento-dashed min-h-[420px] flex flex-col items-center justify-center p-10 text-center">
          <div className="w-16 h-16 rounded-2xl bg-[#161716] text-[#D8F738] flex items-center justify-center mb-4">
            <Camera className="w-7 h-7" />
          </div>
          <h2 className="text-xl font-extrabold text-[#161716]">No camera connected yet</h2>
          <p className="text-xs sm:text-sm text-[#6F736B] max-w-md mt-1.5">
            Connect your laptop webcam, a second USB angle, or your phone via DroidCam so Tool Buddy can
            watch where you place tools.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2.5 mt-6">
            <button
              onClick={() => void onConnectWebcam()}
              className="px-5 py-2.5 rounded-full bg-[#161716] hover:bg-[#2B2D2B] text-white text-xs font-bold flex items-center gap-2 cursor-pointer transition"
            >
              <Camera className="w-4 h-4 text-[#D8F738]" />
              Enable Webcam
            </button>
            <button
              onClick={() => {
                setAddMode('phone');
                setShowAddModal(true);
              }}
              className="px-5 py-2.5 rounded-full bg-white border border-[#DCDFD8] hover:border-[#161716] text-[#161716] text-xs font-semibold cursor-pointer transition"
            >
              Connect Phone (DroidCam)
            </button>
          </div>
        </div>
      ) : (
        <div
          className={`grid gap-5 ${
            cameras.length === 1 ? 'grid-cols-1 max-w-4xl' : 'grid-cols-1 lg:grid-cols-2'
          }`}
        >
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
              onAnalyze={handleAnalyze}
              onCheckpoint={handleSaveCheckpoint}
              onRename={onRenameCamera}
              onDisconnect={onDisconnectCamera}
              registerCaptureFn={registerCaptureFn}
            />
          ))}
        </div>
      )}

      {/* ADD CAMERA MODAL (Clean, zero page clutter) */}
      <AnimatePresence>
        {showAddModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setShowAddModal(false)}
            className="fixed inset-0 z-50 bg-[#161716]/45 backdrop-blur-xs flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md bg-white rounded-[28px] border border-[#E2E4DE] shadow-2xl p-6 space-y-5"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-base font-extrabold text-[#161716]">Add Camera Angle</h3>
                <button
                  onClick={() => setShowAddModal(false)}
                  className="w-8 h-8 rounded-full bg-[#F5F5F2] flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* 3-way selector */}
              <div className="grid grid-cols-3 gap-1.5 bg-[#F5F5F2] p-1 rounded-full">
                {[
                  { id: 'webcam' as const, label: 'Webcam', icon: Video },
                  { id: 'phone' as const, label: 'Phone / IP', icon: Globe },
                  { id: 'photo' as const, label: 'Photo', icon: ImageUp },
                ].map((opt) => {
                  const Icon = opt.icon;
                  return (
                    <button
                      key={opt.id}
                      onClick={() => setAddMode(opt.id)}
                      className={`py-2 rounded-full text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition ${
                        addMode === opt.id ? 'bg-[#161716] text-white' : 'text-[#5A5E56]'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              {addMode === 'webcam' && (
                <div className="space-y-3">
                  <select
                    value={selectedDevice}
                    onChange={(e) => setSelectedDevice(e.target.value)}
                    className="w-full bg-[#F5F5F2] border border-[#E2E4DE] rounded-xl px-3 py-2.5 text-xs"
                  >
                    <option value="">Default camera</option>
                    {availableDevices.map((d) => (
                      <option key={d.deviceId} value={d.deviceId}>
                        {d.label}
                      </option>
                    ))}
                  </select>
                  <input
                    value={camLabel}
                    onChange={(e) => setCamLabel(e.target.value)}
                    placeholder="Angle name (e.g. Overhead Bench)"
                    className="w-full bg-[#F5F5F2] border border-[#E2E4DE] rounded-xl px-3 py-2.5 text-xs"
                  />
                  <button
                    onClick={async () => {
                      await onConnectWebcam(selectedDevice || undefined, camLabel || undefined);
                      setCamLabel('');
                      setShowAddModal(false);
                    }}
                    className="w-full py-2.5 rounded-full bg-[#161716] text-white text-xs font-bold cursor-pointer"
                  >
                    Connect Webcam
                  </button>
                </div>
              )}

              {addMode === 'phone' && (
                <div className="space-y-3">
                  <p className="text-xs text-[#6F736B]">
                    Open <strong>DroidCam</strong> on your phone and enter its Wi-Fi URL:
                  </p>
                  <input
                    value={ipUrl}
                    onChange={(e) => setIpUrl(e.target.value)}
                    placeholder="http://192.168.1.50:4747/video"
                    className="w-full bg-[#F5F5F2] border border-[#E2E4DE] rounded-xl px-3 py-2.5 text-xs font-mono"
                  />
                  <input
                    value={camLabel}
                    onChange={(e) => setCamLabel(e.target.value)}
                    placeholder="Angle name (e.g. Side Table & Door)"
                    className="w-full bg-[#F5F5F2] border border-[#E2E4DE] rounded-xl px-3 py-2.5 text-xs"
                  />
                  <button
                    onClick={() => {
                      if (!ipUrl.trim()) return;
                      onAddNetworkCamera(ipUrl, camLabel || 'Phone Camera');
                      setIpUrl('');
                      setCamLabel('');
                      setShowAddModal(false);
                    }}
                    disabled={!ipUrl.trim()}
                    className="w-full py-2.5 rounded-full bg-[#161716] disabled:opacity-35 text-white text-xs font-bold cursor-pointer"
                  >
                    Connect Phone Feed
                  </button>
                </div>
              )}

              {addMode === 'photo' && (
                <div className="space-y-3">
                  <input
                    value={camLabel}
                    onChange={(e) => setCamLabel(e.target.value)}
                    placeholder="Label (optional)"
                    className="w-full bg-[#F5F5F2] border border-[#E2E4DE] rounded-xl px-3 py-2.5 text-xs"
                  />
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    className="w-full py-2.5 rounded-full bg-[#161716] text-white text-xs font-bold cursor-pointer"
                  >
                    Upload Bench Photo
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handlePhotoUpload}
                    className="hidden"
                  />
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* SLIDE-OVER ACTIVITY LOG DRAWER */}
      <AnimatePresence>
        {showLogDrawer && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setShowLogDrawer(false)}
            className="fixed inset-0 z-50 bg-[#161716]/35 backdrop-blur-xs flex justify-end"
          >
            <motion.div
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ type: 'spring', stiffness: 360, damping: 34 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm bg-white h-full shadow-2xl flex flex-col"
            >
              <div className="px-5 py-4 border-b border-[#ECEEE8] flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-extrabold text-[#161716]">Sighting Log</h3>
                  <p className="font-mono text-[10px] text-[#868B82]">{events.length} placements</p>
                </div>
                <button
                  onClick={() => setShowLogDrawer(false)}
                  className="w-8 h-8 rounded-full bg-[#F5F5F2] flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
                {events.length === 0 ? (
                  <div className="py-16 text-center text-xs text-[#868B82]">
                    <MapPin className="w-6 h-6 mx-auto mb-2 opacity-50" />
                    No sightings recorded yet.
                  </div>
                ) : (
                  events.map((ev) => (
                    <div
                      key={ev.id}
                      className="rounded-2xl border border-[#ECEEE8] bg-[#FAFAF8] p-3 flex gap-3 group"
                    >
                      {ev.snapshotUrl && (
                        <img
                          src={ev.snapshotUrl}
                          alt={ev.toolName}
                          className="w-14 h-11 rounded-xl object-cover shrink-0"
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-xs font-bold text-[#161716] truncate">
                            {ev.toolName}
                          </span>
                          <button
                            onClick={async () => {
                              await api.deleteEvent(ev.id);
                              await onRefreshAll();
                            }}
                            className="opacity-0 group-hover:opacity-100 text-rose-500 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                        <p className="text-xs text-[#5A5E56] mt-0.5">{ev.locationDescription}</p>
                        <p className="font-mono text-[10px] text-[#868B82] mt-1">
                          {formatRelativeTime(ev.createdAt)} · {ev.source}
                        </p>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
