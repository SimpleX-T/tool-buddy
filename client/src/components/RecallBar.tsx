import React, { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Loader2, MapPin, Mic, MicOff, Search, Send, Sparkles, Volume2, X } from 'lucide-react';
import type { PublicSettings, RecallAnswer, ToolRecord } from '@shared/types';
import { api, formatRelativeTime } from '../lib/api';

interface RecallBarProps {
  settings: PublicSettings;
  tools: ToolRecord[];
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

export const RecallBar: React.FC<RecallBarProps> = ({ settings, tools }) => {
  const [query, setQuery] = useState('');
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
      const res = await api.askRecall(trimmed);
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
      setError('Voice recognition is not supported in this browser.');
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
    tools[0] ? `Where did I put the ${tools[0].name}?` : 'Where did I put my tweezers?',
    'What tools did I use recently?',
    'Show everything on my workbench',
  ];

  return (
    <div className="instrument-card rounded-2xl p-3.5">
      <form onSubmit={handleSubmit} className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-amber-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder='Ask Tool Buddy: "Where did I place my tweezers?" or "What is on the brown table?"'
            className="w-full bg-[#121511] border border-[#32392F] focus:border-amber-500 rounded-xl pl-10 pr-4 py-2.5 text-sm text-[#F3F1EA] placeholder:text-[#788073] focus:outline-none transition"
          />
        </div>

        <button
          type="button"
          onClick={toggleVoiceInput}
          title="Ask with voice"
          className={`p-2.5 rounded-xl border transition cursor-pointer ${
            isListening
              ? 'bg-rose-500/20 border-rose-500/50 text-rose-300 animate-pulse'
              : 'bg-[#222620] hover:bg-[#2C3229] border-[#343B31] text-[#C8CBC2]'
          }`}
        >
          {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
        </button>

        <button
          type="submit"
          disabled={isAsking || !query.trim()}
          className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-[#111311] font-display font-bold text-sm flex items-center gap-1.5 cursor-pointer transition shrink-0"
        >
          {isAsking ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
          Ask
        </button>
      </form>

      {/* Quick chips */}
      <div className="flex flex-wrap items-center gap-1.5 mt-2.5">
        <span className="font-mono text-[10px] uppercase text-[#7E8778] mr-1">Try:</span>
        {quickPrompts.map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => {
              setQuery(p);
              void askQuestion(p);
            }}
            className="text-[11px] px-2.5 py-1 rounded-lg bg-[#1C201A] hover:bg-[#272D25] border border-[#2F352C] text-[#C8CBC2] hover:text-[#F3F1EA] cursor-pointer transition"
          >
            {p}
          </button>
        ))}
      </div>

      {error && <p className="mt-2 font-mono text-xs text-rose-400">{error}</p>}

      {/* Answer Drawer */}
      <AnimatePresence>
        {answer && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            className="mt-3 rounded-xl border border-amber-500/35 bg-[#151914] p-3.5"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                <div className="p-1.5 rounded-lg bg-amber-500/15 text-amber-400 mt-0.5 shrink-0">
                  <Sparkles className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 mb-1">
                    <span className="font-mono text-[10px] uppercase px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
                      {answer.provider.toUpperCase()}
                    </span>
                    <button
                      type="button"
                      onClick={() => speakText(answer.answer)}
                      className="text-[#9CA396] hover:text-amber-300 cursor-pointer"
                      title="Read aloud"
                    >
                      <Volume2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <p className="text-sm text-[#F3F1EA] whitespace-pre-line leading-relaxed">
                    {answer.answer.replace(/\*\*/g, '')}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAnswer(null)}
                className="text-[#848C7E] hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {answer.matchedEvents.some((e) => e.snapshotUrl) && (
              <div className="mt-3 pt-3 border-t border-[#2A3027] flex gap-3 overflow-x-auto">
                {answer.matchedEvents
                  .filter((e) => e.snapshotUrl)
                  .slice(0, 3)
                  .map((ev) => (
                    <div
                      key={ev.id}
                      className="shrink-0 w-56 rounded-lg border border-[#30362D] bg-[#111311] overflow-hidden"
                    >
                      <div className="relative aspect-video bg-black">
                        <img
                          src={ev.snapshotUrl!}
                          alt={ev.toolName}
                          className="w-full h-full object-cover"
                        />
                        {ev.bbox && (
                          <div
                            className="absolute border-2 border-amber-400 bg-amber-400/15 rounded-sm"
                            style={{
                              left: `${ev.bbox.x * 100}%`,
                              top: `${ev.bbox.y * 100}%`,
                              width: `${ev.bbox.w * 100}%`,
                              height: `${ev.bbox.h * 100}%`,
                            }}
                          />
                        )}
                      </div>
                      <div className="p-2">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-semibold text-[#F3F1EA]">{ev.toolName}</span>
                          <span className="font-mono text-[#889082]">
                            {formatRelativeTime(ev.createdAt)}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#A9B1A2] truncate flex items-center gap-1 mt-0.5">
                          <MapPin className="w-3 h-3 text-amber-400 shrink-0" />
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
