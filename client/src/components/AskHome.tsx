import React, { useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  AlertCircle,
  ArrowUpRight,
  Camera,
  Clock,
  Compass,
  History,
  Loader2,
  MapPin,
  Mic,
  MicOff,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Volume2,
  Wrench,
  X,
} from 'lucide-react';
import type {
  PublicSettings,
  RecallAnswer,
  SightingEvent,
  ToolRecord,
  WorkspaceCheckpoint,
  WorkspaceScan,
} from '@shared/types';
import { api, formatRelativeTime } from '../lib/api';

interface AskHomeProps {
  settings: PublicSettings;
  tools: ToolRecord[];
  events: SightingEvent[];
  latestScan: WorkspaceScan | null;
  checkpoints: WorkspaceCheckpoint[];
  cameraCount: number;
  onCaptureLiveFrame: () => Promise<string | null>;
  onNavigate: (tab: 'ask' | 'watch' | 'diff' | 'scan' | 'train' | 'settings') => void;
  onRefreshAll: () => Promise<void>;
}

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  start: () => void;
  stop: () => void;
}

const CARD_TINTS = ['bg-[#E7F4E8]', 'bg-[#E8F1FD]', 'bg-[#FBF4DF]', 'bg-[#EFEAF8]'];

export const AskHome: React.FC<AskHomeProps> = ({
  settings,
  tools,
  events,
  latestScan,
  checkpoints,
  cameraCount,
  onCaptureLiveFrame,
  onNavigate,
  onRefreshAll,
}) => {
  const [subView, setSubView] = useState<'ask' | 'tools'>('ask');
  const [query, setQuery] = useState('');
  const [attachLiveCam, setAttachLiveCam] = useState(true);
  const [isAsking, setIsAsking] = useState(false);
  const [answer, setAnswer] = useState<RecallAnswer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isListening, setIsListening] = useState(false);

  // Tool ledger filter & quick add
  const [toolFilter, setToolFilter] = useState('');
  const [expandedToolId, setExpandedToolId] = useState<string | null>(null);
  const [showAddTool, setShowAddTool] = useState(false);
  const [newToolName, setNewToolName] = useState('');
  const [newToolLoc, setNewToolLoc] = useState('');

  const hasLiveCamera = cameraCount > 0;
  const locatedTools = useMemo(() => tools.filter((t) => t.lastSeenLocation), [tools]);

  const filteredTools = useMemo(() => {
    const q = toolFilter.trim().toLowerCase();
    if (!q) return tools;
    return tools.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        (t.lastSeenLocation ?? '').toLowerCase().includes(q)
    );
  }, [toolFilter, tools]);

  const speakText = (text: string) => {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text.replace(/\*\*/g, '').replace(/[•]/g, ''));
    utter.rate = 1.04;
    window.speechSynthesis.speak(utter);
  };

  const askQuestion = async (q: string) => {
    const trimmed = q.trim();
    if (!trimmed) return;
    setIsAsking(true);
    setError(null);
    try {
      const liveFrame = hasLiveCamera && attachLiveCam ? await onCaptureLiveFrame() : null;
      const res = await api.askRecall(trimmed, liveFrame);
      setAnswer(res);
      if (settings.voiceReplyEnabled) speakText(res.answer);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Recall query failed');
    } finally {
      setIsAsking(false);
    }
  };

  const toggleVoice = () => {
    const SpeechRec =
      (window as unknown as { SpeechRecognition?: new () => SpeechRecognitionInstance })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => SpeechRecognitionInstance })
        .webkitSpeechRecognition;

    if (!SpeechRec) {
      setError('Voice recognition is unavailable in this browser.');
      return;
    }
    if (isListening) {
      setIsListening(false);
      return;
    }
    const rec = new SpeechRec();
    rec.lang = 'en-US';
    rec.interimResults = false;
    rec.onresult = (ev) => {
      const transcript = ev.results[0]?.[0]?.transcript ?? '';
      if (transcript) {
        setQuery(transcript);
        void askQuestion(transcript);
      }
    };
    rec.onend = () => setIsListening(false);
    rec.onerror = () => setIsListening(false);
    setIsListening(true);
    rec.start();
  };

  const handleAddTool = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newToolName.trim()) return;
    if (newToolLoc.trim()) {
      await api.recordEvent({
        toolName: newToolName.trim(),
        action: 'placed',
        locationDescription: newToolLoc.trim(),
        confidence: 1,
        source: 'manual',
      });
    } else {
      await api.createTool({ name: newToolName.trim() });
    }
    setNewToolName('');
    setNewToolLoc('');
    setShowAddTool(false);
    await onRefreshAll();
  };

  const quickChips = [
    hasLiveCamera ? 'What can you see right now?' : 'Where did I leave my tweezers?',
    locatedTools[0] ? `Where is the ${locatedTools[0].name}?` : 'What tools did I use recently?',
    'List everything on my desk',
  ];

  return (
    <div className="space-y-6 max-w-5xl">
      {/* Clean 2-Pill Sub-Switch */}
      <div className="flex items-center justify-between gap-3">
        <div className="inline-flex items-center bg-white rounded-full p-1 border border-[#E2E4DE]">
          <button
            onClick={() => setSubView('ask')}
            className={`px-4 py-1.5 rounded-full text-xs font-bold cursor-pointer transition ${
              subView === 'ask' ? 'bg-[#161716] text-white' : 'text-[#6F736B] hover:text-[#161716]'
            }`}
          >
            Ask Assistant
          </button>
          <button
            onClick={() => setSubView('tools')}
            className={`px-4 py-1.5 rounded-full text-xs font-bold flex items-center gap-1.5 cursor-pointer transition ${
              subView === 'tools' ? 'bg-[#161716] text-white' : 'text-[#6F736B] hover:text-[#161716]'
            }`}
          >
            My Tools
            <span
              className={`font-mono text-[10px] px-1.5 py-0.2 rounded-full ${
                subView === 'tools' ? 'bg-white/20 text-[#D8F738]' : 'bg-[#F0F1EC] text-[#5A5E56]'
              }`}
            >
              {tools.length}
            </span>
          </button>
        </div>

        {subView === 'tools' && (
          <button
            onClick={() => setShowAddTool((v) => !v)}
            className="px-4 py-2 rounded-full bg-[#161716] hover:bg-[#2B2D2B] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5 text-[#D8F738]" />
            Log Tool
          </button>
        )}
      </div>

      {/* VIEW 1: SERENE ASK ASSISTANT */}
      {subView === 'ask' && (
        <div className="space-y-6">
          {/* Primary Centered Ask Card */}
          <div className="bento-card p-6 sm:p-8 space-y-5">
            <div>
              <h2 className="text-xl sm:text-2xl font-extrabold text-[#161716]">
                Where did you put it?
              </h2>
              <p className="text-xs sm:text-sm text-[#6F736B] mt-1">
                Ask in plain English — Tool Buddy checks your memory ledger
                {hasLiveCamera ? ' and your live camera feed.' : '.'}
              </p>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void askQuestion(query);
              }}
              className="flex flex-wrap sm:flex-nowrap items-center gap-2.5"
            >
              <div className="relative flex-1 min-w-[220px]">
                <Search className="w-4 h-4 text-[#6F736B] absolute left-4 top-1/2 -translate-y-1/2" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={
                    hasLiveCamera
                      ? 'Ask "What can you see?" or "Where are my tweezers?"'
                      : 'Ask "Where did I place my tweezers?"'
                  }
                  className="w-full bg-[#F5F5F2] border border-transparent focus:border-[#161716] focus:bg-white rounded-full pl-11 pr-4 py-3 text-sm text-[#161716] placeholder:text-[#868B82] focus:outline-none transition"
                />
              </div>

              {hasLiveCamera && (
                <button
                  type="button"
                  onClick={() => setAttachLiveCam((v) => !v)}
                  className={`px-3.5 py-3 rounded-full text-xs font-semibold flex items-center gap-1.5 border cursor-pointer transition shrink-0 ${
                    attachLiveCam
                      ? 'bg-[#E7F4E8] border-emerald-300 text-emerald-950'
                      : 'bg-[#F5F5F2] border-[#E2E4DE] text-[#6F736B]'
                  }`}
                >
                  <Camera className="w-3.5 h-3.5" />
                  {attachLiveCam ? 'Live Cam On' : 'Cam Off'}
                </button>
              )}

              <button
                type="button"
                onClick={toggleVoice}
                title="Speak question"
                className={`w-11 h-11 rounded-full border flex items-center justify-center cursor-pointer transition shrink-0 ${
                  isListening
                    ? 'bg-rose-500 border-rose-500 text-white animate-pulse'
                    : 'bg-[#F5F5F2] hover:bg-[#E7E9E3] border-[#E2E4DE] text-[#161716]'
                }`}
              >
                {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              </button>

              <button
                type="submit"
                disabled={isAsking || !query.trim()}
                className="px-6 py-3 rounded-full bg-[#161716] hover:bg-[#2B2D2B] disabled:opacity-35 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer transition shrink-0"
              >
                {isAsking ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <ArrowUpRight className="w-4 h-4 text-[#D8F738]" />
                )}
                Ask
              </button>
            </form>

            <div className="flex flex-wrap items-center gap-2">
              {quickChips.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => {
                    setQuery(chip);
                    void askQuestion(chip);
                  }}
                  className="text-xs font-medium px-3.5 py-1.5 rounded-full bg-[#F5F5F2] hover:bg-[#161716] hover:text-white text-[#4A4E47] cursor-pointer transition"
                >
                  {chip}
                </button>
              ))}
            </div>

            {error && <p className="font-mono text-xs text-rose-600">{error}</p>}

            {/* Answer Panel */}
            <AnimatePresence>
              {answer && (
                <motion.div
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 8 }}
                  className="rounded-[22px] bg-[#161716] text-white p-5 space-y-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <div className="w-9 h-9 rounded-full bg-[#D8F738] text-[#161716] flex items-center justify-center shrink-0">
                        <Sparkles className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2 mb-1.5">
                          <span className="font-mono text-[10px] uppercase px-2.5 py-0.5 rounded-full bg-white/12 text-[#D8F738] font-semibold">
                            {answer.provider}
                            {answer.modelUsed ? ` · ${answer.modelUsed.split('/').pop()}` : ''}
                          </span>
                          {answer.usedLiveCamera && (
                            <span className="font-mono text-[10px] px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300">
                              LIVE CAMERA
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => speakText(answer.answer)}
                            className="text-white/60 hover:text-[#D8F738] cursor-pointer"
                            title="Read aloud"
                          >
                            <Volume2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <p className="text-sm sm:text-base text-white/95 whitespace-pre-line leading-relaxed">
                          {answer.answer.replace(/\*\*/g, '')}
                        </p>
                      </div>
                    </div>
                    <button
                      onClick={() => setAnswer(null)}
                      className="w-7 h-7 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {answer.fallbackReason && (
                    <div className="rounded-xl bg-amber-400/12 border border-amber-400/30 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-200">
                      <span className="flex items-center gap-2">
                        <AlertCircle className="w-4 h-4 shrink-0 text-amber-300" />
                        <span>{answer.fallbackReason}</span>
                      </span>
                      <button
                        onClick={() => onNavigate('settings')}
                        className="px-3 py-1 rounded-full bg-[#D8F738] text-[#161716] font-bold text-[11px] cursor-pointer"
                      >
                        Fix in Settings
                      </button>
                    </div>
                  )}

                  {answer.matchedEvents.some((e) => e.snapshotUrl) && (
                    <div className="pt-3 border-t border-white/10 flex gap-3 overflow-x-auto">
                      {answer.matchedEvents
                        .filter((e) => e.snapshotUrl)
                        .slice(0, 3)
                        .map((ev) => (
                          <div
                            key={ev.id}
                            className="shrink-0 w-56 rounded-2xl border border-white/10 bg-white/5 overflow-hidden"
                          >
                            <div className="relative aspect-video bg-black">
                              <img
                                src={ev.snapshotUrl!}
                                alt={ev.toolName}
                                className="w-full h-full object-cover"
                              />
                              {ev.bbox && (
                                <div
                                  className="absolute border-2 border-[#D8F738] bg-[#D8F738]/20 rounded-sm"
                                  style={{
                                    left: `${ev.bbox.x * 100}%`,
                                    top: `${ev.bbox.y * 100}%`,
                                    width: `${ev.bbox.w * 100}%`,
                                    height: `${ev.bbox.h * 100}%`,
                                  }}
                                />
                              )}
                            </div>
                            <div className="p-2.5">
                              <div className="flex justify-between text-[11px]">
                                <span className="font-bold">{ev.toolName}</span>
                                <span className="font-mono text-white/50">
                                  {formatRelativeTime(ev.createdAt)}
                                </span>
                              </div>
                              <p className="text-[11px] text-white/75 truncate mt-0.5">
                                {ev.locationDescription}
                              </p>
                            </div>
                          </div>
                        ))}
                    </div>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* 3 Calm Status Cards (iDraft / Overview Bento Pattern) */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <button
              onClick={() => onNavigate('watch')}
              className="bento-obsidian p-5 text-left hover:scale-[1.01] transition cursor-pointer flex flex-col justify-between min-h-[132px]"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-white/60">Live Cameras</span>
                <Camera className="w-4 h-4 text-[#D8F738]" />
              </div>
              <div>
                <p className="text-3xl font-extrabold">{cameraCount}</p>
                <p className="text-xs text-white/60 mt-1">
                  {cameraCount > 0 ? 'Streaming on Watch Bench →' : 'Connect webcam or phone →'}
                </p>
              </div>
            </button>

            <button
              onClick={() => onNavigate('scan')}
              className="bento-card p-5 text-left hover:border-[#161716] transition cursor-pointer flex flex-col justify-between min-h-[132px]"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#6F736B]">Room Scan</span>
                <Compass className="w-4 h-4 text-[#161716]" />
              </div>
              <div>
                <p className="text-3xl font-extrabold text-[#161716]">
                  {latestScan ? latestScan.landmarks.length : 0}
                </p>
                <p className="text-xs text-[#6F736B] mt-1">
                  {latestScan ? 'Landmarks mapped · Rescan →' : 'Scan room before working →'}
                </p>
              </div>
            </button>

            <button
              onClick={() => onNavigate('diff')}
              className="bento-card p-5 text-left hover:border-[#161716] transition cursor-pointer flex flex-col justify-between min-h-[132px]"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#6F736B]">Diff Checkpoints</span>
                <span className="w-2.5 h-2.5 rounded-full bg-[#D8F738] ring-4 ring-[#D8F738]/30" />
              </div>
              <div>
                <p className="text-3xl font-extrabold text-[#161716]">{checkpoints.length}</p>
                <p className="text-xs text-[#6F736B] mt-1">Compare desk before &amp; after →</p>
              </div>
            </button>
          </div>

          {/* Latest Spotted Tools Strip */}
          {locatedTools.length > 0 && (
            <div className="bento-card p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-[#161716]">Last Known Locations</h3>
                <button
                  onClick={() => setSubView('tools')}
                  className="text-xs font-semibold text-[#6F736B] hover:text-[#161716] cursor-pointer"
                >
                  View all ({tools.length}) →
                </button>
              </div>
              <div className="divide-y divide-[#ECEEE8]">
                {locatedTools.slice(0, 5).map((tool) => (
                  <div key={tool.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      {tool.lastSnapshotUrl ? (
                        <img
                          src={tool.lastSnapshotUrl}
                          alt={tool.name}
                          className="w-12 h-9 rounded-xl object-cover border border-[#E2E4DE] shrink-0"
                        />
                      ) : (
                        <div className="w-12 h-9 rounded-xl bg-[#F5F5F2] flex items-center justify-center shrink-0">
                          <Wrench className="w-4 h-4 text-[#868B82]" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-[#161716] truncate">{tool.name}</p>
                        <p className="text-xs text-[#6F736B] truncate">{tool.lastSeenLocation}</p>
                      </div>
                    </div>
                    <span className="font-mono text-[11px] text-[#868B82] shrink-0">
                      {formatRelativeTime(tool.lastSeenAt)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* VIEW 2: MY TOOLS LEDGER */}
      {subView === 'tools' && (
        <div className="space-y-4">
          {showAddTool && (
            <form onSubmit={handleAddTool} className="bento-card p-4 flex flex-wrap items-center gap-2.5">
              <input
                value={newToolName}
                onChange={(e) => setNewToolName(e.target.value)}
                placeholder="Tool name (e.g. Tweezers)"
                className="flex-1 min-w-[160px] bg-[#F5F5F2] rounded-full px-4 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-[#161716]"
              />
              <input
                value={newToolLoc}
                onChange={(e) => setNewToolLoc(e.target.value)}
                placeholder="Current location (optional)"
                className="flex-1 min-w-[200px] bg-[#F5F5F2] rounded-full px-4 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-[#161716]"
              />
              <button
                type="submit"
                disabled={!newToolName.trim()}
                className="px-5 py-2 rounded-full bg-[#161716] text-white text-xs font-bold cursor-pointer disabled:opacity-35"
              >
                Save
              </button>
            </form>
          )}

          <div className="relative">
            <Search className="w-4 h-4 text-[#868B82] absolute left-4 top-1/2 -translate-y-1/2" />
            <input
              value={toolFilter}
              onChange={(e) => setToolFilter(e.target.value)}
              placeholder="Filter tools or locations..."
              className="w-full bg-white border border-[#E2E4DE] focus:border-[#161716] rounded-full pl-11 pr-4 py-2.5 text-xs focus:outline-none"
            />
          </div>

          {filteredTools.length === 0 ? (
            <div className="bento-dashed p-12 text-center">
              <Wrench className="w-7 h-7 text-[#868B82] mx-auto mb-2" />
              <p className="text-sm font-bold text-[#161716]">No tools logged yet</p>
              <p className="text-xs text-[#6F736B] mt-1">
                Connect a camera on Watch Bench or click <strong>+ Log Tool</strong> above.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredTools.map((tool, idx) => {
                const hist = events.filter((e) => e.toolId === tool.id);
                const expanded = expandedToolId === tool.id;
                return (
                  <div key={tool.id} className="bento-card overflow-hidden flex flex-col">
                    <div
                      className={`relative aspect-video ${CARD_TINTS[idx % CARD_TINTS.length]} border-b border-[#ECEEE8]`}
                    >
                      {tool.lastSnapshotUrl ? (
                        <>
                          <img
                            src={tool.lastSnapshotUrl}
                            alt={tool.name}
                            className="w-full h-full object-cover"
                          />
                          {tool.lastBbox && (
                            <div
                              className="absolute border-2 border-[#D8F738] bg-[#D8F738]/20 rounded-sm"
                              style={{
                                left: `${tool.lastBbox.x * 100}%`,
                                top: `${tool.lastBbox.y * 100}%`,
                                width: `${tool.lastBbox.w * 100}%`,
                                height: `${tool.lastBbox.h * 100}%`,
                              }}
                            />
                          )}
                        </>
                      ) : (
                        <div className="w-full h-full flex items-center justify-center font-mono text-[10px] text-[#6F736B]">
                          NO PHOTO YET
                        </div>
                      )}
                      <button
                        onClick={async () => {
                          await api.deleteTool(tool.id);
                          await onRefreshAll();
                        }}
                        className="absolute top-2.5 right-2.5 w-7 h-7 rounded-full bg-white/90 hover:bg-rose-500 text-[#161716] hover:text-white flex items-center justify-center cursor-pointer transition"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="p-4 flex-1 flex flex-col justify-between gap-2.5">
                      <div>
                        <h3 className="text-sm font-extrabold text-[#161716]">{tool.name}</h3>
                        <p className="text-xs text-[#555952] mt-1 flex items-start gap-1.5">
                          <MapPin className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#161716]" />
                          <span>{tool.lastSeenLocation ?? 'Not spotted yet'}</span>
                        </p>
                        <p className="font-mono text-[10px] text-[#868B82] mt-1.5 flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {formatRelativeTime(tool.lastSeenAt)}
                        </p>
                      </div>

                      {hist.length > 0 && (
                        <div className="pt-2 border-t border-[#ECEEE8]">
                          <button
                            onClick={() => setExpandedToolId(expanded ? null : tool.id)}
                            className="text-xs font-semibold text-[#161716] flex items-center gap-1 cursor-pointer"
                          >
                            <History className="w-3.5 h-3.5" />
                            {expanded ? 'Hide history' : `History (${hist.length})`}
                          </button>
                          {expanded && (
                            <div className="mt-2 space-y-1 max-h-28 overflow-y-auto">
                              {hist.slice(0, 6).map((ev) => (
                                <p key={ev.id} className="text-[11px] text-[#5A5E56]">
                                  <span className="font-mono font-bold text-[#161716]">
                                    {ev.action}:
                                  </span>{' '}
                                  {ev.locationDescription}
                                </p>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
