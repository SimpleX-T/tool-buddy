import React, { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  AlertCircle,
  ArrowUpRight,
  Camera,
  Loader2,
  MapPin,
  Mic,
  MicOff,
  Search,
  Sparkles,
  Volume2,
  X,
} from 'lucide-react';
import type { PublicSettings, RecallAnswer, ToolRecord } from '@shared/types';
import { api, formatRelativeTime } from '../lib/api';

interface RecallBarProps {
  settings: PublicSettings;
  tools: ToolRecord[];
  hasLiveCamera: boolean;
  onCaptureLiveFrame: () => Promise<string | null>;
  onOpenSettings: () => void;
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

export const RecallBar: React.FC<RecallBarProps> = ({
  settings,
  tools,
  hasLiveCamera,
  onCaptureLiveFrame,
  onOpenSettings,
}) => {
  const [query, setQuery] = useState('');
  const [attachLiveCam, setAttachLiveCam] = useState(true);
  const [isAsking, setIsAsking] = useState(false);
  const [answer, setAnswer] = useState<RecallAnswer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isListening, setIsListening] = useState(false);

  const speakText = (text: string) => {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const clean = text.replace(/\*\*/g, '').replace(/[•]/g, '');
    const utter = new SpeechSynthesisUtterance(clean);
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
      if (settings.voiceReplyEnabled) {
        speakText(res.answer);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Recall query failed');
    } finally {
      setIsAsking(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void askQuestion(query);
  };

  const toggleVoiceInput = () => {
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

  const quickPrompts = [
    hasLiveCamera ? 'What can you see right now?' : 'Where did I leave my tweezers?',
    tools[0] ? `Where is the ${tools[0].name}?` : 'What tools did I use recently?',
    'Show everything on my workbench',
  ];

  return (
    <div className="bento-card p-3 sm:p-3.5">
      <form onSubmit={handleSubmit} className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-[#6F736B] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              hasLiveCamera
                ? 'Ask Tool Buddy: "What can you see?" or "Where did I place my tweezers?"'
                : 'Ask Tool Buddy: "Where did I place my tweezers?"'
            }
            className="w-full bg-[#F5F5F2] border border-transparent focus:border-[#161716] focus:bg-white rounded-full pl-11 pr-4 py-2.5 text-sm text-[#161716] placeholder:text-[#868B82] focus:outline-none transition"
          />
        </div>

        {hasLiveCamera && (
          <button
            type="button"
            onClick={() => setAttachLiveCam((v) => !v)}
            title="Send live webcam frame along with your question"
            className={`hidden sm:flex px-3 py-2 rounded-full text-[11px] font-semibold items-center gap-1.5 border cursor-pointer transition shrink-0 ${
              attachLiveCam
                ? 'bg-[#E7F4E8] border-emerald-300 text-emerald-950'
                : 'bg-[#F5F5F2] border-[#E2E4DE] text-[#6F736B]'
            }`}
          >
            <Camera className="w-3.5 h-3.5" />
            {attachLiveCam ? 'Live Cam On' : 'Text Only'}
          </button>
        )}

        <button
          type="button"
          onClick={toggleVoiceInput}
          title="Ask with voice"
          className={`w-10 h-10 rounded-full border flex items-center justify-center transition cursor-pointer shrink-0 ${
            isListening
              ? 'bg-rose-500 border-rose-500 text-white animate-pulse'
              : 'bg-[#F5F5F2] hover:bg-[#E7E8E3] border-[#E2E4DE] text-[#161716]'
          }`}
        >
          {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
        </button>

        <button
          type="submit"
          disabled={isAsking || !query.trim()}
          className="px-5 py-2.5 rounded-full bg-[#161716] hover:bg-[#2B2D2B] disabled:opacity-35 text-white font-semibold text-xs flex items-center gap-1.5 cursor-pointer transition shrink-0"
        >
          {isAsking ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <ArrowUpRight className="w-3.5 h-3.5" />
          )}
          Ask
        </button>
      </form>

      <div className="flex flex-wrap items-center gap-1.5 mt-2.5 px-1">
        <span className="font-mono text-[10px] uppercase tracking-wider text-[#868B82] mr-1">
          Quick ask
        </span>
        {quickPrompts.map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => {
              setQuery(p);
              void askQuestion(p);
            }}
            className="text-[11px] font-medium px-3 py-1 rounded-full bg-[#F5F5F2] hover:bg-[#161716] hover:text-white text-[#4A4E47] cursor-pointer transition"
          >
            {p}
          </button>
        ))}
      </div>

      {error && <p className="mt-2 px-2 font-mono text-xs text-rose-600">{error}</p>}

      <AnimatePresence>
        {answer && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            className="mt-3 rounded-[20px] bg-[#161716] text-white p-4 space-y-3"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0 flex-1">
                <div className="w-8 h-8 rounded-full bg-[#D8F738] text-[#161716] flex items-center justify-center shrink-0 mt-0.5">
                  <Sparkles className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 mb-1">
                    <span
                      className={`font-mono text-[10px] uppercase px-2 py-0.5 rounded-full font-semibold ${
                        answer.provider === 'local-memory'
                          ? 'bg-amber-400/20 text-amber-300'
                          : 'bg-[#D8F738]/20 text-[#D8F738]'
                      }`}
                    >
                      {answer.provider}
                      {answer.modelUsed ? ` · ${answer.modelUsed.split('/').pop()}` : ''}
                    </span>
                    {answer.usedLiveCamera && (
                      <span className="font-mono text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300">
                        LIVE CAMERA VIEW
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => speakText(answer.answer)}
                      className="text-white/60 hover:text-[#D8F738] cursor-pointer transition"
                      title="Read aloud"
                    >
                      <Volume2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <p className="text-sm text-white/95 whitespace-pre-line leading-relaxed">
                    {answer.answer.replace(/\*\*/g, '')}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAnswer(null)}
                className="w-7 h-7 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white/80 cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {answer.fallbackReason && (
              <div className="rounded-xl bg-amber-400/12 border border-amber-400/30 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-200">
                <span className="flex items-center gap-2 min-w-0">
                  <AlertCircle className="w-4 h-4 shrink-0 text-amber-300" />
                  <span>{answer.fallbackReason}</span>
                </span>
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="px-3 py-1 rounded-full bg-[#D8F738] text-[#161716] font-bold text-[11px] cursor-pointer shrink-0"
                >
                  Open Settings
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
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-semibold text-white">{ev.toolName}</span>
                          <span className="font-mono text-white/50">
                            {formatRelativeTime(ev.createdAt)}
                          </span>
                        </div>
                        <p className="text-[11px] text-white/75 truncate flex items-center gap-1 mt-0.5">
                          <MapPin className="w-3 h-3 text-[#D8F738] shrink-0" />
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
  );
};
