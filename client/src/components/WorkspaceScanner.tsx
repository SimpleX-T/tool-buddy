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
  'Right Side · Brown Table & Door',
  'Left Side · Tool Shelf',
  'Back Wall · Pegboard',
  'Under Desk / Floor',
];

export const WorkspaceScanner: React.FC<WorkspaceScannerProps> = ({
  settings,
  scans,
  zones,
  onRefreshAll,
}) => {
  const { videoRef, isStreaming, error: cameraError, startCamera, stopCamera } = useCamera();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [scanTitle, setScanTitle] = useState('Morning Workspace Scan');
  const [angleLabel, setAngleLabel] = useState(ANGLE_PRESETS[0]);
  const [angleNote, setAngleNote] = useState('');
  const [pendingAngles, setPendingAngles] = useState<PendingAngle[]>([]);
  const [autoCreateZones, setAutoCreateZones] = useState(true);
  const [recordInitialTools, setRecordInitialTools] = useState(true);
  const [manualSummary, setManualSummary] = useState('');
  const [isScanning, setIsScanning] = useState(false);
  const [scanFeedback, setScanFeedback] = useState<string | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);

  const [drawingPoints, setDrawingPoints] = useState<NormalizedPoint[]>([]);
  const [zoneName, setZoneName] = useState('');
  const [zoneNote, setZoneNote] = useState('');
  const [savingZone, setSavingZone] = useState(false);
  const [step, setStep] = useState<'scan' | 'zones'>('scan');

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
        `Spatial map built (${res.scan.landmarks.length} landmarks) + baseline diff checkpoint saved.`,
        res.createdZones.length ? `Auto-created ${res.createdZones.length} zones.` : '',
        res.initialToolsCount ? `Spotted ${res.initialToolsCount} initial tools.` : '',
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
    <div className="space-y-5 max-w-5xl">
      {/* Focused 2-Step Sub-Switch */}
      <div className="inline-flex items-center bg-white rounded-full p-1 border border-[#E2E4DE]">
        <button
          onClick={() => setStep('scan')}
          className={`px-4 py-1.5 rounded-full text-xs font-bold cursor-pointer transition ${
            step === 'scan' ? 'bg-[#161716] text-white' : 'text-[#6F736B] hover:text-[#161716]'
          }`}
        >
          1. Scan Room
        </button>
        <button
          onClick={() => setStep('zones')}
          className={`px-4 py-1.5 rounded-full text-xs font-bold flex items-center gap-1.5 cursor-pointer transition ${
            step === 'zones' ? 'bg-[#161716] text-white' : 'text-[#6F736B] hover:text-[#161716]'
          }`}
        >
          2. Draw Zones
          <span
            className={`font-mono text-[10px] px-1.5 rounded-full ${
              step === 'zones' ? 'bg-white/20 text-[#D8F738]' : 'bg-[#F0F1EC] text-[#5A5E56]'
            }`}
          >
            {zones.length}
          </span>
        </button>
      </div>

      {/* SECTION 1: PRE-WORK MULTI-ANGLE WORKSPACE SCANNER */}
      {step === 'scan' && (
      <div className="bento-card p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-[#ECEEE8]">
          <div>
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-full bg-[#161716] text-[#D8F738] flex items-center justify-center">
                <Compass className="w-4 h-4" />
              </div>
              <h2 className="text-lg font-extrabold text-[#161716]">Pre-Work Workspace Scanner</h2>
            </div>
            <p className="text-xs text-[#6F736B] mt-1.5 max-w-2xl leading-relaxed">
              Scan 2–6 angles of your room before starting work. Tool Buddy builds spatial memory of
              landmarks (e.g., <strong>"brown table beside the door"</strong>) and saves a clean{' '}
              <strong>#baseline</strong> checkpoint for Git-style Workspace Diff.
            </p>
          </div>

          <div className="flex items-center gap-2">
            {!isStreaming ? (
              <button
                onClick={() => void startCamera()}
                className="px-4 py-2 rounded-full bg-[#161716] hover:bg-[#2B2D2B] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition"
              >
                <Camera className="w-3.5 h-3.5 text-[#D8F738]" />
                Open Camera
              </button>
            ) : (
              <button
                onClick={stopCamera}
                className="px-4 py-2 rounded-full bg-[#F5F5F2] hover:bg-[#E7E9E3] text-[#161716] text-xs font-semibold cursor-pointer"
              >
                Stop Camera
              </button>
            )}
            <button
              onClick={() => fileInputRef.current?.click()}
              className="px-4 py-2 rounded-full bg-[#F5F5F2] hover:bg-[#E7E9E3] text-[#161716] text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition"
            >
              <ImageUp className="w-3.5 h-3.5" />
              Upload Photos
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
          {/* Left: Live Capture Stage */}
          <div className="lg:col-span-6 space-y-3">
            <div className="relative aspect-video rounded-[20px] overflow-hidden border border-[#E2E4DE] bg-[#111211]">
              <video
                ref={videoRef}
                playsInline
                muted
                className={`w-full h-full object-cover ${isStreaming ? 'block' : 'hidden'}`}
              />
              {!isStreaming && (
                <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-[#F7F7F4] soft-grid">
                  <div className="w-12 h-12 rounded-2xl bg-white border border-[#E2E4DE] flex items-center justify-center mb-3">
                    <Camera className="w-5 h-5 text-[#161716]" />
                  </div>
                  <p className="text-xs font-semibold text-[#161716]">Ready to scan your workspace</p>
                  <p className="text-xs text-[#6F736B] mt-1 max-w-xs">
                    Open your camera to pan around the room, or upload 2–4 photos of your desk and
                    nearby tables.
                  </p>
                  {cameraError && <p className="text-xs text-rose-600 mt-2">{cameraError}</p>}
                </div>
              )}
              {isStreaming && (
                <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between gap-2 bg-[#161716]/88 rounded-full px-4 py-2 backdrop-blur-sm">
                  <span className="font-mono text-xs text-white truncate">{angleLabel}</span>
                  <button
                    onClick={captureCurrentAngle}
                    className="px-3.5 py-1.5 rounded-full bg-[#D8F738] hover:bg-[#cae92b] text-[#161716] text-xs font-bold flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Capture
                  </button>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block font-mono text-[10px] uppercase tracking-wider text-[#6F736B] mb-1">
                  Angle Name
                </label>
                <input
                  value={angleLabel}
                  onChange={(e) => setAngleLabel(e.target.value)}
                  placeholder="e.g. Right side beside door"
                  className="w-full bg-[#F5F5F2] border border-[#E2E4DE] focus:border-[#161716] focus:bg-white rounded-xl px-3 py-2 text-xs text-[#161716] focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-mono text-[10px] uppercase tracking-wider text-[#6F736B] mb-1">
                  Landmark Hint (Optional)
                </label>
                <input
                  value={angleNote}
                  onChange={(e) => setAngleNote(e.target.value)}
                  placeholder="e.g. brown wooden table beside door"
                  className="w-full bg-[#F5F5F2] border border-[#E2E4DE] focus:border-[#161716] focus:bg-white rounded-xl px-3 py-2 text-xs text-[#161716] focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* Right: Queue & Build */}
          <div className="lg:col-span-6 flex flex-col justify-between gap-3">
            <div className="space-y-3">
              <div>
                <label className="block font-mono text-[10px] uppercase tracking-wider text-[#6F736B] mb-1">
                  Scan Title
                </label>
                <input
                  value={scanTitle}
                  onChange={(e) => setScanTitle(e.target.value)}
                  className="w-full bg-[#F5F5F2] border border-[#E2E4DE] focus:border-[#161716] focus:bg-white rounded-xl px-3 py-2 text-xs font-medium text-[#161716] focus:outline-none"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-[#6F736B]">
                    Captured Angles ({pendingAngles.length})
                  </span>
                  {pendingAngles.length > 0 && (
                    <button
                      onClick={() => setPendingAngles([])}
                      className="text-[11px] font-semibold text-rose-600 cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>

                {pendingAngles.length === 0 ? (
                  <div className="bento-dashed p-5 text-center text-xs text-[#868B82]">
                    No angles queued yet. Capture 2–4 views of your workspace.
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 max-h-48 overflow-y-auto pr-1">
                    {pendingAngles.map((ang) => (
                      <div
                        key={ang.id}
                        className="relative rounded-2xl overflow-hidden border border-[#E2E4DE] bg-[#F5F5F2] group"
                      >
                        <img
                          src={ang.imageDataUrl}
                          alt={ang.angleLabel}
                          className="w-full h-22 object-cover"
                        />
                        <div className="px-2 py-1 text-[10px] font-mono text-[#161716] truncate bg-white">
                          {ang.angleLabel}
                        </div>
                        <button
                          onClick={() =>
                            setPendingAngles((prev) => prev.filter((p) => p.id !== ang.id))
                          }
                          className="absolute top-1.5 right-1.5 p-1 rounded-full bg-[#161716]/80 text-white opacity-0 group-hover:opacity-100 cursor-pointer"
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
                  <label className="block font-mono text-[10px] uppercase tracking-wider text-[#6F736B] mb-1">
                    Manual Spatial Notes (Offline Mode)
                  </label>
                  <textarea
                    rows={2}
                    value={manualSummary}
                    onChange={(e) => setManualSummary(e.target.value)}
                    placeholder="e.g. Main workbench center; brown side table beside the door on the right."
                    className="w-full bg-[#F5F5F2] border border-[#E2E4DE] focus:border-[#161716] focus:bg-white rounded-xl px-3 py-2 text-xs text-[#161716] focus:outline-none"
                  />
                </div>
              )}

              <div className="flex flex-wrap items-center gap-4 text-xs text-[#4A4E47]">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoCreateZones}
                    onChange={(e) => setAutoCreateZones(e.target.checked)}
                    className="accent-[#161716]"
                  />
                  Auto-create Zones
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={recordInitialTools}
                    onChange={(e) => setRecordInitialTools(e.target.checked)}
                    className="accent-[#161716]"
                  />
                  Spot initial tools
                </label>
              </div>
            </div>

            <div className="space-y-2">
              <button
                onClick={handleBuildSpatialContext}
                disabled={isScanning || pendingAngles.length === 0}
                className="w-full py-2.5 rounded-full bg-[#161716] hover:bg-[#2B2D2B] disabled:opacity-35 text-white font-bold text-xs flex items-center justify-center gap-2 cursor-pointer transition"
              >
                {isScanning ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Mapping Spatial Context...
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4 text-[#D8F738]" />
                    Build Spatial Context ({pendingAngles.length} view
                    {pendingAngles.length === 1 ? '' : 's'})
                  </>
                )}
              </button>
              {scanFeedback && (
                <p className="text-xs text-emerald-700 font-medium flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  {scanFeedback}
                </p>
              )}
              {scanError && <p className="text-xs text-rose-600 font-mono">{scanError}</p>}
            </div>
          </div>
        </div>

        {/* Saved Scans */}
        {scans.length > 0 && (
          <div className="mt-5 pt-5 border-t border-[#ECEEE8]">
            <h3 className="font-mono text-[10px] uppercase tracking-wider text-[#6F736B] mb-3">
              Saved Spatial Maps ({scans.length})
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {scans.slice(0, 4).map((scan, idx) => (
                <div
                  key={scan.id}
                  className={`rounded-2xl border p-4 ${
                    idx === 0
                      ? 'bg-[#161716] text-white border-[#161716]'
                      : 'bg-[#FAFAF8] text-[#161716] border-[#E4E6E0]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold">{scan.title}</span>
                        {idx === 0 && (
                          <span className="font-mono text-[10px] px-2 py-0.5 rounded-full bg-[#D8F738] text-[#161716] font-bold">
                            ACTIVE
                          </span>
                        )}
                      </div>
                      <span
                        className={`font-mono text-[10px] ${
                          idx === 0 ? 'text-white/60' : 'text-[#868B82]'
                        }`}
                      >
                        {formatRelativeTime(scan.createdAt)} · {scan.provider}
                      </span>
                    </div>
                    <button
                      onClick={async () => {
                        await api.deleteScan(scan.id);
                        await onRefreshAll();
                      }}
                      className="opacity-60 hover:opacity-100 hover:text-rose-400 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <p
                    className={`text-xs mt-2 leading-relaxed ${
                      idx === 0 ? 'text-white/85' : 'text-[#555952]'
                    }`}
                  >
                    {scan.spatialSummary}
                  </p>
                  {scan.landmarks.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 mt-2.5">
                      {scan.landmarks.map((lm, i) => (
                        <span
                          key={`${lm.name}-${i}`}
                          className={`font-mono text-[10px] px-2.5 py-0.5 rounded-full ${
                            idx === 0
                              ? 'bg-white/12 text-[#D8F738]'
                              : 'bg-white border border-[#E2E4DE] text-[#161716]'
                          }`}
                        >
                          {lm.name}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
      )}

      {/* SECTION 2: POLYGON ZONE MAPPER */}
      {step === 'zones' && (
      <div className="bento-card p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#ECEEE8]">
          <div>
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-full bg-[#F5F5F2] flex items-center justify-center">
                <Pentagon className="w-4 h-4 text-[#161716]" />
              </div>
              <h2 className="text-lg font-extrabold text-[#161716]">Calibrated Workspace Zones</h2>
            </div>
            <p className="text-xs text-[#6F736B] mt-1">
              Click 3+ corners on the canvas to outline named zones used by local &amp; online tracking.
            </p>
          </div>
          {drawingPoints.length > 0 && (
            <button
              onClick={() => setDrawingPoints([])}
              className="px-3.5 py-1.5 rounded-full bg-[#F5F5F2] hover:bg-[#161716] hover:text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset ({drawingPoints.length} pts)
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 pt-5">
          <div className="lg:col-span-7">
            <div
              onClick={handleZoneCanvasClick}
              className="relative aspect-video rounded-[20px] overflow-hidden border border-[#DCDFD8] bg-[#F7F7F4] soft-grid cursor-crosshair select-none"
            >
              {baselineImageUrl ? (
                <img
                  src={baselineImageUrl}
                  alt="Workspace baseline"
                  className="w-full h-full object-cover pointer-events-none"
                />
              ) : (
                <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center pointer-events-none">
                  <MapPin className="w-6 h-6 text-[#868B82] mb-2" />
                  <p className="text-xs text-[#6F736B] max-w-sm">
                    Run a Workspace Scan above to load your real desk photo here — or click directly on
                    this grid to map normalized zones.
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
                        fillOpacity={0.18}
                        stroke={z.color}
                        strokeWidth={2.5}
                      />
                      {p0 && (
                        <text
                          x={p0.x * 1000 + 8}
                          y={Math.max(22, p0.y * 562.5 + 20)}
                          fill="#161716"
                          stroke="#FFFFFF"
                          strokeWidth={3}
                          paintOrder="stroke"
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
                      fill="#D8F738"
                      fillOpacity={0.3}
                      stroke="#161716"
                      strokeWidth={2.5}
                      strokeDasharray="6 4"
                    />
                    {drawingPoints.map((p, i) => (
                      <circle
                        key={i}
                        cx={p.x * 1000}
                        cy={p.y * 562.5}
                        r={6}
                        fill="#D8F738"
                        stroke="#161716"
                        strokeWidth={2}
                      />
                    ))}
                  </g>
                )}
              </svg>
            </div>
          </div>

          <div className="lg:col-span-5 flex flex-col gap-4">
            <form
              onSubmit={handleSaveZone}
              className="rounded-2xl border border-[#E4E6E0] bg-[#F7F7F4] p-4 space-y-3"
            >
              <h3 className="text-sm font-bold text-[#161716]">New Zone Polygon</h3>
              <input
                value={zoneName}
                onChange={(e) => setZoneName(e.target.value)}
                placeholder="Zone name (e.g. Brown table beside the door)"
                className="w-full bg-white border border-[#DCDFD8] focus:border-[#161716] rounded-xl px-3 py-2 text-xs focus:outline-none"
              />
              <input
                value={zoneNote}
                onChange={(e) => setZoneNote(e.target.value)}
                placeholder="Landmark note (e.g. right edge near entrance)"
                className="w-full bg-white border border-[#DCDFD8] focus:border-[#161716] rounded-xl px-3 py-2 text-xs focus:outline-none"
              />
              <button
                type="submit"
                disabled={savingZone || !zoneName.trim() || drawingPoints.length < 3}
                className="w-full py-2.5 rounded-full bg-[#161716] hover:bg-[#2B2D2B] disabled:opacity-35 text-white font-semibold text-xs cursor-pointer transition"
              >
                {savingZone
                  ? 'Saving...'
                  : drawingPoints.length < 3
                    ? `Click ${3 - drawingPoints.length} more corner(s)`
                    : 'Save Zone Polygon'}
              </button>
            </form>

            <div className="space-y-2 max-h-60 overflow-y-auto">
              {zones.map((z) => (
                <motion.div
                  key={z.id}
                  initial={{ opacity: 0, x: 4 }}
                  animate={{ opacity: 1, x: 0 }}
                  className="rounded-2xl border border-[#E4E6E0] bg-white px-3.5 py-2.5 flex items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className="w-3 h-3 rounded-full shrink-0"
                      style={{ backgroundColor: z.color }}
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-[#161716] truncate">{z.name}</p>
                      {z.landmarkNote && (
                        <p className="text-[11px] text-[#6F736B] truncate">{z.landmarkNote}</p>
                      )}
                    </div>
                  </div>
                  <button
                    onClick={async () => {
                      await api.deleteZone(z.id);
                      await onRefreshAll();
                    }}
                    className="text-[#868B82] hover:text-rose-600 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </motion.div>
              ))}
            </div>
          </div>
        </div>
      </div>
      )}
    </div>
  );
};
