import React, { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { Clock, History, MapPin, Plus, Search, Trash2, Wrench } from 'lucide-react';
import type { SightingEvent, ToolRecord } from '@shared/types';
import { api, formatRelativeTime } from '../lib/api';

interface ToolLedgerProps {
  tools: ToolRecord[];
  events: SightingEvent[];
  onRefreshAll: () => Promise<void>;
}

export const ToolLedger: React.FC<ToolLedgerProps> = ({ tools, events, onRefreshAll }) => {
  const [search, setSearch] = useState('');
  const [expandedToolId, setExpandedToolId] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [newLocation, setNewLocation] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return tools;
    return tools.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.aliases.some((a) => a.toLowerCase().includes(q)) ||
        (t.lastSeenLocation ?? '').toLowerCase().includes(q)
    );
  }, [search, tools]);

  const handleQuickAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    if (newLocation.trim()) {
      await api.recordEvent({
        toolName: newName.trim(),
        action: 'placed',
        locationDescription: newLocation.trim(),
        confidence: 1,
        source: 'manual',
      });
    } else {
      await api.createTool({ name: newName.trim() });
    }
    setNewName('');
    setNewLocation('');
    await onRefreshAll();
  };

  return (
    <div className="space-y-5">
      <div className="instrument-card rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-[#889082] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter tools or locations..."
            className="w-full bg-[#131612] border border-[#30362D] rounded-xl pl-9 pr-3 py-2 text-xs text-[#F3F1EA] focus:outline-none focus:border-amber-500"
          />
        </div>

        <form onSubmit={handleQuickAdd} className="flex flex-wrap items-center gap-2">
          <input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Tool name"
            className="bg-[#131612] border border-[#30362D] rounded-xl px-3 py-2 text-xs text-[#F3F1EA] focus:outline-none focus:border-amber-500 w-36"
          />
          <input
            value={newLocation}
            onChange={(e) => setNewLocation(e.target.value)}
            placeholder="Location (optional)"
            className="bg-[#131612] border border-[#30362D] rounded-xl px-3 py-2 text-xs text-[#F3F1EA] focus:outline-none focus:border-amber-500 w-52"
          />
          <button
            type="submit"
            disabled={!newName.trim()}
            className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-[#111311] text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Tool
          </button>
        </form>
      </div>

      {filtered.length === 0 ? (
        <div className="instrument-card rounded-2xl p-12 text-center">
          <Wrench className="w-8 h-8 text-[#576152] mx-auto mb-3" />
          <h3 className="font-display text-base font-semibold text-[#F3F1EA]">
            No tools tracked yet
          </h3>
          <p className="text-xs text-[#9CA396] mt-1">
            Add tools here, train them in Train Local Model, or let Watch Mode discover them on camera.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filtered.map((tool) => {
            const toolHistory = events.filter((e) => e.toolId === tool.id);
            const isExpanded = expandedToolId === tool.id;

            return (
              <motion.div
                key={tool.id}
                layout
                className="instrument-card rounded-2xl overflow-hidden flex flex-col"
              >
                {/* Visual Proof Snapshot */}
                <div className="relative aspect-[16/9] bg-[#0B0D0B] bench-grid border-b border-[#2C3229]">
                  {tool.lastSnapshotUrl ? (
                    <>
                      <img
                        src={tool.lastSnapshotUrl}
                        alt={tool.name}
                        className="w-full h-full object-cover"
                      />
                      {tool.lastBbox && (
                        <div
                          className="absolute border-2 border-amber-400 bg-amber-400/15 rounded-sm shadow-[0_0_12px_rgba(245,158,11,0.35)]"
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
                    <div className="absolute inset-0 flex items-center justify-center text-xs font-mono text-[#626B5D]">
                      NO SNAPSHOT YET
                    </div>
                  )}

                  <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5">
                    <span
                      className="w-2.5 h-2.5 rounded-full ring-2 ring-black/60"
                      style={{ backgroundColor: tool.color }}
                    />
                    <span className="px-2 py-0.5 rounded-md bg-black/75 border border-white/10 font-mono text-[10px] text-[#F3F1EA] uppercase">
                      {tool.lastAction ?? 'REGISTERED'}
                    </span>
                  </div>

                  <button
                    onClick={async () => {
                      await api.deleteTool(tool.id);
                      await onRefreshAll();
                    }}
                    className="absolute top-2.5 right-2.5 p-1.5 rounded-lg bg-black/70 hover:bg-rose-500/80 text-white/80 hover:text-white cursor-pointer transition"
                    title="Remove tool"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Details */}
                <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="font-display text-base font-bold text-[#F3F1EA] truncate">
                        {tool.name}
                      </h3>
                      <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-[#222620] text-[#9CA396]">
                        {tool.sampleCount} train imgs
                      </span>
                    </div>

                    <div className="mt-2 flex items-start gap-2 text-xs text-[#E5E3DB]">
                      <MapPin className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                      <span className="leading-snug">
                        {tool.lastSeenLocation ?? 'Not spotted on camera yet'}
                      </span>
                    </div>

                    <div className="mt-1.5 flex items-center gap-2 font-mono text-[11px] text-[#848C7E]">
                      <Clock className="w-3 h-3" />
                      <span>{formatRelativeTime(tool.lastSeenAt)}</span>
                      {tool.lastConfidence !== null && (
                        <span>· {Math.round(tool.lastConfidence * 100)}% conf</span>
                      )}
                    </div>
                  </div>

                  {toolHistory.length > 0 && (
                    <div className="pt-2 border-t border-[#2A3027]">
                      <button
                        onClick={() => setExpandedToolId(isExpanded ? null : tool.id)}
                        className="text-[11px] font-mono text-amber-300 hover:text-amber-200 flex items-center gap-1.5 cursor-pointer"
                      >
                        <History className="w-3.5 h-3.5" />
                        {isExpanded
                          ? 'Hide movement history'
                          : `View history (${toolHistory.length})`}
                      </button>

                      {isExpanded && (
                        <div className="mt-2 space-y-1.5 max-h-36 overflow-y-auto">
                          {toolHistory.slice(0, 8).map((ev) => (
                            <div
                              key={ev.id}
                              className="text-[11px] bg-[#141713] border border-[#282E25] rounded-lg px-2.5 py-1.5"
                            >
                              <span className="font-mono text-amber-400 uppercase mr-1.5">
                                {ev.action}
                              </span>
                              <span className="text-[#D4D7CE]">{ev.locationDescription}</span>
                              <span className="block font-mono text-[10px] text-[#7D8578] mt-0.5">
                                {formatRelativeTime(ev.createdAt)} · {ev.source}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </motion.div>
            );
          })}
        </div>
      )}
    </div>
  );
};
