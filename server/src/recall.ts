import type { RecallAnswer, SightingEvent, ToolRecord, WorkspaceZone } from '../../shared/types';
import type { ToolBuddyDB } from './db';
import { stripDataUrlPrefix } from './storage';
import { callHfChatWithFallback } from './vlm';

function formatRelativeTime(iso: string | null): string {
  if (!iso) return 'an unknown time ago';
  const diffMs = Date.now() - new Date(iso).getTime();
  const sec = Math.max(0, Math.floor(diffMs / 1000));
  if (sec < 45) return 'just now';
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min} minute${min === 1 ? '' : 's'} ago`;
  const hrs = Math.floor(min / 60);
  if (hrs < 24) return `${hrs} hour${hrs === 1 ? '' : 's'} ago`;
  const days = Math.floor(hrs / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}

function actionVerb(action: string | null): string {
  switch (action) {
    case 'placed':
      return 'placed';
    case 'picked_up':
      return 'picked up';
    case 'in_use':
      return 'were using';
    default:
      return 'last had';
  }
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1);
}

function scoreToolMatch(queryLower: string, queryTokens: string[], tool: ToolRecord): number {
  const candidates = [tool.name, ...tool.aliases, tool.category].map((s) => s.toLowerCase());
  let best = 0;
  for (const cand of candidates) {
    if (!cand) continue;
    if (queryLower.includes(cand)) {
      best = Math.max(best, 10 + cand.length * 0.1);
    }
    if (cand.endsWith('s') && queryLower.includes(cand.slice(0, -1))) {
      best = Math.max(best, 8);
    }
    const candTokens = tokenize(cand);
    const overlap = candTokens.filter((ct) =>
      queryTokens.some((qt) => qt === ct || (qt.length > 3 && (ct.startsWith(qt) || qt.startsWith(ct))))
    );
    if (overlap.length > 0) {
      best = Math.max(best, (overlap.length / candTokens.length) * 7);
    }
  }
  return best;
}

function scoreZoneMatch(queryLower: string, queryTokens: string[], zone: WorkspaceZone): number {
  const hay = `${zone.name} ${zone.landmarkNote}`.toLowerCase();
  if (queryLower.includes(zone.name.toLowerCase())) return 10;
  const zoneTokens = tokenize(hay);
  const overlap = zoneTokens.filter((zt) => queryTokens.includes(zt));
  return overlap.length >= 2 ? 6 : overlap.length === 1 && zoneTokens.length <= 2 ? 4 : 0;
}

export async function answerLocally(db: ToolBuddyDB, question: string): Promise<RecallAnswer> {
  const [tools, zones, recentEvents] = await Promise.all([
    db.listTools(),
    db.listZones(),
    db.listEvents(40),
  ]);
  const queryLower = question.toLowerCase().trim();
  const queryTokens = tokenize(queryLower);

  const rankedTools = tools
    .map((t) => ({ tool: t, score: scoreToolMatch(queryLower, queryTokens, t) }))
    .filter((r) => r.score >= 3.5)
    .sort((a, b) => b.score - a.score);

  const rankedZones = zones
    .map((z) => ({ zone: z, score: scoreZoneMatch(queryLower, queryTokens, z) }))
    .filter((r) => r.score >= 4)
    .sort((a, b) => b.score - a.score);

  if (rankedTools.length > 0) {
    const matchedTools = rankedTools.slice(0, 3).map((r) => r.tool);
    const matchedEvents: SightingEvent[] = [];
    const lines: string[] = [];

    for (const tool of matchedTools) {
      const toolEvents = recentEvents.filter((e) => e.toolId === tool.id);
      if (toolEvents[0]) matchedEvents.push(toolEvents[0]);

      if (tool.lastSeenLocation) {
        const when = formatRelativeTime(tool.lastSeenAt);
        const verb = actionVerb(tool.lastAction);
        const loc = tool.lastSeenLocation;
        const prep = /^(on|in|at|by|beside|near|next|under|behind)\b/i.test(loc) ? '' : 'at ';
        lines.push(`You ${verb} the **${tool.name}** ${prep}${loc} (${when}).`);
      } else {
        lines.push(`**${tool.name}** is in your catalog, but I haven't spotted it on camera yet.`);
      }
    }

    return {
      answer: lines.join('\n'),
      provider: 'local-memory',
      matchedTools,
      matchedEvents,
      createdAt: new Date().toISOString(),
    };
  }

  if (rankedZones.length > 0) {
    const zone = rankedZones[0].zone;
    const toolsInZone = tools.filter(
      (t) =>
        t.lastSeenZoneId === zone.id ||
        (t.lastSeenLocation && t.lastSeenLocation.toLowerCase().includes(zone.name.toLowerCase()))
    );
    const zoneEvents = recentEvents.filter((e) => e.zoneId === zone.id).slice(0, 4);

    if (toolsInZone.length === 0) {
      return {
        answer: `I haven't logged any tools at **${zone.name}** yet.`,
        provider: 'local-memory',
        matchedTools: [],
        matchedEvents: zoneEvents,
        createdAt: new Date().toISOString(),
      };
    }

    const list = toolsInZone
      .map((t) => `• **${t.name}** — ${t.lastSeenLocation} (${formatRelativeTime(t.lastSeenAt)})`)
      .join('\n');

    return {
      answer: `Tools last seen at **${zone.name}**:\n${list}`,
      provider: 'local-memory',
      matchedTools: toolsInZone,
      matchedEvents: zoneEvents,
      createdAt: new Date().toISOString(),
    };
  }

  const trackedTools = tools.filter((t) => t.lastSeenLocation);
  if (trackedTools.length === 0) {
    return {
      answer:
        "I haven't spotted any tools yet. Scan your workspace and start Watch Mode so I can remember where you place things.",
      provider: 'local-memory',
      matchedTools: [],
      matchedEvents: [],
      createdAt: new Date().toISOString(),
    };
  }

  const summaryLines = trackedTools
    .slice(0, 6)
    .map((t) => `• **${t.name}**: ${t.lastSeenLocation} (${formatRelativeTime(t.lastSeenAt)})`)
    .join('\n');

  return {
    answer: `Here are the latest tool locations I remember:\n${summaryLines}`,
    provider: 'local-memory',
    matchedTools: trackedTools.slice(0, 6),
    matchedEvents: recentEvents.slice(0, 4),
    createdAt: new Date().toISOString(),
  };
}

async function buildRecallContext(db: ToolBuddyDB): Promise<string> {
  const [settings, latestScan, tools, zones, events] = await Promise.all([
    db.getPublicSettings(),
    db.getLatestWorkspaceScan(),
    db.listTools(),
    db.listZones(),
    db.listEvents(30),
  ]);

  const scanBlock = latestScan
    ? `PRE-WORK WORKSPACE SCAN ("${latestScan.title}"):\n${latestScan.spatialSummary}\nLandmarks:\n${
        latestScan.landmarks
          .map((l) => `- ${l.name} (${l.relativePosition}): ${l.description}`)
          .join('\n') || '(none)'
      }`
    : `WORKSPACE NOTES:\n${settings.workspaceContext}`;

  const toolBlock = tools.length
    ? tools
        .map(
          (t) =>
            `- ${t.name} (aliases: ${t.aliases.join(', ') || 'none'}) | last action: ${
              t.lastAction ?? 'unseen'
            } | location: ${t.lastSeenLocation ?? 'unknown'} | seen: ${formatRelativeTime(t.lastSeenAt)}`
        )
        .join('\n')
    : '(none)';

  const zoneBlock = zones.length
    ? zones.map((z) => `- ${z.name}${z.landmarkNote ? `: ${z.landmarkNote}` : ''}`).join('\n')
    : '(none)';

  const eventBlock = events.length
    ? events
        .map(
          (e) =>
            `[${formatRelativeTime(e.createdAt)}] ${e.toolName} (${e.action}) -> ${e.locationDescription}${
              e.zoneName ? ` [Zone: ${e.zoneName}]` : ''
            }`
        )
        .join('\n')
    : '(none)';

  return `${scanBlock}

CALIBRATED ZONES:
${zoneBlock}

CURRENT TOOL LEDGER:
${toolBlock}

RECENT TIMELINE (newest first):
${eventBlock}`;
}

export async function askToolBuddy(
  db: ToolBuddyDB,
  question: string,
  liveImageDataUrl?: string | null
): Promise<RecallAnswer> {
  const [localBaseline, settings, hfToken, context] = await Promise.all([
    answerLocally(db, question),
    db.getPublicSettings(),
    db.getSecretHfToken(),
    buildRecallContext(db),
  ]);

  const hasLiveImage = Boolean(liveImageDataUrl && liveImageDataUrl.length > 40);

  const systemPrompt = `You are Tool Buddy, a helpful workshop vision & memory assistant.
${
  hasLiveImage
    ? 'You are looking at a LIVE camera frame from the user\'s workspace right now, AND you have their factual memory ledger below. If the user asks what you see, describe the visible objects, tools, and workspace clearly. If they ask where a tool is, check BOTH the live image and the memory ledger.'
    : 'Answer the user\'s question about where their tools are placed, using ONLY the factual memory ledger below.'
}
Be direct, concrete, and concise (1-4 sentences). Example: "I see tweezers on the right edge of your desk next to a notebook" or "You placed the tweezers beside the brown table beside the door 8 minutes ago."
Never invent tool locations that aren't in the live image or ledger.

${context}`;

  let fallbackReason: string | undefined;

  // Use Hugging Face VLM if in huggingface/hybrid mode
  if (settings.providerMode === 'huggingface' || settings.providerMode === 'hybrid') {
    if (!hfToken) {
      fallbackReason = 'No Hugging Face token saved yet. Add your hf_... token in Settings.';
    } else {
      try {
        const userContent = hasLiveImage
          ? [
              { type: 'text', text: question },
              { type: 'image_url', image_url: { url: liveImageDataUrl! } },
            ]
          : question;

        const { content, modelUsed } = await callHfChatWithFallback(hfToken, settings.hfModel, {
          temperature: 0.2,
          max_tokens: 320,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userContent },
          ],
        });
        const answer = content.trim();
        if (answer) {
          return {
            ...localBaseline,
            answer,
            provider: 'huggingface',
            modelUsed,
            usedLiveCamera: hasLiveImage,
            createdAt: new Date().toISOString(),
          };
        }
        fallbackReason = `Hugging Face model "${modelUsed}" returned an empty response.`;
      } catch (err) {
        fallbackReason = `Could not reach Hugging Face: ${
          err instanceof Error ? err.message : 'network error'
        }`;
      }
    }
  } else if (settings.providerMode === 'ollama') {
    try {
      const baseUrl = settings.ollamaUrl.replace(/\/+$/, '');
      const userMsg: { role: string; content: string; images?: string[] } = {
        role: 'user',
        content: question,
      };
      if (hasLiveImage) {
        userMsg.images = [stripDataUrlPrefix(liveImageDataUrl!).base64];
      }

      const res = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: settings.ollamaModel,
          stream: false,
          options: { temperature: 0.2 },
          messages: [{ role: 'system', content: systemPrompt }, userMsg],
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as { message?: { content?: string } };
        const answer = data.message?.content?.trim();
        if (answer) {
          return {
            ...localBaseline,
            answer,
            provider: 'ollama',
            modelUsed: settings.ollamaModel,
            usedLiveCamera: hasLiveImage,
            createdAt: new Date().toISOString(),
          };
        }
        fallbackReason = `Ollama model "${settings.ollamaModel}" returned an empty response.`;
      } else {
        const errText = await res.text().catch(() => '');
        fallbackReason = `Ollama error (${res.status}): ${errText.slice(0, 160)}`;
      }
    } catch (err) {
      fallbackReason = `Could not reach Ollama at ${settings.ollamaUrl}: ${
        err instanceof Error ? err.message : 'offline'
      }`;
    }
  } else {
    fallbackReason =
      'Mode is currently set to Local Trained Model (offline). Switch to Hybrid or Hugging Face in Settings to chat with your HF Vision LLM.';
  }

  return {
    ...localBaseline,
    usedLiveCamera: false,
    fallbackReason,
  };
}
