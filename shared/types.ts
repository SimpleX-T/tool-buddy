export type ProviderMode = 'huggingface' | 'hybrid' | 'local-trained' | 'ollama';

export type ToolAction = 'placed' | 'picked_up' | 'in_use' | 'spotted';

export type EventSource = 'huggingface' | 'local-trained' | 'ollama' | 'manual';

export interface NormalizedBox {
  x: number; // 0..1
  y: number; // 0..1
  w: number; // 0..1
  h: number; // 0..1
}

export interface NormalizedPoint {
  x: number; // 0..1
  y: number; // 0..1
}

export interface WorkspaceZone {
  id: string;
  name: string;
  landmarkNote: string;
  color: string;
  polygon: NormalizedPoint[];
  createdAt: string;
}

export interface WorkspaceScanFrame {
  id: string;
  angleLabel: string;
  imageUrl: string;
  note?: string;
}

export interface WorkspaceScanLandmark {
  name: string;
  description: string;
  relativePosition: string;
  suggestedBox?: NormalizedBox | null;
}

export interface WorkspaceScan {
  id: string;
  title: string;
  spatialSummary: string;
  landmarks: WorkspaceScanLandmark[];
  frames: WorkspaceScanFrame[];
  provider: EventSource;
  createdAt: string;
}

export interface CheckpointToolState {
  toolId: string;
  toolName: string;
  location: string;
  zoneName: string | null;
  action: ToolAction | null;
  bbox: NormalizedBox | null;
}

export interface WorkspaceCheckpoint {
  id: string;
  shortHash: string;
  label: string;
  cameraId: string;
  cameraLabel: string;
  snapshotUrl: string;
  toolsSnapshot: CheckpointToolState[];
  note: string;
  createdAt: string;
}

export interface DiffToolChange {
  type: 'added' | 'moved' | 'removed' | 'unchanged';
  toolName: string;
  fromLocation: string | null;
  toLocation: string | null;
  fromBox: NormalizedBox | null;
  toBox: NormalizedBox | null;
}

export interface WorkspaceDiffResult {
  fromCheckpoint: WorkspaceCheckpoint;
  toCheckpoint: WorkspaceCheckpoint;
  changes: DiffToolChange[];
  summary: string;
  provider: 'huggingface' | 'ollama' | 'local-diff';
  cleanupChecklist: string[];
}

export interface ToolRecord {
  id: string;
  name: string;
  aliases: string[];
  category: string;
  color: string;
  lastSeenLocation: string | null;
  lastSeenZoneId: string | null;
  lastAction: ToolAction | null;
  lastSeenAt: string | null;
  lastConfidence: number | null;
  lastSnapshotUrl: string | null;
  lastBbox: NormalizedBox | null;
  sampleCount: number;
  createdAt: string;
}

export interface SightingEvent {
  id: string;
  toolId: string | null;
  toolName: string;
  action: ToolAction;
  locationDescription: string;
  zoneId: string | null;
  zoneName: string | null;
  cameraLabel?: string | null;
  confidence: number;
  source: EventSource;
  snapshotUrl: string | null;
  cropUrl: string | null;
  bbox: NormalizedBox | null;
  rawSummary: string | null;
  createdAt: string;
}

export interface TrainingSample {
  id: string;
  kind: 'tool' | 'zone';
  targetId: string;
  targetName: string;
  imageUrl: string;
  bbox: NormalizedBox | null;
  createdAt: string;
}

export interface TrainedClassInfo {
  id: string;
  name: string;
  kind: 'tool' | 'zone';
  sampleCount: number;
}

export interface TrainingHistoryPoint {
  epoch: number;
  loss: number;
  accuracy: number;
  valLoss?: number;
  valAccuracy?: number;
}

export interface LocalModelMetadata {
  id: string;
  name: string;
  backbone: 'mobilenet_v2' | 'offline_patch_hog';
  embeddingDim: number;
  classes: TrainedClassInfo[];
  sampleCount: number;
  epochs: number;
  finalAccuracy: number;
  finalLoss: number;
  valAccuracy: number | null;
  history: TrainingHistoryPoint[];
  trainedAt: string;
}

export interface PublicSettings {
  providerMode: ProviderMode;
  hfTokenSet: boolean;
  hfTokenPreview: string;
  hfModel: string;
  ollamaUrl: string;
  ollamaModel: string;
  watchIntervalSec: number;
  checkpointIntervalMin: number;
  motionThreshold: number;
  settleDelayMs: number;
  voiceReplyEnabled: boolean;
  workspaceContext: string;
}

export interface SettingsUpdatePayload {
  providerMode?: ProviderMode;
  hfToken?: string;
  hfModel?: string;
  ollamaUrl?: string;
  ollamaModel?: string;
  watchIntervalSec?: number;
  checkpointIntervalMin?: number;
  motionThreshold?: number;
  settleDelayMs?: number;
  voiceReplyEnabled?: boolean;
  workspaceContext?: string;
}

export interface AnalyzeFrameDetection {
  toolName: string;
  action: ToolAction;
  locationDescription: string;
  zoneName?: string | null;
  confidence: number;
  bbox?: NormalizedBox | null;
}

export interface AnalyzeFrameResult {
  summary: string;
  provider: EventSource;
  detections: AnalyzeFrameDetection[];
  events: SightingEvent[];
  snapshotUrl: string;
  latencyMs: number;
}

export interface RecallAnswer {
  answer: string;
  provider: 'huggingface' | 'ollama' | 'local-memory';
  modelUsed?: string;
  usedLiveCamera?: boolean;
  fallbackReason?: string;
  matchedTools: ToolRecord[];
  matchedEvents: SightingEvent[];
  createdAt: string;
}

export interface HealthStatus {
  ok: boolean;
  storageDriver: 'postgres' | 'sqlite';
  providerMode: ProviderMode;
  hfTokenSet: boolean;
  toolCount: number;
  zoneCount: number;
  eventCount: number;
  localModelCount: number;
  scanCount: number;
  checkpointCount: number;
}
