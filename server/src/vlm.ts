import type {
  AnalyzeFrameDetection,
  NormalizedBox,
  ToolAction,
  ToolRecord,
  WorkspaceScan,
  WorkspaceScanLandmark,
  WorkspaceZone,
} from '../../shared/types';
import { stripDataUrlPrefix } from './storage';

const VALID_ACTIONS = new Set<ToolAction>(['placed', 'picked_up', 'in_use', 'spotted']);

export interface VlmVisionInput {
  imageDataUrl: string;
  workspaceContext: string;
  latestScan?: WorkspaceScan | null;
  zones: WorkspaceZone[];
  tools: ToolRecord[];
  changeBbox?: NormalizedBox | null;
  cameraLabel?: string;
  userNote?: string;
}

export interface VlmVisionOutput {
  summary: string;
  detections: AnalyzeFrameDetection[];
}

export interface WorkspaceScanInputFrame {
  angleLabel: string;
  imageDataUrl: string;
  note?: string;
}

export interface WorkspaceScanAnalysisOutput {
  spatialSummary: string;
  landmarks: WorkspaceScanLandmark[];
  initialTools: AnalyzeFrameDetection[];
}

function summarizeZoneBounds(zone: WorkspaceZone): string {
  if (!zone.polygon.length) return 'unmapped';
  const xs = zone.polygon.map((p) => p.x);
  const ys = zone.polygon.map((p) => p.y);
  const minX = Math.min(...xs).toFixed(2);
  const maxX = Math.max(...xs).toFixed(2);
  const minY = Math.min(...ys).toFixed(2);
  const maxY = Math.max(...ys).toFixed(2);
  return `x:${minX}-${maxX}, y:${minY}-${maxY}`;
}

function parseBox(raw: unknown): NormalizedBox | null {
  if (!raw || typeof raw !== 'object') return null;
  const b = raw as Record<string, unknown>;
  const x = Number(b.x);
  const y = Number(b.y);
  const w = Number(b.w);
  const h = Number(b.h);
  if (![x, y, w, h].every((n) => Number.isFinite(n)) || w <= 0 || h <= 0) return null;
  const scale = Math.max(x, y, w, h) > 1.5 ? (Math.max(x, y, w, h) > 100 ? 1000 : 100) : 1;
  return {
    x: Math.max(0, Math.min(1, x / scale)),
    y: Math.max(0, Math.min(1, y / scale)),
    w: Math.max(0.02, Math.min(1, w / scale)),
    h: Math.max(0.02, Math.min(1, h / scale)),
  };
}

function extractJsonObject(rawText: string): Record<string, unknown> | null {
  const cleaned = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    const obj = JSON.parse(cleaned);
    return obj && typeof obj === 'object' ? (obj as Record<string, unknown>) : null;
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try {
        const obj = JSON.parse(cleaned.slice(start, end + 1));
        return obj && typeof obj === 'object' ? (obj as Record<string, unknown>) : null;
      } catch {
        return null;
      }
    }
    return null;
  }
}

export function buildVisionSystemPrompt(input: VlmVisionInput): string {
  const scanBlock = input.latestScan
    ? `PRE-WORK WORKSPACE SCAN ("${input.latestScan.title}"):
Summary: ${input.latestScan.spatialSummary}
Mapped Landmarks:
${
  input.latestScan.landmarks.length > 0
    ? input.latestScan.landmarks
        .map((l) => `- ${l.name} (${l.relativePosition}): ${l.description}`)
        .join('\n')
    : '- (see summary above)'
}`
    : `WORKSPACE CONTEXT:\n${input.workspaceContext || 'Standard workshop / desk environment.'}`;

  const zoneLines =
    input.zones.length > 0
      ? input.zones
          .map(
            (z) =>
              `- "${z.name}" (${summarizeZoneBounds(z)})${z.landmarkNote ? ` — ${z.landmarkNote}` : ''}`
          )
          .join('\n')
      : '- No manual polygon zones yet. Use the workspace landmarks and furniture visible in frame.';

  const toolLines =
    input.tools.length > 0
      ? input.tools
          .slice(0, 40)
          .map((t) => {
            const aliases = t.aliases.length ? ` (aliases: ${t.aliases.join(', ')})` : '';
            const last = t.lastSeenLocation ? ` | last seen: ${t.lastSeenLocation}` : '';
            return `- ${t.name}${aliases}${last}`;
          })
          .join('\n')
      : '- No tools registered yet. Identify any visible hand tools, electronics tools, instruments, or workshop items.';

  const motionHint = input.changeBbox
    ? `\nMOTION HINT: Recent movement just settled around normalized box x=${input.changeBbox.x.toFixed(
        2
      )}, y=${input.changeBbox.y.toFixed(2)}, w=${input.changeBbox.w.toFixed(
        2
      )}, h=${input.changeBbox.h.toFixed(2)}. Pay special attention to whether a tool was placed or picked up there.`
    : '';

  const cameraHint = input.cameraLabel
    ? `\nACTIVE CAMERA ANGLE: "${input.cameraLabel}". Reference this camera perspective naturally in your location description when helpful.`
    : '';

  return `You are Tool Buddy, a spatial workshop observer that watches a user work so they never lose track of where they put their tools.

${scanBlock}

CALIBRATED WORKSPACE ZONES (normalized 0..1 image coordinates, origin top-left):
${zoneLines}

KNOWN USER TOOLS:
${toolLines}
${cameraHint}
${motionHint}

INSTRUCTIONS:
1. Examine the camera frame carefully for tools being held, used, placed down, or resting visibly.
2. For each detected tool, give a vivid, concrete spatial description referencing the scanned landmarks and zones (e.g. "beside the brown table beside the door", "left edge of the cutting mat next to the lamp").
3. Pick the best action:
   - "placed": tool is resting on a surface or was just put down
   - "picked_up": user's hand is grabbing or lifting it
   - "in_use": user is actively operating the tool
   - "spotted": visible in frame without clear motion context
4. Return ONLY strict valid JSON matching this schema (no commentary outside JSON):
{
  "summary": "One concise sentence describing what is happening on the workbench.",
  "detections": [
    {
      "toolName": "Tweezers",
      "action": "placed",
      "locationDescription": "on the right edge of the brown table beside the door",
      "zoneName": "Brown table beside the door",
      "confidence": 0.88,
      "bbox": { "x": 0.42, "y": 0.55, "w": 0.12, "h": 0.08 }
    }
  ]
}
If no tools are clearly visible, return {"summary":"No tools clearly visible in frame.","detections":[]}.`;
}

function parseDetectionsArray(rawDetections: unknown): AnalyzeFrameDetection[] {
  if (!Array.isArray(rawDetections)) return [];
  const detections: AnalyzeFrameDetection[] = [];

  for (const item of rawDetections) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const toolName = String(rec.toolName ?? rec.tool ?? rec.name ?? '').trim();
    if (!toolName) continue;

    const rawAction = String(rec.action ?? 'spotted').toLowerCase().trim() as ToolAction;
    const action: ToolAction = VALID_ACTIONS.has(rawAction) ? rawAction : 'spotted';
    const locationDescription = String(
      rec.locationDescription ?? rec.location ?? rec.zoneName ?? 'In camera view'
    ).trim();
    const zoneName = rec.zoneName ? String(rec.zoneName).trim() : null;
    const confidence = Math.max(0.05, Math.min(1, Number(rec.confidence ?? 0.78) || 0.78));

    detections.push({
      toolName,
      action,
      locationDescription,
      zoneName,
      confidence,
      bbox: parseBox(rec.bbox),
    });
  }
  return detections;
}

export function parseVlmJsonResponse(rawText: string): VlmVisionOutput {
  const parsed = extractJsonObject(rawText);
  if (!parsed) {
    return {
      summary: rawText.slice(0, 220).trim() || 'Frame analyzed.',
      detections: [],
    };
  }
  const summary = typeof parsed.summary === 'string' ? parsed.summary.trim() : 'Frame analyzed.';
  return {
    summary,
    detections: parseDetectionsArray(parsed.detections),
  };
}

export function parseWorkspaceScanResponse(rawText: string): WorkspaceScanAnalysisOutput {
  const parsed = extractJsonObject(rawText);
  if (!parsed) {
    return {
      spatialSummary: rawText.slice(0, 600).trim() || 'Workspace scan saved.',
      landmarks: [],
      initialTools: [],
    };
  }

  const spatialSummary =
    typeof parsed.spatialSummary === 'string' && parsed.spatialSummary.trim()
      ? parsed.spatialSummary.trim()
      : 'Workspace scan mapped.';

  const rawLandmarks = Array.isArray(parsed.landmarks) ? parsed.landmarks : [];
  const landmarks: WorkspaceScanLandmark[] = [];
  for (const item of rawLandmarks) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const name = String(rec.name ?? '').trim();
    if (!name) continue;
    landmarks.push({
      name,
      description: String(rec.description ?? '').trim(),
      relativePosition: String(rec.relativePosition ?? rec.position ?? 'in workspace').trim(),
      suggestedBox: parseBox(rec.suggestedBox ?? rec.bbox),
    });
  }

  const initialTools = parseDetectionsArray(parsed.initialTools ?? parsed.detections);
  return { spatialSummary, landmarks, initialTools };
}

export async function analyzeWithHuggingFace(
  hfToken: string,
  hfModel: string,
  input: VlmVisionInput
): Promise<VlmVisionOutput> {
  if (!hfToken) {
    throw new Error('Hugging Face token is not configured. Add it in Settings.');
  }

  const prompt = buildVisionSystemPrompt(input);
  const userText = input.userNote
    ? `Analyze this workshop frame. User note: ${input.userNote}`
    : 'Analyze this workshop camera frame and return JSON with all detected tools and where they are located.';

  const res = await fetch('https://router.huggingface.co/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${hfToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: hfModel,
      temperature: 0.2,
      max_tokens: 900,
      messages: [
        { role: 'system', content: prompt },
        {
          role: 'user',
          content: [
            { type: 'text', text: userText },
            { type: 'image_url', image_url: { url: input.imageDataUrl } },
          ],
        },
      ],
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Hugging Face API error (${res.status}): ${errText.slice(0, 300)}`);
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  return parseVlmJsonResponse(data.choices?.[0]?.message?.content ?? '');
}

export async function analyzeWithOllama(
  ollamaUrl: string,
  ollamaModel: string,
  input: VlmVisionInput
): Promise<VlmVisionOutput> {
  const baseUrl = ollamaUrl.replace(/\/+$/, '');
  const prompt = buildVisionSystemPrompt(input);
  const { base64 } = stripDataUrlPrefix(input.imageDataUrl);
  const userText = input.userNote
    ? `Analyze this workshop frame. User note: ${input.userNote}`
    : 'Analyze this workshop frame and return JSON with all visible tools and their exact locations.';

  const res = await fetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: ollamaModel,
      stream: false,
      format: 'json',
      options: { temperature: 0.2 },
      messages: [
        { role: 'system', content: prompt },
        {
          role: 'user',
          content: userText,
          images: [base64],
        },
      ],
    }),
  });

  if (res.ok) {
    const data = (await res.json()) as { message?: { content?: string } };
    return parseVlmJsonResponse(data.message?.content ?? '');
  }

  const oaiRes = await fetch(`${baseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: ollamaModel,
      temperature: 0.2,
      max_tokens: 900,
      messages: [
        { role: 'system', content: prompt },
        {
          role: 'user',
          content: [
            { type: 'text', text: userText },
            { type: 'image_url', image_url: { url: input.imageDataUrl } },
          ],
        },
      ],
    }),
  });

  if (!oaiRes.ok) {
    const errText = await oaiRes.text().catch(() => '');
    throw new Error(`Local VLM error (${oaiRes.status}): ${errText.slice(0, 300)}`);
  }

  const oaiData = (await oaiRes.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  return parseVlmJsonResponse(oaiData.choices?.[0]?.message?.content ?? '');
}

const WORKSPACE_SCAN_SYSTEM_PROMPT = `You are Tool Buddy's Pre-Work Workspace Spatial Mapper.
The user is scanning their room / workbench BEFORE starting work so you build an accurate mental map of furniture, surfaces, doors, shelves, bins, and landmarks.

Analyze ALL captured angle photos together and return ONLY strict valid JSON:
{
  "spatialSummary": "A clear 2-4 sentence spatial layout description referencing exact colors, furniture, doors, shelves, mats, and left/right/center relationships so later tool sightings can say things like 'beside the brown table beside the door'.",
  "landmarks": [
    {
      "name": "Brown table beside the door",
      "description": "Small wooden side table on the right near the room doorway",
      "relativePosition": "right side near door",
      "suggestedBox": { "x": 0.62, "y": 0.45, "w": 0.34, "h": 0.42 }
    }
  ],
  "initialTools": [
    {
      "toolName": "Soldering Iron",
      "action": "spotted",
      "locationDescription": "in the stand at the back-left of the main workbench",
      "zoneName": "Main workbench",
      "confidence": 0.85,
      "bbox": { "x": 0.15, "y": 0.22, "w": 0.14, "h": 0.12 }
    }
  ]
}
Include 3 to 8 concrete, memorable landmarks. Only include suggestedBox when visible in the first/primary frame.`;

export async function analyzeWorkspaceScanWithHuggingFace(
  hfToken: string,
  hfModel: string,
  frames: WorkspaceScanInputFrame[]
): Promise<WorkspaceScanAnalysisOutput> {
  if (!hfToken) {
    throw new Error('Hugging Face token is not configured.');
  }

  const contentParts: Array<
    { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }
  > = [
    {
      type: 'text',
      text: `These ${frames.length} photos are a pre-work workspace scan:\n${frames
        .map((f, i) => `${i + 1}. ${f.angleLabel}${f.note ? ` — ${f.note}` : ''}`)
        .join('\n')}\nBuild the spatial context JSON.`,
    },
  ];

  for (const frame of frames) {
    contentParts.push({ type: 'image_url', image_url: { url: frame.imageDataUrl } });
  }

  const res = await fetch('https://router.huggingface.co/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${hfToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: hfModel,
      temperature: 0.2,
      max_tokens: 1200,
      messages: [
        { role: 'system', content: WORKSPACE_SCAN_SYSTEM_PROMPT },
        { role: 'user', content: contentParts },
      ],
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Hugging Face scan error (${res.status}): ${errText.slice(0, 300)}`);
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  return parseWorkspaceScanResponse(data.choices?.[0]?.message?.content ?? '');
}

export async function analyzeWorkspaceScanWithOllama(
  ollamaUrl: string,
  ollamaModel: string,
  frames: WorkspaceScanInputFrame[]
): Promise<WorkspaceScanAnalysisOutput> {
  const baseUrl = ollamaUrl.replace(/\/+$/, '');
  const images = frames.map((f) => stripDataUrlPrefix(f.imageDataUrl).base64);
  const labelText = `Pre-work workspace scan (${frames.length} angles):\n${frames
    .map((f, i) => `${i + 1}. ${f.angleLabel}${f.note ? ` — ${f.note}` : ''}`)
    .join('\n')}\nReturn the spatial context JSON.`;

  const res = await fetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: ollamaModel,
      stream: false,
      format: 'json',
      options: { temperature: 0.2 },
      messages: [
        { role: 'system', content: WORKSPACE_SCAN_SYSTEM_PROMPT },
        { role: 'user', content: labelText, images },
      ],
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Local VLM scan error (${res.status}): ${errText.slice(0, 300)}`);
  }

  const data = (await res.json()) as { message?: { content?: string } };
  return parseWorkspaceScanResponse(data.message?.content ?? '');
}

export interface VlmDiffOutput {
  summary: string;
  cleanupChecklist: string[];
}

const WORKSPACE_DIFF_SYSTEM_PROMPT = `You are Tool Buddy's Git-Style Workspace Diff Inspector.
You are given TWO photos of the SAME workshop taken at different times:
- IMAGE 1 = BEFORE (earlier baseline checkpoint)
- IMAGE 2 = AFTER (later checkpoint)

Compare them like "git diff" for a physical desk:
1. Identify tools or items that were ADDED / placed out onto surfaces.
2. Identify tools that MOVED from one spot to another.
3. Identify tools that were REMOVED / put away.
4. Provide a short practical cleanup checklist so the user can restore order quickly.

Return ONLY strict JSON:
{
  "summary": "2-3 sentence summary of how the workspace changed between BEFORE and AFTER.",
  "cleanupChecklist": [
    "Return tweezers from the brown table beside the door to the center mat",
    "Put soldering iron back in its stand"
  ]
}`;

export async function compareCheckpointsWithHuggingFace(
  hfToken: string,
  hfModel: string,
  fromDataUrl: string,
  toDataUrl: string,
  fromLabel: string,
  toLabel: string
): Promise<VlmDiffOutput> {
  if (!hfToken) throw new Error('Hugging Face token is not configured.');
  const res = await fetch('https://router.huggingface.co/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${hfToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: hfModel,
      temperature: 0.2,
      max_tokens: 700,
      messages: [
        { role: 'system', content: WORKSPACE_DIFF_SYSTEM_PROMPT },
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: `Compare BEFORE ("${fromLabel}") vs AFTER ("${toLabel}") and return JSON diff summary + cleanup checklist.`,
            },
            { type: 'image_url', image_url: { url: fromDataUrl } },
            { type: 'image_url', image_url: { url: toDataUrl } },
          ],
        },
      ],
    }),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`HF diff error (${res.status}): ${errText.slice(0, 260)}`);
  }
  const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
  const parsed = extractJsonObject(data.choices?.[0]?.message?.content ?? '');
  return {
    summary:
      typeof parsed?.summary === 'string' && parsed.summary.trim()
        ? parsed.summary.trim()
        : 'Visual workspace diff computed.',
    cleanupChecklist: Array.isArray(parsed?.cleanupChecklist)
      ? parsed!.cleanupChecklist.map((s) => String(s)).filter(Boolean)
      : [],
  };
}

export async function compareCheckpointsWithOllama(
  ollamaUrl: string,
  ollamaModel: string,
  fromDataUrl: string,
  toDataUrl: string,
  fromLabel: string,
  toLabel: string
): Promise<VlmDiffOutput> {
  const baseUrl = ollamaUrl.replace(/\/+$/, '');
  const res = await fetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: ollamaModel,
      stream: false,
      format: 'json',
      options: { temperature: 0.2 },
      messages: [
        { role: 'system', content: WORKSPACE_DIFF_SYSTEM_PROMPT },
        {
          role: 'user',
          content: `Compare BEFORE ("${fromLabel}") vs AFTER ("${toLabel}") and return JSON diff summary + cleanup checklist.`,
          images: [stripDataUrlPrefix(fromDataUrl).base64, stripDataUrlPrefix(toDataUrl).base64],
        },
      ],
    }),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Ollama diff error (${res.status}): ${errText.slice(0, 260)}`);
  }
  const data = (await res.json()) as { message?: { content?: string } };
  const parsed = extractJsonObject(data.message?.content ?? '');
  return {
    summary:
      typeof parsed?.summary === 'string' && parsed.summary.trim()
        ? parsed.summary.trim()
        : 'Visual workspace diff computed.',
    cleanupChecklist: Array.isArray(parsed?.cleanupChecklist)
      ? parsed!.cleanupChecklist.map((s) => String(s)).filter(Boolean)
      : [],
  };
}

export async function testHuggingFaceConnection(hfToken: string): Promise<{
  ok: boolean;
  user?: string;
  error?: string;
}> {
  if (!hfToken.trim()) {
    return { ok: false, error: 'Enter a Hugging Face token first.' };
  }
  try {
    const res = await fetch('https://huggingface.co/api/whoami-v2', {
      headers: { Authorization: `Bearer ${hfToken.trim()}` },
    });
    if (!res.ok) {
      return { ok: false, error: `Token rejected (HTTP ${res.status}). Check your HF access token.` };
    }
    const info = (await res.json()) as { name?: string; fullname?: string };
    return { ok: true, user: info.fullname || info.name || 'Authenticated' };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Network error' };
  }
}

export async function testOllamaConnection(ollamaUrl: string): Promise<{
  ok: boolean;
  models: string[];
  error?: string;
}> {
  const baseUrl = ollamaUrl.replace(/\/+$/, '');
  try {
    const res = await fetch(`${baseUrl}/api/tags`);
    if (res.ok) {
      const data = (await res.json()) as { models?: Array<{ name: string }> };
      return {
        ok: true,
        models: (data.models ?? []).map((m) => m.name),
      };
    }
    const oai = await fetch(`${baseUrl}/v1/models`);
    if (oai.ok) {
      const data = (await oai.json()) as { data?: Array<{ id: string }> };
      return {
        ok: true,
        models: (data.data ?? []).map((m) => m.id),
      };
    }
    return { ok: false, models: [], error: `Server responded with HTTP ${res.status}` };
  } catch (err) {
    return {
      ok: false,
      models: [],
      error: `Could not reach ${baseUrl}. Is Ollama or llama.cpp running? (${
        err instanceof Error ? err.message : 'offline'
      })`,
    };
  }
}
