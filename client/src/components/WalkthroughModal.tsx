import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  ArrowLeft,
  ArrowRight,
  Brain,
  Camera,
  Check,
  Compass,
  GitCompareArrows,
  Search,
  Sparkles,
  X,
} from 'lucide-react';

interface WalkthroughModalProps {
  open: boolean;
  onClose: () => void;
  onJumpTo: (tab: 'watch' | 'diff' | 'scan' | 'train' | 'ledger' | 'settings') => void;
}

const STEPS = [
  {
    number: '01',
    tag: 'BEFORE YOU START',
    title: 'Scan your workspace once for spatial memory',
    body: 'Point your camera at 2–4 angles of your room before working. Tool Buddy maps furniture, doors, tables, and shelves so it speaks in real landmarks like "beside the brown table beside the door".',
    targetTab: 'scan' as const,
    ctaLabel: 'Open Workspace Scan',
    icon: Compass,
    tint: 'bg-[#E7F4E8]',
    visual: (
      <div className="grid grid-cols-3 gap-2.5 w-full">
        {['Center Bench', 'Brown Table · Door', 'Left Pegboard'].map((label, i) => (
          <div
            key={label}
            className={`rounded-2xl p-3 border ${
              i === 1
                ? 'bg-[#161716] text-white border-[#161716]'
                : 'bg-white text-[#161716] border-[#E2E4DE]'
            }`}
          >
            <div className="flex items-center justify-between mb-3">
              <span className="font-mono text-[10px] opacity-60">0{i + 1}</span>
              <span
                className={`w-2.5 h-2.5 rounded-full ${
                  i === 1 ? 'bg-[#D8F738]' : 'bg-emerald-500'
                }`}
              />
            </div>
            <p className="text-xs font-semibold leading-tight">{label}</p>
            <p className="font-mono text-[10px] opacity-60 mt-1">MAPPED</p>
          </div>
        ))}
      </div>
    ),
  },
  {
    number: '02',
    tag: 'MULTI-ANGLE COVERAGE',
    title: 'Connect multiple cameras for zero blind spots',
    body: 'Attach an overhead webcam for your main desk plus a second USB or phone/IP camera pointing at side tables and doors. Every camera runs its own motion detector independently.',
    targetTab: 'watch' as const,
    ctaLabel: 'Connect Cameras',
    icon: Camera,
    tint: 'bg-[#E8F1FD]',
    visual: (
      <div className="grid grid-cols-2 gap-2.5 w-full">
        <div className="rounded-2xl bg-[#161716] text-white p-3.5 relative overflow-hidden">
          <div className="flex items-center gap-1.5 mb-2">
            <span className="w-2 h-2 rounded-full bg-[#D8F738]" />
            <span className="font-mono text-[10px]">CAM 1 · OVERHEAD</span>
          </div>
          <div className="h-12 rounded-xl border border-dashed border-white/25 flex items-center justify-center font-mono text-[10px] text-white/70">
            Soldering Mat
          </div>
        </div>
        <div className="rounded-2xl bg-white border border-[#E2E4DE] text-[#161716] p-3.5">
          <div className="flex items-center gap-1.5 mb-2">
            <span className="w-2 h-2 rounded-full bg-emerald-500" />
            <span className="font-mono text-[10px] text-[#6F736B]">CAM 2 · DOOR TABLE</span>
          </div>
          <div className="h-12 rounded-xl border border-dashed border-[#C8CCC3] bg-[#F5F5F2] flex items-center justify-center font-mono text-[10px] text-[#6F736B]">
            Tweezers spotted
          </div>
        </div>
      </div>
    ),
  },
  {
    number: '03',
    tag: 'GIT DIFF FOR YOUR DESK',
    title: 'Compare workspace checkpoints over time',
    body: 'Tool Buddy snapshots your desk at intervals (like git commits). Open Workspace Diff to wipe between 2:00 PM and 4:00 PM, view a pixel-change heatmap, and get a + / ~ / - cleanup list.',
    targetTab: 'diff' as const,
    ctaLabel: 'Explore Workspace Diff',
    icon: GitCompareArrows,
    tint: 'bg-[#FBF4DF]',
    visual: (
      <div className="w-full space-y-2">
        <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-white border border-[#E2E4DE]">
          <div className="flex items-center gap-2">
            <span className="w-5 h-5 rounded-full bg-[#D8F738] text-[#161716] font-mono text-[10px] font-bold flex items-center justify-center">
              A
            </span>
            <span className="font-mono text-[11px]">#a1b2 · 14:00 Clean</span>
          </div>
          <span className="font-mono text-[10px] text-[#6F736B]">━━━▶</span>
          <div className="flex items-center gap-2">
            <span className="w-5 h-5 rounded-full bg-[#161716] text-white font-mono text-[10px] font-bold flex items-center justify-center">
              B
            </span>
            <span className="font-mono text-[11px]">#f9c3 · 15:30 Messy</span>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2 font-mono text-[10px]">
          <div className="px-2.5 py-1.5 rounded-lg bg-[#E7F4E8] text-emerald-900">
            + Tweezers → Door Table
          </div>
          <div className="px-2.5 py-1.5 rounded-lg bg-[#FBF4DF] text-amber-900">
            ~ Iron → Left Shelf
          </div>
        </div>
      </div>
    ),
  },
  {
    number: '04',
    tag: 'INSTANT RECALL',
    title: 'Just ask whenever you lose a tool',
    body: 'Type or click the microphone in the top bar anytime: "Where did I put my tweezers?" Tool Buddy replies in plain English and shows the exact cropped snapshot with a highlight box.',
    targetTab: 'ledger' as const,
    ctaLabel: 'View Tool Ledger',
    icon: Search,
    tint: 'bg-[#EFEAF8]',
    visual: (
      <div className="w-full space-y-2">
        <div className="rounded-full bg-white border border-[#E2E4DE] px-4 py-2 text-xs text-[#6F736B] flex items-center justify-between">
          <span>"Where did I leave my tweezers?"</span>
          <span className="px-2 py-0.5 rounded-full bg-[#161716] text-white text-[10px] font-semibold">
            Ask
          </span>
        </div>
        <div className="rounded-2xl bg-[#161716] text-white p-3 text-xs leading-relaxed">
          <span className="inline-block w-2 h-2 rounded-full bg-[#D8F738] mr-2" />
          You placed the <strong>Tweezers</strong> beside the brown table beside the door 6 minutes
          ago.
        </div>
      </div>
    ),
  },
  {
    number: '05',
    tag: 'CLOUD + 100% LOCAL AI',
    title: 'Run on Hugging Face or train your own local model',
    body: 'Use your Hugging Face token for Hybrid Smart Watch, connect local Ollama, or capture 5-photo bursts in Train Local Model to train an on-device neural classifier saved right to PostgreSQL.',
    targetTab: 'train' as const,
    ctaLabel: 'Open Local Trainer',
    icon: Brain,
    tint: 'bg-[#E7F4E8]',
    visual: (
      <div className="grid grid-cols-3 gap-2 w-full text-center">
        <div className="rounded-2xl bg-[#161716] text-white p-3">
          <p className="text-lg font-bold font-mono text-[#D8F738]">HF</p>
          <p className="text-[10px] opacity-75 mt-0.5">Online VLM</p>
        </div>
        <div className="rounded-2xl bg-white border border-[#E2E4DE] p-3">
          <p className="text-lg font-bold font-mono">TF.js</p>
          <p className="text-[10px] text-[#6F736B] mt-0.5">Trained Local</p>
        </div>
        <div className="rounded-2xl bg-white border border-[#E2E4DE] p-3">
          <p className="text-lg font-bold font-mono">Local</p>
          <p className="text-[10px] text-[#6F736B] mt-0.5">Ollama VLM</p>
        </div>
      </div>
    ),
  },
];

export const WalkthroughModal: React.FC<WalkthroughModalProps> = ({ open, onClose, onJumpTo }) => {
  const [stepIndex, setStepIndex] = useState(0);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight') setStepIndex((i) => Math.min(STEPS.length - 1, i + 1));
      if (e.key === 'ArrowLeft') setStepIndex((i) => Math.max(0, i - 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const step = STEPS[stepIndex];
  const Icon = step.icon;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#161716]/45 backdrop-blur-sm"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 12 }}
            transition={{ type: 'spring', stiffness: 360, damping: 30 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl bg-white rounded-[28px] border border-[#E2E4DE] shadow-[0_24px_70px_rgba(22,23,22,0.22)] overflow-hidden"
          >
            {/* Top Bar */}
            <div className="px-6 pt-5 pb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="px-2.5 py-1 rounded-full bg-[#161716] text-white font-mono text-[10px] font-semibold">
                  WALKTHROUGH · {step.number} / 0{STEPS.length}
                </span>
                <span className="font-mono text-[11px] text-[#6F736B]">{step.tag}</span>
              </div>
              <button
                onClick={onClose}
                className="w-8 h-8 rounded-full bg-[#F2F3EF] hover:bg-[#E5E7E1] flex items-center justify-center text-[#161716] cursor-pointer transition"
                aria-label="Close walkthrough"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Interactive Visual Stage */}
            <div className="px-6 py-2">
              <motion.div
                key={step.number}
                initial={{ opacity: 0, x: 14 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ duration: 0.2 }}
                className={`rounded-[22px] ${step.tint} p-5 border border-black/5 min-h-[148px] flex items-center justify-center`}
              >
                {step.visual}
              </motion.div>
            </div>

            {/* Copy */}
            <div className="px-6 pt-4 pb-5">
              <div className="flex items-center gap-2.5 mb-2">
                <div className="w-8 h-8 rounded-xl bg-[#F5F5F2] border border-[#E2E4DE] flex items-center justify-center">
                  <Icon className="w-4 h-4 text-[#161716]" />
                </div>
                <h2 className="font-display text-xl font-bold text-[#161716] leading-snug">
                  {step.title}
                </h2>
              </div>
              <p className="text-sm text-[#575B54] leading-relaxed">{step.body}</p>

              {/* Step Indicator Dots */}
              <div className="flex items-center gap-1.5 mt-5">
                {STEPS.map((s, idx) => (
                  <button
                    key={s.number}
                    onClick={() => setStepIndex(idx)}
                    className={`h-2 rounded-full transition-all cursor-pointer ${
                      idx === stepIndex ? 'w-8 bg-[#161716]' : 'w-2 bg-[#D6D8D1] hover:bg-[#B4B8AF]'
                    }`}
                    aria-label={`Step ${idx + 1}`}
                  />
                ))}
              </div>
            </div>

            {/* Footer Controls */}
            <div className="px-6 py-4 bg-[#F7F7F4] border-t border-[#E8EAE4] flex flex-wrap items-center justify-between gap-2">
              <button
                onClick={onClose}
                className="text-xs font-medium text-[#6F736B] hover:text-[#161716] cursor-pointer px-2 py-1"
              >
                Skip tour
              </button>

              <div className="flex items-center gap-2">
                {stepIndex > 0 && (
                  <button
                    onClick={() => setStepIndex((i) => i - 1)}
                    className="px-3.5 py-2 rounded-full bg-white border border-[#DCDFD8] hover:border-[#161716] text-xs font-semibold text-[#161716] flex items-center gap-1 cursor-pointer transition"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Back
                  </button>
                )}

                <button
                  onClick={() => {
                    onJumpTo(step.targetTab);
                    onClose();
                  }}
                  className="px-3.5 py-2 rounded-full bg-[#D8F738] hover:bg-[#cceb28] text-[#161716] text-xs font-bold flex items-center gap-1.5 cursor-pointer transition"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {step.ctaLabel}
                </button>

                {stepIndex < STEPS.length - 1 ? (
                  <button
                    onClick={() => setStepIndex((i) => i + 1)}
                    className="px-4 py-2 rounded-full bg-[#161716] hover:bg-[#2A2C2A] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition"
                  >
                    Next
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                ) : (
                  <button
                    onClick={onClose}
                    className="px-4 py-2 rounded-full bg-[#161716] hover:bg-[#2A2C2A] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition"
                  >
                    <Check className="w-3.5 h-3.5" />
                    Get Started
                  </button>
                )}
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
