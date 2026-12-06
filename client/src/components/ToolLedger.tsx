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

const CARD_TINTS = ['bg-[#E7F4E8]', 'bg-[#E8F1FD]', 'bg-[#FBF4DF]', 'bg-[#EFEAF8]'];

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
      <div className="bento-card p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-[#868B82] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter tools or locations..."
            className="w-full bg-[#F5F5F2] border border-transparent focus:border-[#161716] focus:bg-white rounded-full pl-10 pr-4 py-2 text-xs text-[#161716] focus:outline-none"
          />
        </div>

        <form onSubmit={handleQuickAdd} className="flex flex-wrap items-center gap-2">
          <input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Tool name"
            className="bg-[#F5F5F2] border border-[#E2E4DE] focus:border-[#161716] focus:bg-white rounded-full px-3.5 py-2 text-xs w-36 focus:outline-none"
          />
          <input
            value={newLocation}
            onChange={(e) => setNewLocation(e.target.value)}
            placeholder="Location (optional)"
            className="bg-[#F5F5F2] border border-[#E2E4DE] focus:border-[#161716] focus:bg-white rounded-full px-3.5 py-2 text-xs w-52 focus:outline-none"
          />
          <button
            type="submit"
            disabled={!newName.trim()}
            className="px-4 py-2 rounded-full bg-[#161716] hover:bg-[#2B2D2B] disabled:opacity-35 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Tool
          </button>
        </form>
      </div>

      {filtered.length === 0 ? (
        <div className="bento-dashed p-12 text-center">
          <Wrench className="w-8 h-8 text-[#868B82] mx-auto mb-3" />
          <h3 className="text-base font-bold text-[#161716]">No tools in ledger yet</h3>
          <p className="text-xs text-[#6F736B] mt-1">
            Add tools above, capture training samples, or start Watch Bench to auto-discover tools.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filtered.map((tool, index) => {
            const toolHistory = events.filter((e) => e.toolId === tool.id);
            const isExpanded = expandedToolId === tool.id;
            const tint = CARD_TINTS[index % CARD_TINTS.length];

            return (
              <motion.div
                key={tool.id}
                layout
                className="bento-card overflow-hidden flex flex-col"
              >
                <div className={`relative aspect-[16/9] ${tint} border-b border-[#ECEEE8]`}>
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
                    <div className="absolute inset-0 flex items-center justify-center font-mono text-[11px] text-[#6F736B]">
                      NO SNAPSHOT YET
                    </div>
                  )}

                  <div className="absolute top-3 left-3 flex items-center gap-1.5">
                    <span className="px-2.5 py-1 rounded-full bg-[#161716] text-white font-mono text-[10px] font-semibold uppercase">
                      {tool.lastAction ?? 'REGISTERED'}
                    </span>
                  </div>

                  <button
                    onClick={async () => {
                      await api.deleteTool(tool.id);
                      await onRefreshAll();
                    }}
                    className="absolute top-3 right-3 w-7 h-7 rounded-full bg-white/90 hover:bg-rose-500 text-[#161716] hover:text-white flex items-center justify-center cursor-pointer transition"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-base font-extrabold text-[#161716] truncate">
                        {tool.name}
                      </h3>
                      <span className="font-mono text-[10px] px-2.5 py-0.5 rounded-full bg-[#F5F5F2] text-[#6F736B]">
                        {tool.sampleCount} imgs
                      </span>
                    </div>

                    <div className="mt-2 flex items-start gap-2 text-xs text-[#3D403A]">
                      <MapPin className="w-3.5 h-3.5 text-[#161716] shrink-0 mt-0.5" />
                      <span className="leading-snug font-medium">
                        {tool.lastSeenLocation ?? 'Not spotted on camera yet'}
                      </span>
                    </div>

                    <div className="mt-1.5 flex items-center gap-2 font-mono text-[10px] text-[#868B82]">
                      <Clock className="w-3 h-3" />
                      <span>{formatRelativeTime(tool.lastSeenAt)}</span>
                      {tool.lastConfidence !== null && (
                        <span>· {Math.round(tool.lastConfidence * 100)}%</span>
                      )}
                    </div>
                  </div>

                  {toolHistory.length > 0 && (
                    <div className="pt-2.5 border-t border-[#ECEEE8]">
                      <button
                        onClick={() => setExpandedToolId(isExpanded ? null : tool.id)}
                        className="text-xs font-semibold text-[#161716] hover:underline flex items-center gap-1.5 cursor-pointer"
                      >
                        <History className="w-3.5 h-3.5" />
                        {isExpanded ? 'Hide history' : `Movement history (${toolHistory.length})`}
                      </button>

                      {isExpanded && (
                        <div className="mt-2 space-y-1.5 max-h-36 overflow-y-auto">
                          {toolHistory.slice(0, 8).map((ev) => (
                            <div
                              key={ev.id}
                              className="text-[11px] bg-[#F7F7F4] border border-[#E6E8E2] rounded-xl px-3 py-1.5"
                            >
                              <span className="font-mono font-bold text-[#161716] uppercase mr-1.5">
                                {ev.action}
                              </span>
                              <span className="text-[#4A4E47]">{ev.locationDescription}</span>
                              <span className="block font-mono text-[10px] text-[#868B82] mt-0.5">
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
