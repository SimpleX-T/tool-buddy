import type {
  AnalyzeFrameResult,
  EventSource,
  HealthStatus,
  LocalModelMetadata,
  NormalizedBox,
  NormalizedPoint,
  PublicSettings,
  RecallAnswer,
  SettingsUpdatePayload,
  SightingEvent,
  ToolAction,
  ToolRecord,
  TrainingSample,
  WorkspaceCheckpoint,
  WorkspaceDiffResult,
  WorkspaceScan,
  WorkspaceZone,
} from '@shared/types';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  if (!res.ok) {
    const msg =
      typeof data === 'object' && data && 'error' in data
        ? String((data as { error: unknown }).error)
        : `Request failed (${res.status})`;
    throw new Error(msg);
  }
  return data as T;
}

export const api = {
  getHealth: () => request<HealthStatus>('/api/health'),

  getSettings: () => request<PublicSettings>('/api/settings'),
  updateSettings: (payload: SettingsUpdatePayload) =>
    request<PublicSettings>('/api/settings', { method: 'PUT', body: JSON.stringify(payload) }),

  listHfVisionModels: () =>
    request<{ models: Array<{ id: string; providerCount: number }> }>(
      '/api/providers/hf-vision-models'
    ),

  testHf: (hfToken?: string, hfModel?: string) =>
    request<{
      ok: boolean;
      user?: string;
      modelVerified?: boolean;
      warning?: string;
      error?: string;
    }>('/api/providers/test-hf', {
      method: 'POST',
      body: JSON.stringify({ hfToken, hfModel }),
    }),

  testOllama: (ollamaUrl?: string) =>
    request<{ ok: boolean; models: string[]; error?: string }>('/api/providers/test-ollama', {
      method: 'POST',
      body: JSON.stringify({ ollamaUrl }),
    }),

  // Workspace Scans
  listScans: () => request<WorkspaceScan[]>('/api/workspace/scans'),
  createScan: (payload: {
    title?: string;
    autoCreateZones?: boolean;
    recordInitialTools?: boolean;
    manualSummary?: string;
    frames: Array<{ angleLabel: string; imageDataUrl: string; note?: string }>;
  }) =>
    request<{
      scan: WorkspaceScan;
      createdZones: WorkspaceZone[];
      initialToolsCount: number;
      warning?: string;
    }>('/api/workspace/scan', { method: 'POST', body: JSON.stringify(payload) }),
  deleteScan: (id: string) => request<{ ok: boolean }>(`/api/workspace/scans/${id}`, { method: 'DELETE' }),

  // Zones
  listZones: () => request<WorkspaceZone[]>('/api/zones'),
  createZone: (payload: {
    name: string;
    landmarkNote?: string;
    color?: string;
    polygon: NormalizedPoint[];
  }) => request<WorkspaceZone>('/api/zones', { method: 'POST', body: JSON.stringify(payload) }),
  updateZone: (
    id: string,
    payload: { name?: string; landmarkNote?: string; color?: string; polygon?: NormalizedPoint[] }
  ) => request<WorkspaceZone>(`/api/zones/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteZone: (id: string) => request<{ ok: boolean }>(`/api/zones/${id}`, { method: 'DELETE' }),

  // Tools
  listTools: () => request<ToolRecord[]>('/api/tools'),
  createTool: (payload: { name: string; aliases?: string[]; category?: string; color?: string }) =>
    request<ToolRecord>('/api/tools', { method: 'POST', body: JSON.stringify(payload) }),
  updateTool: (
    id: string,
    payload: { name?: string; aliases?: string[]; category?: string; color?: string }
  ) => request<ToolRecord>(`/api/tools/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteTool: (id: string) => request<{ ok: boolean }>(`/api/tools/${id}`, { method: 'DELETE' }),

  // Events
  listEvents: (limit = 80, toolId?: string) => {
    const qs = new URLSearchParams({ limit: String(limit) });
    if (toolId) qs.set('toolId', toolId);
    return request<SightingEvent[]>(`/api/events?${qs.toString()}`);
  },
  recordEvent: (payload: {
    toolName: string;
    action: ToolAction;
    locationDescription?: string;
    zoneId?: string | null;
    zoneName?: string | null;
    confidence?: number;
    source?: EventSource;
    imageDataUrl?: string;
    cropDataUrl?: string;
    bbox?: NormalizedBox | null;
    rawSummary?: string;
  }) => request<SightingEvent>('/api/events', { method: 'POST', body: JSON.stringify(payload) }),
  deleteEvent: (id: string) => request<{ ok: boolean }>(`/api/events/${id}`, { method: 'DELETE' }),
  clearEvents: () => request<{ ok: boolean }>('/api/events', { method: 'DELETE' }),

  // Workspace Checkpoints & Git-style Diff
  listCheckpoints: (limit = 60) =>
    request<WorkspaceCheckpoint[]>(`/api/workspace/checkpoints?limit=${limit}`),
  createCheckpoint: (payload: {
    label?: string;
    cameraId?: string;
    cameraLabel?: string;
    imageDataUrl: string;
    note?: string;
  }) =>
    request<WorkspaceCheckpoint>('/api/workspace/checkpoints', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteCheckpoint: (id: string) =>
    request<{ ok: boolean }>(`/api/workspace/checkpoints/${id}`, { method: 'DELETE' }),
  computeDiff: (payload: { fromId: string; toId: string; useVlm?: boolean }) =>
    request<WorkspaceDiffResult>('/api/workspace/diff', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Vision Analysis
  analyzeFrame: (payload: {
    imageDataUrl: string;
    providerOverride?: 'huggingface' | 'ollama';
    changeBbox?: NormalizedBox | null;
    cameraLabel?: string;
    userNote?: string;
  }) => request<AnalyzeFrameResult>('/api/vision/analyze', { method: 'POST', body: JSON.stringify(payload) }),

  // Recall Q&A (supports attaching a live camera snapshot!)
  askRecall: (question: string, liveImageDataUrl?: string | null) =>
    request<RecallAnswer>('/api/recall/ask', {
      method: 'POST',
      body: JSON.stringify({ question, liveImageDataUrl: liveImageDataUrl ?? undefined }),
    }),

  // Training Samples
  listSamples: (kind?: 'tool' | 'zone', targetId?: string) => {
    const qs = new URLSearchParams();
    if (kind) qs.set('kind', kind);
    if (targetId) qs.set('targetId', targetId);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<TrainingSample[]>(`/api/training/samples${suffix}`);
  },
  addSample: (payload: {
    kind: 'tool' | 'zone';
    targetId: string;
    targetName: string;
    imageDataUrl: string;
    bbox?: NormalizedBox | null;
  }) => request<TrainingSample>('/api/training/samples', { method: 'POST', body: JSON.stringify(payload) }),
  deleteSample: (id: string) =>
    request<{ ok: boolean }>(`/api/training/samples/${id}`, { method: 'DELETE' }),

  // Local Models
  listLocalModels: () => request<LocalModelMetadata[]>('/api/models/local'),
  saveLocalModel: (payload: {
    name: string;
    backbone: 'mobilenet_v2' | 'offline_patch_hog';
    embeddingDim: number;
    classes: Array<{ id: string; name: string; kind: 'tool' | 'zone'; sampleCount: number }>;
    sampleCount: number;
    epochs: number;
    finalAccuracy: number;
    finalLoss: number;
    valAccuracy: number | null;
    history: Array<{
      epoch: number;
      loss: number;
      accuracy: number;
      valLoss?: number;
      valAccuracy?: number;
    }>;
    weightsPayload: unknown;
  }) => request<LocalModelMetadata>('/api/models/local', { method: 'POST', body: JSON.stringify(payload) }),
  getLocalModelWeights: (id: string) =>
    request<{ metadata: LocalModelMetadata; weightsPayload: unknown }>(
      `/api/models/local/${id}/weights`
    ),
  deleteLocalModel: (id: string) =>
    request<{ ok: boolean }>(`/api/models/local/${id}`, { method: 'DELETE' }),
};

export function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return 'Never';
  const diffMs = Date.now() - new Date(iso).getTime();
  const sec = Math.max(0, Math.floor(diffMs / 1000));
  if (sec < 30) return 'Just now';
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hrs = Math.floor(min / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}
