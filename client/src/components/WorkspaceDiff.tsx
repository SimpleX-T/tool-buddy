import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  ArrowLeftRight,
  BookmarkPlus,
  CheckCircle2,
  Columns2,
  GitCommitHorizontal,
  GitCompareArrows,
  ImageUp,
  Layers,
  Loader2,
  SlidersHorizontal,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { WorkspaceCheckpoint, WorkspaceDiffResult } from '@shared/types';
import { api, formatRelativeTime } from '../lib/api';
import { computePixelDiffOverlay, type PixelDiffOutput } from '../lib/vision';

interface WorkspaceDiffProps {
  checkpoints: WorkspaceCheckpoint[];
  onRefreshAll: () => Promise<void>;
}

type DiffViewMode = 'slider' | 'heatmap' | 'split';

export const WorkspaceDiff: React.FC<WorkspaceDiffProps> = ({ checkpoints, onRefreshAll }) => {
  const [fromId, setFromId] = useState<string>('');
  const [toId, setToId] = useState<string>('');
  const [viewMode, setViewMode] = useState<DiffViewMode>('slider');
  const [sliderPos, setSliderPos] = useState(50);
  const [sensitivity, setSensitivity] = useState(28);
  const [diffResult, setDiffResult] = useState<WorkspaceDiffResult | null>(null);
  const [pixelDiff, setPixelDiff] = useState<PixelDiffOutput | null>(null);
  const [loadingDiff, setLoadingDiff] = useState(false);
  const [runningVlm, setRunningVlm] = useState(false);
  const [checkedItems, setCheckedItems] = useState<Record<number, boolean>>({});
  const [uploadLabel, setUploadLabel] = useState('');
  const [error, setError] = useState<string | null>(null);
  const uploadRef = useRef<HTMLInputElement | null>(null);

  // Default to earliest checkpoint -> latest checkpoint
  useEffect(() => {
    if (checkpoints.length >= 2) {
      if (!fromId || !checkpoints.some((c) => c.id === fromId)) {
        setFromId(checkpoints[0].id);
      }
      if (!toId || !checkpoints.some((c) => c.id === toId)) {
        setToId(checkpoints[checkpoints.length - 1].id);
      }
    } else if (checkpoints.length === 1) {
      setFromId(checkpoints[0].id);
      setToId(checkpoints[0].id);
    }
  }, [checkpoints, fromId, toId]);

  const fromCp = useMemo(() => checkpoints.find((c) => c.id === fromId) ?? null, [checkpoints, fromId]);
  const toCp = useMemo(() => checkpoints.find((c) => c.id === toId) ?? null, [checkpoints, toId]);

  // Compute deterministic ledger diff + pixel change heatmap whenever pair changes
  useEffect(() => {
    if (!fromCp || !toCp) {
      setDiffResult(null);
      setPixelDiff(null);
      return;
    }

    let cancelled = false;
    setLoadingDiff(true);
    setError(null);
    setCheckedItems({});

    void (async () => {
      try {
        const [apiDiff, px] = await Promise.all([
          api.computeDiff({ fromId: fromCp.id, toId: toCp.id, useVlm: false }),
          computePixelDiffOverlay(fromCp.snapshotUrl, toCp.snapshotUrl, sensitivity),
        ]);
        if (!cancelled) {
          setDiffResult(apiDiff);
          setPixelDiff(px);
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Diff computation failed');
      } finally {
        if (!cancelled) setLoadingDiff(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [fromCp, sensitivity, toCp]);

  const handleRunVlmDiff = async () => {
    if (!fromCp || !toCp) return;
    setRunningVlm(true);
    setError(null);
    try {
      const res = await api.computeDiff({ fromId: fromCp.id, toId: toCp.id, useVlm: true });
      setDiffResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI visual diff failed');
    } finally {
      setRunningVlm(false);
    }
  };

  const handleUploadCheckpoint = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const dataUrl = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.readAsDataURL(file);
    });
    const cp = await api.createCheckpoint({
      label:
        uploadLabel.trim() ||
        `Snapshot · ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
      cameraLabel: 'Uploaded Photo',
      imageDataUrl: dataUrl,
    });
    setUploadLabel('');
    await onRefreshAll();
    if (!fromId) setFromId(cp.id);
    else setToId(cp.id);
    e.target.value = '';
  };

  const added = diffResult?.changes.filter((c) => c.type === 'added') ?? [];
  const moved = diffResult?.changes.filter((c) => c.type === 'moved') ?? [];
  const removed = diffResult?.changes.filter((c) => c.type === 'removed') ?? [];

  return (
    <div className="space-y-5">
      {/* HEADER BAR + UPLOAD SNAPSHOT SHORTCUT */}
      <div className="bento-card p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h2 className="text-lg font-extrabold text-[#161716]">Workspace Diff</h2>
            {fromCp && toCp && (
              <span className="font-mono text-xs px-3 py-1 rounded-full bg-[#161716] text-[#D8F738]">
                git diff #{fromCp.shortHash}..#{toCp.shortHash}
              </span>
            )}
          </div>
          <p className="text-xs text-[#6F736B] mt-1">
            Compare your desk across time intervals to spot every tool you set down, moved, or left out.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            value={uploadLabel}
            onChange={(e) => setUploadLabel(e.target.value)}
            placeholder="Checkpoint label (optional)"
            className="bg-[#F5F5F2] border border-[#E2E4DE] rounded-full px-3.5 py-2 text-xs text-[#161716] w-44 focus:outline-none focus:border-[#161716]"
          />
          <button
            onClick={() => uploadRef.current?.click()}
            className="px-4 py-2 rounded-full bg-[#161716] hover:bg-[#2B2D2B] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition"
          >
            <ImageUp className="w-3.5 h-3.5 text-[#D8F738]" />
            Add Checkpoint Photo
          </button>
          <input
            ref={uploadRef}
            type="file"
            accept="image/*"
            onChange={handleUploadCheckpoint}
            className="hidden"
          />
        </div>
      </div>

      {/* CHRONOLOGICAL CHECKPOINT TIMELINE RAIL (Inspired by Cardiology Timeline Reference) */}
      <div className="bento-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div className="flex items-center gap-2">
            <GitCommitHorizontal className="w-4 h-4 text-[#161716]" />
            <span className="text-xs font-bold uppercase tracking-wider text-[#6F736B]">
              Checkpoint Timeline ({checkpoints.length})
            </span>
          </div>
          {checkpoints.length >= 2 && (
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => {
                  setFromId(checkpoints[0].id);
                  setToId(checkpoints[checkpoints.length - 1].id);
                }}
                className="px-3 py-1 rounded-full bg-[#F5F5F2] hover:bg-[#161716] hover:text-white text-[11px] font-semibold cursor-pointer transition"
              >
                Start → Latest
              </button>
              <button
                onClick={() => {
                  setFromId(checkpoints[checkpoints.length - 2].id);
                  setToId(checkpoints[checkpoints.length - 1].id);
                }}
                className="px-3 py-1 rounded-full bg-[#F5F5F2] hover:bg-[#161716] hover:text-white text-[11px] font-semibold cursor-pointer transition"
              >
                Prev → Latest
              </button>
              <button
                onClick={() => {
                  const prev = fromId;
                  setFromId(toId);
                  setToId(prev);
                }}
                className="p-1.5 rounded-full bg-[#F5F5F2] hover:bg-[#D8F738] text-[#161716] cursor-pointer transition"
                title="Swap Before and After"
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        {checkpoints.length === 0 ? (
          <div className="bento-dashed p-8 text-center">
            <BookmarkPlus className="w-7 h-7 text-[#868B82] mx-auto mb-2" />
            <p className="text-sm font-bold text-[#161716]">No workspace checkpoints yet</p>
            <p className="text-xs text-[#6F736B] mt-1 max-w-md mx-auto">
              Run a <strong>Pre-Work Workspace Scan</strong>, click{' '}
              <strong>Save Diff Checkpoint</strong> on Watch Bench, or upload two photos above to compare
              before &amp; after.
            </p>
          </div>
        ) : (
          <div className="relative overflow-x-auto pb-2">
            {/* Horizontal connecting line */}
            <div className="flex items-center gap-3 min-w-max py-1">
              {checkpoints.map((cp, idx) => {
                const isFrom = cp.id === fromId;
                const isTo = cp.id === toId;
                return (
                  <React.Fragment key={cp.id}>
                    {idx > 0 && <div className="w-8 h-[2px] bg-[#D8DBD3] shrink-0" />}
                    <div
                      className={`w-52 rounded-2xl border p-2.5 transition relative group ${
                        isFrom
                          ? 'bg-[#F8FCE0] border-[#161716] shadow-sm'
                          : isTo
                            ? 'bg-[#161716] text-white border-[#161716] shadow-md'
                            : 'bg-[#FAFAF8] border-[#E4E6E0] hover:border-[#B5B9B0]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1 mb-2">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`w-5 h-5 rounded-full font-mono text-[10px] font-bold flex items-center justify-center ${
                              isFrom
                                ? 'bg-[#D8F738] text-[#161716]'
                                : isTo
                                  ? 'bg-[#D8F738] text-[#161716]'
                                  : 'bg-[#E6E8E2] text-[#4A4E47]'
                            }`}
                          >
                            {isFrom ? 'A' : isTo ? 'B' : idx + 1}
                          </span>
                          <span
                            className={`font-mono text-[10px] ${
                              isTo ? 'text-white/70' : 'text-[#6F736B]'
                            }`}
                          >
                            #{cp.shortHash}
                          </span>
                        </div>
                        <button
                          onClick={async () => {
                            await api.deleteCheckpoint(cp.id);
                            await onRefreshAll();
                          }}
                          className="opacity-0 group-hover:opacity-100 text-rose-500 cursor-pointer"
                          title="Delete checkpoint"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>

                      <img
                        src={cp.snapshotUrl}
                        alt={cp.label}
                        className="w-full h-20 rounded-xl object-cover border border-black/10 mb-2"
                      />
                      <p className="text-xs font-bold truncate">{cp.label}</p>
                      <p
                        className={`font-mono text-[10px] truncate ${
                          isTo ? 'text-white/60' : 'text-[#868B82]'
                        }`}
                      >
                        {formatRelativeTime(cp.createdAt)} · {cp.toolsSnapshot.length} tools
                      </p>

                      <div className="grid grid-cols-2 gap-1.5 mt-2">
                        <button
                          onClick={() => setFromId(cp.id)}
                          className={`py-1 rounded-full text-[10px] font-bold cursor-pointer transition ${
                            isFrom
                              ? 'bg-[#161716] text-[#D8F738]'
                              : isTo
                                ? 'bg-white/15 hover:bg-white/25 text-white'
                                : 'bg-white border border-[#DCDFD8] hover:border-[#161716] text-[#161716]'
                          }`}
                        >
                          Set Before
                        </button>
                        <button
                          onClick={() => setToId(cp.id)}
                          className={`py-1 rounded-full text-[10px] font-bold cursor-pointer transition ${
                            isTo
                              ? 'bg-[#D8F738] text-[#161716]'
                              : 'bg-white border border-[#DCDFD8] hover:border-[#161716] text-[#161716]'
                          }`}
                        >
                          Set After
                        </button>
                      </div>
                    </div>
                  </React.Fragment>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* VISUAL DIFF VIEWER + GIT CHANGELOG */}
      {fromCp && toCp && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          {/* LEFT 8 COLS: INTERACTIVE VISUAL DIFF STAGE */}
          <div className="xl:col-span-8 bento-card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center bg-[#F5F5F2] rounded-full p-1 border border-[#E6E8E2]">
                {[
                  { id: 'slider' as const, label: 'Wipe Slider', icon: SlidersHorizontal },
                  { id: 'heatmap' as const, label: 'Pixel Diff Heatmap', icon: Layers },
                  { id: 'split' as const, label: 'Side by Side', icon: Columns2 },
                ].map((m) => {
                  const Icon = m.icon;
                  const active = viewMode === m.id;
                  return (
                    <button
                      key={m.id}
                      onClick={() => setViewMode(m.id)}
                      className={`px-3.5 py-1.5 rounded-full text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition ${
                        active ? 'bg-[#161716] text-white' : 'text-[#5A5E56] hover:text-[#161716]'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      {m.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-3">
                {pixelDiff && (
                  <span className="font-mono text-xs px-3 py-1 rounded-full bg-[#F8FCE0] border border-[#D4E965] text-[#161716] font-semibold">
                    {pixelDiff.changePercent}% surface changed
                  </span>
                )}
                <button
                  onClick={handleRunVlmDiff}
                  disabled={runningVlm}
                  className="px-3.5 py-1.5 rounded-full bg-[#161716] hover:bg-[#2B2D2B] disabled:opacity-45 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition"
                >
                  {runningVlm ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5 text-[#D8F738]" />
                  )}
                  AI Visual Diff
                </button>
              </div>
            </div>

            {viewMode === 'slider' && (
              <div className="space-y-3">
                <div className="relative aspect-video rounded-[20px] overflow-hidden border border-[#E2E4DE] bg-[#111211] select-none">
                  {/* After Image (Full Right) */}
                  <img
                    src={toCp.snapshotUrl}
                    alt={toCp.label}
                    className="w-full h-full object-cover"
                  />
                  {/* Before Image (Clipped Left) */}
                  <div
                    className="absolute inset-0 overflow-hidden"
                    style={{ clipPath: `inset(0 ${100 - sliderPos}% 0 0)` }}
                  >
                    <img
                      src={fromCp.snapshotUrl}
                      alt={fromCp.label}
                      className="w-full h-full object-cover"
                    />
                  </div>
                  {/* Divider Line & Handle */}
                  <div
                    className="absolute top-0 bottom-0 w-0.5 bg-[#D8F738] shadow-[0_0_12px_rgba(0,0,0,0.6)] pointer-events-none"
                    style={{ left: `${sliderPos}%` }}
                  >
                    <div className="w-8 h-8 rounded-full bg-[#161716] border-2 border-[#D8F738] text-[#D8F738] flex items-center justify-center absolute top-1/2 -translate-y-1/2 -translate-x-1/2 shadow-lg">
                      <ArrowLeftRight className="w-3.5 h-3.5" />
                    </div>
                  </div>
                  <span className="absolute top-3 left-3 px-2.5 py-1 rounded-full bg-[#D8F738] text-[#161716] font-mono text-[10px] font-bold">
                    BEFORE · #{fromCp.shortHash}
                  </span>
                  <span className="absolute top-3 right-3 px-2.5 py-1 rounded-full bg-[#161716] text-white font-mono text-[10px] font-bold">
                    AFTER · #{toCp.shortHash}
                  </span>
                </div>

                <div className="flex items-center gap-3 px-1">
                  <span className="font-mono text-[11px] text-[#6F736B]">Before</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={sliderPos}
                    onChange={(e) => setSliderPos(Number(e.target.value))}
                    className="flex-1 accent-[#161716] cursor-pointer"
                  />
                  <span className="font-mono text-[11px] text-[#6F736B]">After</span>
                </div>
              </div>
            )}

            {viewMode === 'heatmap' && (
              <div className="space-y-3">
                <div className="relative aspect-video rounded-[20px] overflow-hidden border border-[#E2E4DE] bg-[#111211]">
                  {pixelDiff ? (
                    <>
                      <img
                        src={pixelDiff.overlayDataUrl}
                        alt="Pixel diff heatmap"
                        className="w-full h-full object-cover"
                      />
                      <svg
                        viewBox="0 0 1000 562.5"
                        preserveAspectRatio="none"
                        className="absolute inset-0 w-full h-full pointer-events-none"
                      >
                        {pixelDiff.changedRegions.map((box, idx) => (
                          <g key={idx}>
                            <rect
                              x={box.x * 1000}
                              y={box.y * 562.5}
                              width={box.w * 1000}
                              height={box.h * 562.5}
                              fill="none"
                              stroke="#D8F738"
                              strokeWidth={3}
                              strokeDasharray="8 4"
                              rx={6}
                            />
                            <rect
                              x={box.x * 1000}
                              y={Math.max(0, box.y * 562.5 - 22)}
                              width={86}
                              height={20}
                              fill="#161716"
                              rx={4}
                            />
                            <text
                              x={box.x * 1000 + 8}
                              y={Math.max(14, box.y * 562.5 - 8)}
                              fill="#D8F738"
                              fontSize="11"
                              fontFamily="JetBrains Mono, monospace"
                              fontWeight="700"
                            >
                              DELTA #{idx + 1}
                            </text>
                          </g>
                        ))}
                      </svg>
                    </>
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-white/60 text-xs">
                      Computing visual diff...
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between gap-3 px-1">
                  <span className="font-mono text-[11px] text-[#6F736B]">
                    Diff Sensitivity: {sensitivity} (lower = highlights smaller shifts)
                  </span>
                  <input
                    type="range"
                    min={12}
                    max={65}
                    value={sensitivity}
                    onChange={(e) => setSensitivity(Number(e.target.value))}
                    className="w-44 accent-[#161716]"
                  />
                </div>
              </div>
            )}

            {viewMode === 'split' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <span className="font-mono text-[11px] font-bold text-[#161716]">
                    BEFORE · #{fromCp.shortHash} ({fromCp.label})
                  </span>
                  <img
                    src={fromCp.snapshotUrl}
                    alt={fromCp.label}
                    className="w-full aspect-video object-cover rounded-2xl border border-[#E2E4DE]"
                  />
                </div>
                <div className="space-y-1.5">
                  <span className="font-mono text-[11px] font-bold text-[#161716]">
                    AFTER · #{toCp.shortHash} ({toCp.label})
                  </span>
                  <img
                    src={toCp.snapshotUrl}
                    alt={toCp.label}
                    className="w-full aspect-video object-cover rounded-2xl border border-[#E2E4DE]"
                  />
                </div>
              </div>
            )}

            {error && <p className="text-xs font-mono text-rose-600">{error}</p>}
          </div>

          {/* RIGHT 4 COLS: GIT-STYLE TOOL DIFF & CLEANUP CHECKLIST */}
          <div className="xl:col-span-4 space-y-4">
            <div className="bento-obsidian p-5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-white/60 flex items-center gap-1.5">
                  <GitCompareArrows className="w-3.5 h-3.5 text-[#D8F738]" />
                  Diff Summary
                </span>
                {diffResult && (
                  <span className="font-mono text-[10px] px-2 py-0.5 rounded-full bg-white/10 text-[#D8F738]">
                    {diffResult.provider}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-2xl bg-[#E7F4E8] text-emerald-950 p-2.5 text-center">
                  <p className="font-mono text-lg font-extrabold">+{added.length}</p>
                  <p className="text-[10px] font-semibold">Placed</p>
                </div>
                <div className="rounded-2xl bg-[#FBF4DF] text-amber-950 p-2.5 text-center">
                  <p className="font-mono text-lg font-extrabold">~{moved.length}</p>
                  <p className="text-[10px] font-semibold">Moved</p>
                </div>
                <div className="rounded-2xl bg-[#FBEAE8] text-rose-950 p-2.5 text-center">
                  <p className="font-mono text-lg font-extrabold">-{removed.length}</p>
                  <p className="text-[10px] font-semibold">Removed</p>
                </div>
              </div>

              <p className="text-xs text-white/85 leading-relaxed">
                {loadingDiff ? 'Calculating diff...' : diffResult?.summary}
              </p>
            </div>

            {/* Unified Git-Style Diff Lines */}
            <div className="bento-card p-4 space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#6F736B]">
                Tool Movement Diff
              </h3>
              {!diffResult || diffResult.changes.length === 0 ? (
                <p className="text-xs text-[#868B82]">
                  No tool ledger records changed between these two checkpoints.
                </p>
              ) : (
                <div className="space-y-1.5 max-h-60 overflow-y-auto font-mono text-[11px]">
                  {diffResult.changes.map((ch, idx) => {
                    const style =
                      ch.type === 'added'
                        ? 'bg-[#E7F4E8] text-emerald-950 border-emerald-200'
                        : ch.type === 'moved'
                          ? 'bg-[#FBF4DF] text-amber-950 border-amber-200'
                          : ch.type === 'removed'
                            ? 'bg-[#FBEAE8] text-rose-950 border-rose-200'
                            : 'bg-[#F5F5F2] text-[#6F736B] border-[#E6E8E2]';
                    const prefix =
                      ch.type === 'added'
                        ? '+'
                        : ch.type === 'moved'
                          ? '~'
                          : ch.type === 'removed'
                            ? '-'
                            : '=';
                    return (
                      <motion.div
                        key={`${ch.toolName}-${idx}`}
                        initial={{ opacity: 0, x: -4 }}
                        animate={{ opacity: 1, x: 0 }}
                        className={`rounded-xl border px-3 py-2 ${style}`}
                      >
                        <div className="font-bold">
                          {prefix} {ch.toolName}
                        </div>
                        <div className="text-[10px] opacity-85 mt-0.5">
                          {ch.type === 'added' && `placed at ${ch.toLocation}`}
                          {ch.type === 'moved' && `${ch.fromLocation} → ${ch.toLocation}`}
                          {ch.type === 'removed' && `removed from ${ch.fromLocation}`}
                          {ch.type === 'unchanged' && `still at ${ch.toLocation}`}
                        </div>
                      </motion.div>
                    );
                  })}
                </div>
              )}

              {/* Interactive Cleanup Checklist */}
              {diffResult && diffResult.cleanupChecklist.length > 0 && (
                <div className="pt-3 border-t border-[#ECEEE8] space-y-2">
                  <h4 className="text-xs font-bold text-[#161716]">Reset / Cleanup Checklist</h4>
                  {diffResult.cleanupChecklist.map((item, idx) => {
                    const done = !!checkedItems[idx];
                    return (
                      <button
                        key={idx}
                        onClick={() =>
                          setCheckedItems((prev) => ({ ...prev, [idx]: !prev[idx] }))
                        }
                        className={`w-full text-left flex items-start gap-2 text-xs p-2 rounded-xl border transition cursor-pointer ${
                          done
                            ? 'bg-[#F5F5F2] border-transparent text-[#8E9289] line-through'
                            : 'bg-white border-[#E4E6E0] text-[#161716] hover:border-[#161716]'
                        }`}
                      >
                        <CheckCircle2
                          className={`w-4 h-4 shrink-0 mt-0.5 ${
                            done ? 'text-emerald-600' : 'text-[#C5C8C0]'
                          }`}
                        />
                        <span>{item}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
