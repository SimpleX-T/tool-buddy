import React, { useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  Camera,
  CheckCircle2,
  Compass,
  ImageUp,
  Loader2,
  MapPin,
  Pentagon,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { NormalizedPoint, PublicSettings, WorkspaceScan, WorkspaceZone } from '@shared/types';
import { api, formatRelativeTime } from '../lib/api';
import { useCamera } from '../lib/useCamera';
import { captureElementToDataUrl } from '../lib/vision';

interface WorkspaceScannerProps {
  settings: PublicSettings;
  scans: WorkspaceScan[];
  zones: WorkspaceZone[];
  onRefreshAll: () => Promise<void>;
}

interface PendingAngle {
  id: string;
  angleLabel: string;
  note: string;
  imageDataUrl: string;
}

const ANGLE_PRESETS = [
  'Main Workbench (Center)',
  'Right Side / Door Table',
  'Left Side / Tool Shelf',
  'Back Wall / Pegboard',
  'Floor / Under Desk',
];

export const WorkspaceScanner: React.FC<WorkspaceScannerProps> = ({
  settings,
  scans,
  zones,
  onRefreshAll,
}) => {
  const { videoRef, isStreaming, error: cameraError, startCamera, stopCamera } = useCamera();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Pre-Work Scan state
  const [scanTitle, setScanTitle] = useState('Workshop Baseline Scan');
  const [angleLabel, setAngleLabel] = useState(ANGLE_PRESETS[0]);
  const [angleNote, setAngleNote] = useState('');
  const [pendingAngles, setPendingAngles] = useState<PendingAngle[]>([]);
  const [autoCreateZones, setAutoCreateZones] = useState(true);
  const [recordInitialTools, setRecordInitialTools] = useState(true);
  const [manualSummary, setManualSummary] = useState('');
  const [isScanning, setIsScanning] = useState(false);
  const [scanFeedback, setScanFeedback] = useState<string | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);

  // Interactive Polygon Zone Drawer state
  const [drawingPoints, setDrawingPoints] = useState<NormalizedPoint[]>([]);
  const [zoneName, setZoneName] = useState('');
  const [zoneNote, setZoneNote] = useState('');
  const [savingZone, setSavingZone] = useState(false);

  const baselineImageUrl = scans[0]?.frames[0]?.imageUrl ?? null;

  const captureCurrentAngle = () => {
    if (!videoRef.current || !isStreaming) return;
    const dataUrl = captureElementToDataUrl(videoRef.current, 960, 0.84);
    if (!dataUrl) return;
    setPendingAngles((prev) => {
      const next = [
        ...prev,
        {
          id: `ang_${Date.now()}`,
          angleLabel: angleLabel.trim() || `Angle ${prev.length + 1}`,
          note: angleNote.trim(),
          imageDataUrl: dataUrl,
        },
      ];
      setAngleLabel(ANGLE_PRESETS[next.length % ANGLE_PRESETS.length]);
      setAngleNote('');
      return next;
    });
  };

  const handleUploadAngle = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (!files.length) return;
    files.forEach((file, idx) => {
      const reader = new FileReader();
      reader.onload = () => {
        setPendingAngles((prev) => [
          ...prev,
          {
            id: `ang_${Date.now()}_${idx}`,
            angleLabel: angleLabel.trim() || file.name.replace(/\.[^.]+$/, ''),
            note: angleNote.trim(),
            imageDataUrl: String(reader.result),
          },
        ]);
      };
      reader.readAsDataURL(file);
    });
    e.target.value = '';
  };

  const handleBuildSpatialContext = async () => {
    if (pendingAngles.length === 0) {
      setScanError('Capture or upload at least 1 workspace angle first.');
      return;
    }
    setIsScanning(true);
    setScanError(null);
    setScanFeedback(null);
    try {
      const res = await api.createScan({
        title: scanTitle,
        autoCreateZones,
        recordInitialTools,
        manualSummary: manualSummary.trim() || undefined,
        frames: pendingAngles.map((a) => ({
          angleLabel: a.angleLabel,
          note: a.note || undefined,
          imageDataUrl: a.imageDataUrl,
        })),
      });
      setPendingAngles([]);
      setManualSummary('');
      const parts = [
        `Spatial context built (${res.scan.landmarks.length} landmarks mapped).`,
        res.createdZones.length ? `Auto-created ${res.createdZones.length} zones.` : '',
        res.initialToolsCount ? `Spotted ${res.initialToolsCount} tools already on bench.` : '',
        res.warning ? `Note: ${res.warning}` : '',
      ].filter(Boolean);
      setScanFeedback(parts.join(' '));
      await onRefreshAll();
    } catch (err) {
      setScanError(err instanceof Error ? err.message : 'Workspace scan failed');
    } finally {
      setIsScanning(false);
    }
  };

  const handleZoneCanvasClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    setDrawingPoints((prev) => [...prev, { x: Number(x.toFixed(4)), y: Number(y.toFixed(4)) }]);
  };

  const handleSaveZone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!zoneName.trim() || drawingPoints.length < 3) return;
    setSavingZone(true);
    try {
      await api.createZone({
        name: zoneName.trim(),
        landmarkNote: zoneNote.trim(),
        polygon: drawingPoints,
      });
      setZoneName('');
      setZoneNote('');
      setDrawingPoints([]);
      await onRefreshAll();
    } finally {
      setSavingZone(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* SECTION 1: PRE-WORK MULTI-ANGLE WORKSPACE SCANNER */}
      <div className="instrument-card rounded-2xl p-5">
        <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-[#2C3229]">
          <div>
            <div className="flex items-center gap-2">
              <Compass className="w-5 h-5 text-amber-400" />
              <h2 className="font-display text-lg font-bold text-[#F3F1EA]">
                Pre-Work Workspace Scanner
              </h2>
            </div>
            <p className="text-xs text-[#9CA396] mt-1 max-w-2xl">
              Before you start working, scan 2–6 angles of your room or desk. Tool Buddy maps furniture,
              doors, shelves, and landmarks into persistent spatial context so later it can say{' '}
              <span className="text-amber-300">
                "you placed the tweezers beside the brown table beside the door"
              </span>
              .
            </p>
          </div>

          <div className="flex items-center gap-2">
            {!isStreaming ? (
              <button
                onClick={() => void startCamera()}
                className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-[#111311] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Camera className="w-4 h-4" />
                Open Camera
              </button>
            ) : (
              <button
                onClick={stopCamera}
                className="px-3 py-2 rounded-xl bg-[#222620] hover:bg-[#2C3229] border border-[#343B31] text-xs text-[#C8CBC2] cursor-pointer"
              >
                Stop Camera
              </button>
            )}
            <button
              onClick={() => fileInputRef.current?.click()}
              className="px-3 py-2 rounded-xl bg-[#222620] hover:bg-[#2C3229] border border-[#343B31] text-xs text-[#F3F1EA] flex items-center gap-1.5 cursor-pointer"
            >
              <ImageUp className="w-4 h-4 text-amber-400" />
              Upload Room Photos
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              onChange={handleUploadAngle}
              className="hidden"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 pt-5">
          {/* Left: Live Capture Preview + Angle Controls */}
          <div className="lg:col-span-6 space-y-3">
            <div className="relative aspect-video rounded-xl overflow-hidden border border-[#30362D] bg-[#0B0D0B] bench-grid">
              <video
                ref={videoRef}
                playsInline
                muted
                className={`w-full h-full object-cover ${isStreaming ? 'block' : 'hidden'}`}
              />
              {!isStreaming && (
                <div className="absolute inset-0 flex flex-col items-center justify-center p-5 text-center">
                  <Camera className="w-8 h-8 text-[#576152] mb-2" />
                  <p className="text-xs text-[#9CA396]">
                    Click <strong>Open Camera</strong> to pan across your workspace and capture angles,
                    or upload photos of your room.
                  </p>
                  {cameraError && <p className="text-xs text-rose-400 mt-2">{cameraError}</p>}
                </div>
              )}
              {isStreaming && (
                <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between gap-2 bg-[#111311]/85 border border-[#353D32] rounded-xl px-3 py-2 backdrop-blur-sm">
                  <span className="font-mono text-xs text-amber-300 truncate">{angleLabel}</span>
                  <button
                    onClick={captureCurrentAngle}
                    className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-[#111311] text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Capture Angle
                  </button>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block font-mono text-[11px] uppercase text-[#8E9688] mb-1">
                  Angle Label
                </label>
                <input
                  value={angleLabel}
                  onChange={(e) => setAngleLabel(e.target.value)}
                  placeholder="e.g. Right side beside door"
                  className="w-full bg-[#141713] border border-[#30362D] rounded-lg px-3 py-2 text-xs text-[#F3F1EA] focus:outline-none focus:border-amber-500"
                />
              </div>
              <div>
                <label className="block font-mono text-[11px] uppercase text-[#8E9688] mb-1">
                  Landmark Hint (Optional)
                </label>
                <input
                  value={angleNote}
                  onChange={(e) => setAngleNote(e.target.value)}
                  placeholder="e.g. brown wooden table beside door"
                  className="w-full bg-[#141713] border border-[#30362D] rounded-lg px-3 py-2 text-xs text-[#F3F1EA] focus:outline-none focus:border-amber-500"
                />
              </div>
            </div>
          </div>

          {/* Right: Captured Queue + Build Button */}
          <div className="lg:col-span-6 flex flex-col justify-between gap-3">
            <div className="space-y-3">
              <div>
                <label className="block font-mono text-[11px] uppercase text-[#8E9688] mb-1">
                  Scan Session Name
                </label>
                <input
                  value={scanTitle}
                  onChange={(e) => setScanTitle(e.target.value)}
                  className="w-full bg-[#141713] border border-[#30362D] rounded-lg px-3 py-2 text-xs text-[#F3F1EA] focus:outline-none focus:border-amber-500"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="font-mono text-[11px] uppercase text-[#8E9688]">
                    Captured Angles ({pendingAngles.length})
                  </span>
                  {pendingAngles.length > 0 && (
                    <button
                      onClick={() => setPendingAngles([])}
                      className="text-[11px] text-rose-400 hover:text-rose-300 cursor-pointer"
                    >
                      Clear queue
                    </button>
                  )}
                </div>

                {pendingAngles.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[#343B31] bg-[#141713] p-5 text-center text-xs text-[#889082]">
                    No angles queued yet. Capture 2–4 views of your workspace so the model sees tables,
                    doors, shelves, and trays.
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 max-h-48 overflow-y-auto pr-1">
                    {pendingAngles.map((ang) => (
                      <div
                        key={ang.id}
                        className="relative rounded-lg overflow-hidden border border-[#343B31] bg-black group"
                      >
                        <img
                          src={ang.imageDataUrl}
                          alt={ang.angleLabel}
                          className="w-full h-24 object-cover"
                        />
                        <div className="px-2 py-1 bg-[#141713]/95 text-[10px] font-mono text-[#D8DAD2] truncate">
                          {ang.angleLabel}
                        </div>
                        <button
                          onClick={() =>
                            setPendingAngles((prev) => prev.filter((p) => p.id !== ang.id))
                          }
                          className="absolute top-1.5 right-1.5 p-1 rounded bg-black/75 text-rose-300 opacity-0 group-hover:opacity-100 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {!settings.hfTokenSet && settings.providerMode !== 'ollama' && (
                <div>
                  <label className="block font-mono text-[11px] uppercase text-[#8E9688] mb-1">
                    Manual Room Layout Description (Offline Mode)
                  </label>
                  <textarea
                    rows={2}
                    value={manualSummary}
                    onChange={(e) => setManualSummary(e.target.value)}
                    placeholder="e.g. Main wooden workbench center with soldering mat. Brown side table beside the door on the right. Blue pegboard on back wall."
                    className="w-full bg-[#141713] border border-[#30362D] rounded-lg px-3 py-2 text-xs text-[#F3F1EA] focus:outline-none focus:border-amber-500"
                  />
                </div>
              )}

              <div className="flex flex-wrap items-center gap-4 text-xs text-[#C8CBC2]">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoCreateZones}
                    onChange={(e) => setAutoCreateZones(e.target.checked)}
                    className="accent-amber-500"
                  />
                  Auto-create Zones from detected landmarks
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={recordInitialTools}
                    onChange={(e) => setRecordInitialTools(e.target.checked)}
                    className="accent-amber-500"
                  />
                  Spot initial tools already on bench
                </label>
              </div>
            </div>

            <div className="space-y-2">
              <button
                onClick={handleBuildSpatialContext}
                disabled={isScanning || pendingAngles.length === 0}
                className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-45 text-[#111311] font-display font-bold text-sm flex items-center justify-center gap-2 cursor-pointer transition"
              >
                {isScanning ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Mapping Spatial Context...
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4" />
                    Build Spatial Context ({pendingAngles.length} view
                    {pendingAngles.length === 1 ? '' : 's'})
                  </>
                )}
              </button>
              {scanFeedback && (
                <p className="text-xs text-emerald-400 flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  {scanFeedback}
                </p>
              )}
              {scanError && <p className="text-xs text-rose-400 font-mono">{scanError}</p>}
            </div>
          </div>
        </div>

        {/* Saved Workspace Scans History */}
        {scans.length > 0 && (
          <div className="mt-5 pt-4 border-t border-[#2C3229]">
            <h3 className="font-mono text-[11px] uppercase tracking-wider text-[#8E9688] mb-3">
              Saved Workspace Spatial Maps ({scans.length})
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {scans.slice(0, 4).map((scan, idx) => (
                <div
                  key={scan.id}
                  className={`rounded-xl border p-3.5 ${
                    idx === 0
                      ? 'bg-emerald-950/20 border-emerald-500/35'
                      : 'bg-[#151814] border-[#2C3229]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-display text-sm font-semibold text-[#F3F1EA]">
                          {scan.title}
                        </span>
                        {idx === 0 && (
                          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                            ACTIVE
                          </span>
                        )}
                      </div>
                      <span className="font-mono text-[10px] text-[#889082]">
                        {formatRelativeTime(scan.createdAt)} · {scan.provider.toUpperCase()}
                      </span>
                    </div>
                    <button
                      onClick={async () => {
                        await api.deleteScan(scan.id);
                        await onRefreshAll();
                      }}
                      className="text-[#788074] hover:text-rose-400 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <p className="text-xs text-[#C8CBC2] mt-2 leading-relaxed">{scan.spatialSummary}</p>
                  {scan.landmarks.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 mt-2.5">
                      {scan.landmarks.map((lm, i) => (
                        <span
                          key={`${lm.name}-${i}`}
                          className="font-mono text-[10px] px-2 py-0.5 rounded-md bg-[#222620] border border-[#343B31] text-amber-300"
                        >
                          {lm.name}
                        </span>
                      ))}
                    </div>
                  )}
                  {scan.frames.length > 0 && (
                    <div className="flex gap-1.5 mt-3 overflow-x-auto">
                      {scan.frames.map((f) => (
                        <img
                          key={f.id}
                          src={f.imageUrl}
                          alt={f.angleLabel}
                          title={f.angleLabel}
                          className="w-16 h-11 rounded object-cover border border-[#30362D] shrink-0"
                        />
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* SECTION 2: INTERACTIVE WORKSPACE ZONE POLYGON MAPPER */}
      <div className="instrument-card rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#2C3229]">
          <div>
            <div className="flex items-center gap-2">
              <Pentagon className="w-5 h-5 text-amber-400" />
              <h2 className="font-display text-lg font-bold text-[#F3F1EA]">
                Calibrated Workspace Zones
              </h2>
            </div>
            <p className="text-xs text-[#9CA396] mt-1">
              Click 3 or more corners on your room view to outline named zones (e.g.,{' '}
              <em>"Brown table beside the door"</em>). Used by BOTH local neural tracking and online VLM
              prompts.
            </p>
          </div>
          {drawingPoints.length > 0 && (
            <button
              onClick={() => setDrawingPoints([])}
              className="px-3 py-1.5 rounded-lg bg-[#222620] border border-[#343B31] text-xs text-amber-300 flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset Polygon ({drawingPoints.length} pts)
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 pt-5">
          {/* Interactive Click Canvas */}
          <div className="lg:col-span-7">
            <div
              onClick={handleZoneCanvasClick}
              className="relative aspect-video rounded-xl overflow-hidden border border-[#343B31] bg-[#0B0D0B] bench-grid cursor-crosshair select-none"
            >
              {baselineImageUrl ? (
                <img
                  src={baselineImageUrl}
                  alt="Workspace baseline"
                  className="w-full h-full object-cover pointer-events-none"
                />
              ) : (
                <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center pointer-events-none">
                  <MapPin className="w-7 h-7 text-[#556050] mb-2" />
                  <p className="text-xs text-[#9CA396] max-w-sm">
                    Run a Pre-Work Workspace Scan above to load your real room photo here — or click
                    anywhere on this grid right now to define normalized camera zones.
                  </p>
                </div>
              )}

              <svg
                viewBox="0 0 1000 562.5"
                preserveAspectRatio="none"
                className="absolute inset-0 w-full h-full pointer-events-none"
              >
                {zones.map((z) => {
                  const pts = z.polygon
                    .map((p) => `${(p.x * 1000).toFixed(1)},${(p.y * 562.5).toFixed(1)}`)
                    .join(' ');
                  const p0 = z.polygon[0];
                  return (
                    <g key={z.id}>
                      <polygon
                        points={pts}
                        fill={z.color}
                        fillOpacity={0.16}
                        stroke={z.color}
                        strokeWidth={2.5}
                      />
                      {p0 && (
                        <text
                          x={p0.x * 1000 + 8}
                          y={Math.max(22, p0.y * 562.5 + 20)}
                          fill={z.color}
                          fontSize="14"
                          fontFamily="JetBrains Mono, monospace"
                          fontWeight="700"
                        >
                          {z.name}
                        </text>
                      )}
                    </g>
                  );
                })}

                {drawingPoints.length > 0 && (
                  <g>
                    <polygon
                      points={drawingPoints
                        .map((p) => `${(p.x * 1000).toFixed(1)},${(p.y * 562.5).toFixed(1)}`)
                        .join(' ')}
                      fill="#F59E0B"
                      fillOpacity={0.22}
                      stroke="#F59E0B"
                      strokeWidth={2.5}
                      strokeDasharray="6 4"
                    />
                    {drawingPoints.map((p, i) => (
                      <circle
                        key={i}
                        cx={p.x * 1000}
                        cy={p.y * 562.5}
                        r={6}
                        fill="#F59E0B"
                        stroke="#111311"
                        strokeWidth={2}
                      />
                    ))}
                  </g>
                )}
              </svg>
            </div>
            <p className="font-mono text-[11px] text-[#8E9688] mt-2">
              Click 3+ points on the canvas to outline a zone. Current points: {drawingPoints.length}
            </p>
          </div>

          {/* Zone Form & Existing Zones List */}
          <div className="lg:col-span-5 flex flex-col gap-4">
            <form
              onSubmit={handleSaveZone}
              className="rounded-xl border border-[#2E342B] bg-[#151814] p-4 space-y-3"
            >
              <h3 className="font-display text-sm font-semibold text-[#F3F1EA]">
                New Workspace Zone
              </h3>
              <input
                value={zoneName}
                onChange={(e) => setZoneName(e.target.value)}
                placeholder="Zone name (e.g. Brown table beside the door)"
                className="w-full bg-[#111311] border border-[#30362D] rounded-lg px-3 py-2 text-xs text-[#F3F1EA] focus:outline-none focus:border-amber-500"
              />
              <input
                value={zoneNote}
                onChange={(e) => setZoneNote(e.target.value)}
                placeholder="Spatial landmark note (e.g. right edge near entrance)"
                className="w-full bg-[#111311] border border-[#30362D] rounded-lg px-3 py-2 text-xs text-[#F3F1EA] focus:outline-none focus:border-amber-500"
              />
              <button
                type="submit"
                disabled={savingZone || !zoneName.trim() || drawingPoints.length < 3}
                className="w-full py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-[#111311] font-semibold text-xs cursor-pointer transition"
              >
                {savingZone
                  ? 'Saving Zone...'
                  : drawingPoints.length < 3
                    ? `Click ${3 - drawingPoints.length} more point(s) on canvas`
                    : 'Save Zone Polygon'}
              </button>
            </form>

            <div className="space-y-2 max-h-60 overflow-y-auto">
              {zones.length === 0 ? (
                <p className="text-xs text-[#889082] text-center py-6">
                  No zones calibrated yet.
                </p>
              ) : (
                zones.map((z) => (
                  <motion.div
                    key={z.id}
                    initial={{ opacity: 0, x: 6 }}
                    animate={{ opacity: 1, x: 0 }}
                    className="rounded-xl border border-[#2C3229] bg-[#151814] px-3.5 py-2.5 flex items-center justify-between gap-2"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="w-3 h-3 rounded-full shrink-0"
                        style={{ backgroundColor: z.color }}
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[#F3F1EA] truncate">{z.name}</p>
                        {z.landmarkNote && (
                          <p className="text-[11px] text-[#8E9688] truncate">{z.landmarkNote}</p>
                        )}
                      </div>
                    </div>
                    <button
                      onClick={async () => {
                        await api.deleteZone(z.id);
                        await onRefreshAll();
                      }}
                      className="text-[#788074] hover:text-rose-400 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </motion.div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
