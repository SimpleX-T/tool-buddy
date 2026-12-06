import { Database } from 'bun:sqlite';
import postgres, { type Sql } from 'postgres';
import path from 'node:path';
import crypto from 'node:crypto';
import type {
  EventSource,
  LocalModelMetadata,
  NormalizedBox,
  NormalizedPoint,
  ProviderMode,
  PublicSettings,
  SettingsUpdatePayload,
  SightingEvent,
  ToolAction,
  ToolRecord,
  TrainingSample,
  WorkspaceCheckpoint,
  WorkspaceScan,
  WorkspaceScanFrame,
  WorkspaceScanLandmark,
  WorkspaceZone,
  CheckpointToolState,
} from '../../shared/types';
import { DATA_DIR, ensureStorageDirs, stripDataUrlPrefix } from './storage';

const TOOL_COLORS = [
  '#F59E0B',
  '#EA580C',
  '#4ADE80',
  '#38BDF8',
  '#F43F5E',
  '#A78BFA',
  '#2DD4BF',
  '#FACC15',
];

function createId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
}

function maskToken(token: string): string {
  if (!token) return '';
  if (token.length <= 8) return '••••••••';
  return `${token.slice(0, 5)}••••${token.slice(-4)}`;
}

export function pointInPolygon(point: NormalizedPoint, polygon: NormalizedPoint[]): boolean {
  if (polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x;
    const yi = polygon[i].y;
    const xj = polygon[j].x;
    const yj = polygon[j].y;

    const intersect =
      yi > point.y !== yj > point.y &&
      point.x < ((xj - xi) * (point.y - yi)) / (yj - yi + Number.EPSILON) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

type SqlParam = string | number | null;

interface SqlDriver {
  readonly kind: 'postgres' | 'sqlite';
  all(sql: string, params?: SqlParam[]): Promise<Array<Record<string, unknown>>>;
  get(sql: string, params?: SqlParam[]): Promise<Record<string, unknown> | null>;
  run(sql: string, params?: SqlParam[]): Promise<{ changes: number }>;
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
}

function toSqlitePlaceholders(sql: string): string {
  return sql.replace(/\$\d+/g, '?');
}

class SqliteDriver implements SqlDriver {
  public readonly kind = 'sqlite' as const;
  private db: Database;

  constructor(dbPath?: string) {
    ensureStorageDirs();
    const resolved = dbPath ?? path.join(DATA_DIR, 'tool-buddy.db');
    this.db = new Database(resolved);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
  }

  async all(sql: string, params: SqlParam[] = []): Promise<Array<Record<string, unknown>>> {
    const stmt = this.db.prepare(toSqlitePlaceholders(sql));
    return stmt.all(...params) as Array<Record<string, unknown>>;
  }

  async get(sql: string, params: SqlParam[] = []): Promise<Record<string, unknown> | null> {
    const stmt = this.db.prepare(toSqlitePlaceholders(sql));
    return (stmt.get(...params) as Record<string, unknown> | null) ?? null;
  }

  async run(sql: string, params: SqlParam[] = []): Promise<{ changes: number }> {
    const stmt = this.db.prepare(toSqlitePlaceholders(sql));
    const res = stmt.run(...params);
    return { changes: res.changes };
  }

  async exec(sql: string): Promise<void> {
    this.db.exec(sql);
  }

  async close(): Promise<void> {
    this.db.close();
  }
}

class PostgresDriver implements SqlDriver {
  public readonly kind = 'postgres' as const;
  private sql: Sql;

  constructor(databaseUrl: string) {
    const isLocal =
      databaseUrl.includes('localhost') ||
      databaseUrl.includes('127.0.0.1') ||
      databaseUrl.includes('sslmode=disable');

    this.sql = postgres(databaseUrl, {
      ssl: isLocal ? false : { rejectUnauthorized: false },
      max: 10,
      idle_timeout: 20,
    });
  }

  async all(query: string, params: SqlParam[] = []): Promise<Array<Record<string, unknown>>> {
    const rows = await this.sql.unsafe(query, params);
    return Array.from(rows) as Array<Record<string, unknown>>;
  }

  async get(query: string, params: SqlParam[] = []): Promise<Record<string, unknown> | null> {
    const rows = await this.sql.unsafe(query, params);
    return (rows[0] as Record<string, unknown> | undefined) ?? null;
  }

  async run(query: string, params: SqlParam[] = []): Promise<{ changes: number }> {
    const res = await this.sql.unsafe(query, params);
    return { changes: res.count ?? 0 };
  }

  async exec(ddl: string): Promise<void> {
    const statements = ddl
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean);
    for (const stmt of statements) {
      await this.sql.unsafe(stmt);
    }
  }

  async close(): Promise<void> {
    await this.sql.end();
  }
}

export class ToolBuddyDB {
  private driver: SqlDriver;
  private initPromise: Promise<void>;

  constructor(options?: { dbPath?: string; databaseUrl?: string }) {
    const url = options?.databaseUrl ?? (options?.dbPath ? undefined : process.env.DATABASE_URL);
    if (url && url.trim().length > 0) {
      this.driver = new PostgresDriver(url.trim());
    } else {
      this.driver = new SqliteDriver(options?.dbPath);
    }
    this.initPromise = this.initialize();
  }

  public get storageDriver(): 'postgres' | 'sqlite' {
    return this.driver.kind;
  }

  public async ready(): Promise<void> {
    await this.initPromise;
  }

  public async close(): Promise<void> {
    await this.driver.close();
  }

  private async initialize() {
    await this.driver.exec(`
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS blobs (
        id TEXT PRIMARY KEY,
        content_type TEXT NOT NULL,
        data_base64 TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS zones (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        landmark_note TEXT NOT NULL DEFAULT '',
        color TEXT NOT NULL,
        polygon_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS workspace_scans (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        spatial_summary TEXT NOT NULL,
        landmarks_json TEXT NOT NULL DEFAULT '[]',
        frames_json TEXT NOT NULL DEFAULT '[]',
        provider TEXT NOT NULL DEFAULT 'manual',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS workspace_checkpoints (
        id TEXT PRIMARY KEY,
        short_hash TEXT NOT NULL,
        label TEXT NOT NULL,
        camera_id TEXT NOT NULL DEFAULT 'primary',
        camera_label TEXT NOT NULL DEFAULT 'Main Camera',
        snapshot_url TEXT NOT NULL,
        tools_snapshot_json TEXT NOT NULL DEFAULT '[]',
        note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_checkpoints_created_at ON workspace_checkpoints(created_at DESC);

      CREATE TABLE IF NOT EXISTS tools (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        aliases_json TEXT NOT NULL DEFAULT '[]',
        category TEXT NOT NULL DEFAULT 'General',
        color TEXT NOT NULL,
        last_seen_location TEXT,
        last_seen_zone_id TEXT,
        last_action TEXT,
        last_seen_at TEXT,
        last_confidence DOUBLE PRECISION,
        last_snapshot_url TEXT,
        last_bbox_json TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS events (
        id TEXT PRIMARY KEY,
        tool_id TEXT,
        tool_name TEXT NOT NULL,
        action TEXT NOT NULL,
        location_description TEXT NOT NULL,
        zone_id TEXT,
        zone_name TEXT,
        confidence DOUBLE PRECISION NOT NULL DEFAULT 0.75,
        source TEXT NOT NULL,
        snapshot_url TEXT,
        crop_url TEXT,
        bbox_json TEXT,
        raw_summary TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_events_created_at ON events(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_events_tool_id ON events(tool_id);

      CREATE TABLE IF NOT EXISTS training_samples (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        target_id TEXT NOT NULL,
        target_name TEXT NOT NULL,
        image_url TEXT NOT NULL,
        bbox_json TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_training_target ON training_samples(kind, target_id);

      CREATE TABLE IF NOT EXISTS local_models (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        backbone TEXT NOT NULL,
        embedding_dim INTEGER NOT NULL,
        classes_json TEXT NOT NULL,
        sample_count INTEGER NOT NULL,
        epochs INTEGER NOT NULL,
        final_accuracy DOUBLE PRECISION NOT NULL,
        final_loss DOUBLE PRECISION NOT NULL,
        val_accuracy DOUBLE PRECISION,
        history_json TEXT NOT NULL,
        weights_blob_id TEXT NOT NULL,
        trained_at TEXT NOT NULL
      );
    `);

    const defaults: Record<string, string> = {
      providerMode: process.env.HF_TOKEN ? 'hybrid' : 'local-trained',
      hfToken: process.env.HF_TOKEN ?? '',
      hfModel: process.env.HF_MODEL ?? 'Qwen/Qwen3.8-27B',
      ollamaUrl: process.env.OLLAMA_URL ?? 'http://localhost:11434',
      ollamaModel: process.env.OLLAMA_MODEL ?? 'qwen2.5vl:3b',
      watchIntervalSec: '6',
      checkpointIntervalMin: '10',
      motionThreshold: '16',
      settleDelayMs: '1400',
      voiceReplyEnabled: 'false',
      workspaceContext:
        'Run a Pre-Work Workspace Scan before working so Tool Buddy maps your room landmarks (e.g. brown table beside the door, main workbench, pegboard).',
    };

    for (const [key, value] of Object.entries(defaults)) {
      await this.driver.run(
        'INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT(key) DO NOTHING',
        [key, value]
      );
    }

    // Auto-migrate retired HF Router default models to active HF Router vision models
    const currentModelRow = await this.driver.get(
      "SELECT value FROM settings WHERE key = 'hfModel'"
    );
    const currentModel = currentModelRow ? String(currentModelRow.value) : '';
    const RETIRED_DEFAULTS = new Set([
      'Qwen/Qwen2.5-VL-7B-Instruct',
      'Qwen/Qwen2.5-VL-72B-Instruct',
      'meta-llama/Llama-3.2-11B-Vision-Instruct',
    ]);
    if (RETIRED_DEFAULTS.has(currentModel)) {
      await this.driver.run(
        "UPDATE settings SET value = $1 WHERE key = 'hfModel'",
        ['Qwen/Qwen3.8-27B']
      );
    }
    // If HF_TOKEN is set in env (e.g. Render prod) and mode is still untouched local-trained, upgrade to hybrid
    if (process.env.HF_TOKEN) {
      const modeRow = await this.driver.get(
        "SELECT value FROM settings WHERE key = 'providerMode'"
      );
      if (modeRow && String(modeRow.value) === 'local-trained') {
        await this.driver.run(
          "UPDATE settings SET value = 'hybrid' WHERE key = 'providerMode'"
        );
      }
    }
  }

  // ---- DB BLOB STORAGE (Works cleanly on Render PostgreSQL & local SQLite) ----
  public async saveImageBlob(dataUrl: string, prefix = 'snap'): Promise<string> {
    await this.ready();
    const { mimeType, base64 } = stripDataUrlPrefix(dataUrl);
    const ext = mimeType.includes('png') ? 'png' : mimeType.includes('webp') ? 'webp' : 'jpg';
    const id = `${prefix}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${ext}`;
    await this.driver.run(
      'INSERT INTO blobs (id, content_type, data_base64, created_at) VALUES ($1, $2, $3, $4)',
      [id, mimeType, base64, new Date().toISOString()]
    );
    return `/snapshots/${id}`;
  }

  public async saveJsonBlob(payload: unknown, prefix = 'model'): Promise<string> {
    await this.ready();
    const id = `${prefix}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.json`;
    const base64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');
    await this.driver.run(
      'INSERT INTO blobs (id, content_type, data_base64, created_at) VALUES ($1, $2, $3, $4)',
      [id, 'application/json', base64, new Date().toISOString()]
    );
    return id;
  }

  public async getBlob(id: string): Promise<{ contentType: string; buffer: Buffer } | null> {
    await this.ready();
    const row = await this.driver.get(
      'SELECT content_type, data_base64 FROM blobs WHERE id = $1',
      [path.basename(id)]
    );
    if (!row) return null;
    return {
      contentType: String(row.content_type),
      buffer: Buffer.from(String(row.data_base64), 'base64'),
    };
  }

  public async deleteBlobByUrl(url: string | null | undefined): Promise<void> {
    if (!url) return;
    await this.ready();
    const id = path.basename(url);
    await this.driver.run('DELETE FROM blobs WHERE id = $1', [id]);
  }

  // ---- SETTINGS ----
  private async getSettingRaw(key: string): Promise<string> {
    await this.ready();
    const row = await this.driver.get('SELECT value FROM settings WHERE key = $1', [key]);
    return row ? String(row.value) : '';
  }

  private async setSettingRaw(key: string, value: string): Promise<void> {
    await this.ready();
    await this.driver.run(
      'INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      [key, value]
    );
  }

  public async getSecretHfToken(): Promise<string> {
    return (await this.getSettingRaw('hfToken')) || process.env.HF_TOKEN || '';
  }

  public async getPublicSettings(): Promise<PublicSettings> {
    const hfToken = await this.getSecretHfToken();
    return {
      providerMode: ((await this.getSettingRaw('providerMode')) as ProviderMode) || 'hybrid',
      hfTokenSet: hfToken.trim().length > 0,
      hfTokenPreview: maskToken(hfToken),
      hfModel: (await this.getSettingRaw('hfModel')) || 'Qwen/Qwen3.8-27B',
      ollamaUrl: (await this.getSettingRaw('ollamaUrl')) || 'http://localhost:11434',
      ollamaModel: (await this.getSettingRaw('ollamaModel')) || 'qwen2.5vl:3b',
      watchIntervalSec: Number(await this.getSettingRaw('watchIntervalSec')) || 6,
      checkpointIntervalMin: Number(await this.getSettingRaw('checkpointIntervalMin')) || 10,
      motionThreshold: Number(await this.getSettingRaw('motionThreshold')) || 16,
      settleDelayMs: Number(await this.getSettingRaw('settleDelayMs')) || 1400,
      voiceReplyEnabled: (await this.getSettingRaw('voiceReplyEnabled')) === 'true',
      workspaceContext: (await this.getSettingRaw('workspaceContext')) || '',
    };
  }

  public async updateSettings(payload: SettingsUpdatePayload): Promise<PublicSettings> {
    const currentMode = (await this.getSettingRaw('providerMode')) as ProviderMode;
    if (payload.hfToken !== undefined) {
      await this.setSettingRaw('hfToken', payload.hfToken.trim());
      // Auto-upgrade to hybrid if user just added an HF token while still in default local-trained mode
      if (
        payload.hfToken.trim().length > 0 &&
        currentMode === 'local-trained' &&
        (payload.providerMode === undefined || payload.providerMode === 'local-trained')
      ) {
        await this.setSettingRaw('providerMode', 'hybrid');
      }
    }
    if (payload.providerMode !== undefined) {
      // Only override if we didn't just auto-upgrade from untouched local-trained with a new token
      const autoUpgraded =
        payload.hfToken !== undefined &&
        payload.hfToken.trim().length > 0 &&
        currentMode === 'local-trained' &&
        payload.providerMode === 'local-trained';
      if (!autoUpgraded) {
        await this.setSettingRaw('providerMode', payload.providerMode);
      }
    }
    if (payload.hfModel !== undefined) await this.setSettingRaw('hfModel', payload.hfModel.trim());
    if (payload.ollamaUrl !== undefined) {
      await this.setSettingRaw('ollamaUrl', payload.ollamaUrl.trim().replace(/\/+$/, ''));
    }
    if (payload.ollamaModel !== undefined) await this.setSettingRaw('ollamaModel', payload.ollamaModel.trim());
    if (payload.watchIntervalSec !== undefined) {
      await this.setSettingRaw(
        'watchIntervalSec',
        String(Math.max(2, Math.min(120, payload.watchIntervalSec)))
      );
    }
    if (payload.checkpointIntervalMin !== undefined) {
      await this.setSettingRaw(
        'checkpointIntervalMin',
        String(Math.max(1, Math.min(120, payload.checkpointIntervalMin)))
      );
    }
    if (payload.motionThreshold !== undefined) {
      await this.setSettingRaw(
        'motionThreshold',
        String(Math.max(4, Math.min(60, payload.motionThreshold)))
      );
    }
    if (payload.settleDelayMs !== undefined) {
      await this.setSettingRaw(
        'settleDelayMs',
        String(Math.max(400, Math.min(8000, payload.settleDelayMs)))
      );
    }
    if (payload.voiceReplyEnabled !== undefined) {
      await this.setSettingRaw('voiceReplyEnabled', payload.voiceReplyEnabled ? 'true' : 'false');
    }
    if (payload.workspaceContext !== undefined) {
      await this.setSettingRaw('workspaceContext', payload.workspaceContext);
    }
    return this.getPublicSettings();
  }

  // ---- WORKSPACE SCANS ----
  public async listWorkspaceScans(): Promise<WorkspaceScan[]> {
    await this.ready();
    const rows = await this.driver.all(
      'SELECT * FROM workspace_scans ORDER BY created_at DESC LIMIT 20'
    );
    return rows.map((row) => ({
      id: String(row.id),
      title: String(row.title),
      spatialSummary: String(row.spatial_summary),
      landmarks: JSON.parse(String(row.landmarks_json || '[]')) as WorkspaceScanLandmark[],
      frames: JSON.parse(String(row.frames_json || '[]')) as WorkspaceScanFrame[],
      provider: String(row.provider || 'manual') as EventSource,
      createdAt: String(row.created_at),
    }));
  }

  public async getLatestWorkspaceScan(): Promise<WorkspaceScan | null> {
    const scans = await this.listWorkspaceScans();
    return scans[0] ?? null;
  }

  public async createWorkspaceScan(input: {
    title: string;
    spatialSummary: string;
    landmarks: WorkspaceScanLandmark[];
    frames: WorkspaceScanFrame[];
    provider: EventSource;
  }): Promise<WorkspaceScan> {
    await this.ready();
    const id = createId('scan');
    const createdAt = new Date().toISOString();
    await this.driver.run(
      `INSERT INTO workspace_scans (id, title, spatial_summary, landmarks_json, frames_json, provider, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        id,
        input.title.trim() || 'Workspace Scan',
        input.spatialSummary.trim(),
        JSON.stringify(input.landmarks),
        JSON.stringify(input.frames),
        input.provider,
        createdAt,
      ]
    );
    // Keep workspaceContext setting in sync with the latest spatial summary!
    if (input.spatialSummary.trim()) {
      await this.setSettingRaw('workspaceContext', input.spatialSummary.trim());
    }
    return {
      id,
      title: input.title.trim() || 'Workspace Scan',
      spatialSummary: input.spatialSummary.trim(),
      landmarks: input.landmarks,
      frames: input.frames,
      provider: input.provider,
      createdAt,
    };
  }

  public async deleteWorkspaceScan(id: string): Promise<boolean> {
    await this.ready();
    const scan = (await this.listWorkspaceScans()).find((s) => s.id === id);
    if (scan) {
      for (const f of scan.frames) {
        await this.deleteBlobByUrl(f.imageUrl);
      }
    }
    const res = await this.driver.run('DELETE FROM workspace_scans WHERE id = $1', [id]);
    return res.changes > 0;
  }

  // ---- WORKSPACE DIFF CHECKPOINTS ----
  public async listCheckpoints(limit = 50): Promise<WorkspaceCheckpoint[]> {
    await this.ready();
    const rows = await this.driver.all(
      'SELECT * FROM workspace_checkpoints ORDER BY created_at ASC LIMIT $1',
      [limit]
    );
    return rows.map((row) => ({
      id: String(row.id),
      shortHash: String(row.short_hash),
      label: String(row.label),
      cameraId: String(row.camera_id || 'primary'),
      cameraLabel: String(row.camera_label || 'Main Camera'),
      snapshotUrl: String(row.snapshot_url),
      toolsSnapshot: JSON.parse(String(row.tools_snapshot_json || '[]')) as CheckpointToolState[],
      note: String(row.note || ''),
      createdAt: String(row.created_at),
    }));
  }

  public async getCheckpoint(id: string): Promise<WorkspaceCheckpoint | null> {
    const all = await this.listCheckpoints(200);
    return all.find((c) => c.id === id) ?? null;
  }

  public async createCheckpoint(input: {
    label: string;
    cameraId?: string;
    cameraLabel?: string;
    snapshotUrl: string;
    note?: string;
  }): Promise<WorkspaceCheckpoint> {
    await this.ready();
    const id = createId('chk');
    const shortHash = crypto.randomBytes(3).toString('hex');
    const createdAt = new Date().toISOString();

    const [tools, zones] = await Promise.all([this.listTools(), this.listZones()]);
    const zoneById = new Map(zones.map((z) => [z.id, z.name]));

    const toolsSnapshot: CheckpointToolState[] = tools
      .filter((t) => t.lastSeenLocation)
      .map((t) => ({
        toolId: t.id,
        toolName: t.name,
        location: t.lastSeenLocation!,
        zoneName: t.lastSeenZoneId ? zoneById.get(t.lastSeenZoneId) ?? null : null,
        action: t.lastAction,
        bbox: t.lastBbox,
      }));

    await this.driver.run(
      `INSERT INTO workspace_checkpoints (
        id, short_hash, label, camera_id, camera_label, snapshot_url, tools_snapshot_json, note, created_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        id,
        shortHash,
        input.label.trim() || 'Workspace Snapshot',
        input.cameraId || 'primary',
        input.cameraLabel || 'Main Camera',
        input.snapshotUrl,
        JSON.stringify(toolsSnapshot),
        (input.note || '').trim(),
        createdAt,
      ]
    );

    return {
      id,
      shortHash,
      label: input.label.trim() || 'Workspace Snapshot',
      cameraId: input.cameraId || 'primary',
      cameraLabel: input.cameraLabel || 'Main Camera',
      snapshotUrl: input.snapshotUrl,
      toolsSnapshot,
      note: (input.note || '').trim(),
      createdAt,
    };
  }

  public async deleteCheckpoint(id: string): Promise<boolean> {
    await this.ready();
    const cp = await this.getCheckpoint(id);
    if (cp) await this.deleteBlobByUrl(cp.snapshotUrl);
    const res = await this.driver.run('DELETE FROM workspace_checkpoints WHERE id = $1', [id]);
    return res.changes > 0;
  }

  // ---- ZONES ----
  public async listZones(): Promise<WorkspaceZone[]> {
    await this.ready();
    const rows = await this.driver.all('SELECT * FROM zones ORDER BY created_at ASC');
    return rows.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      landmarkNote: String(row.landmark_note ?? ''),
      color: String(row.color),
      polygon: JSON.parse(String(row.polygon_json)) as NormalizedPoint[],
      createdAt: String(row.created_at),
    }));
  }

  public async createZone(input: {
    name: string;
    landmarkNote?: string;
    color?: string;
    polygon: NormalizedPoint[];
  }): Promise<WorkspaceZone> {
    await this.ready();
    const id = createId('zone');
    const createdAt = new Date().toISOString();
    const existingCount = (await this.listZones()).length;
    const color = input.color || TOOL_COLORS[existingCount % TOOL_COLORS.length];

    await this.driver.run(
      'INSERT INTO zones (id, name, landmark_note, color, polygon_json, created_at) VALUES ($1, $2, $3, $4, $5, $6)',
      [
        id,
        input.name.trim(),
        (input.landmarkNote ?? '').trim(),
        color,
        JSON.stringify(input.polygon),
        createdAt,
      ]
    );

    return {
      id,
      name: input.name.trim(),
      landmarkNote: (input.landmarkNote ?? '').trim(),
      color,
      polygon: input.polygon,
      createdAt,
    };
  }

  public async updateZone(
    id: string,
    patch: { name?: string; landmarkNote?: string; color?: string; polygon?: NormalizedPoint[] }
  ): Promise<WorkspaceZone | null> {
    const existing = (await this.listZones()).find((z) => z.id === id);
    if (!existing) return null;
    const updated: WorkspaceZone = {
      ...existing,
      name: patch.name !== undefined ? patch.name.trim() : existing.name,
      landmarkNote:
        patch.landmarkNote !== undefined ? patch.landmarkNote.trim() : existing.landmarkNote,
      color: patch.color !== undefined ? patch.color : existing.color,
      polygon: patch.polygon !== undefined ? patch.polygon : existing.polygon,
    };
    await this.driver.run(
      'UPDATE zones SET name = $1, landmark_note = $2, color = $3, polygon_json = $4 WHERE id = $5',
      [updated.name, updated.landmarkNote, updated.color, JSON.stringify(updated.polygon), id]
    );
    return updated;
  }

  public async deleteZone(id: string): Promise<boolean> {
    await this.ready();
    const res = await this.driver.run('DELETE FROM zones WHERE id = $1', [id]);
    await this.driver.run("DELETE FROM training_samples WHERE kind = 'zone' AND target_id = $1", [id]);
    return res.changes > 0;
  }

  public async findZoneForBox(bbox: NormalizedBox | null | undefined): Promise<WorkspaceZone | null> {
    if (!bbox) return null;
    const center: NormalizedPoint = {
      x: bbox.x + bbox.w / 2,
      y: bbox.y + bbox.h / 2,
    };
    const zones = await this.listZones();
    for (const zone of zones) {
      if (pointInPolygon(center, zone.polygon)) {
        return zone;
      }
    }
    return null;
  }

  // ---- TOOLS ----
  public async listTools(): Promise<ToolRecord[]> {
    await this.ready();
    const rows = await this.driver.all(
      `SELECT t.*, (SELECT COUNT(*) FROM training_samples s WHERE s.kind = 'tool' AND s.target_id = t.id) AS sample_count
       FROM tools t
       ORDER BY COALESCE(t.last_seen_at, t.created_at) DESC`
    );

    return rows.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      aliases: JSON.parse(String(row.aliases_json || '[]')) as string[],
      category: String(row.category || 'General'),
      color: String(row.color || '#F59E0B'),
      lastSeenLocation: row.last_seen_location ? String(row.last_seen_location) : null,
      lastSeenZoneId: row.last_seen_zone_id ? String(row.last_seen_zone_id) : null,
      lastAction: row.last_action ? (String(row.last_action) as ToolAction) : null,
      lastSeenAt: row.last_seen_at ? String(row.last_seen_at) : null,
      lastConfidence:
        row.last_confidence !== null && row.last_confidence !== undefined
          ? Number(row.last_confidence)
          : null,
      lastSnapshotUrl: row.last_snapshot_url ? String(row.last_snapshot_url) : null,
      lastBbox: row.last_bbox_json ? (JSON.parse(String(row.last_bbox_json)) as NormalizedBox) : null,
      sampleCount: Number(row.sample_count || 0),
      createdAt: String(row.created_at),
    }));
  }

  public async findToolByNameOrAlias(name: string): Promise<ToolRecord | null> {
    const norm = name.trim().toLowerCase();
    if (!norm) return null;
    const tools = await this.listTools();
    for (const tool of tools) {
      if (tool.name.toLowerCase() === norm) return tool;
      if (tool.aliases.some((a) => a.toLowerCase() === norm)) return tool;
    }
    for (const tool of tools) {
      const tNorm = tool.name.toLowerCase();
      if (tNorm === `${norm}s` || `${tNorm}s` === norm) return tool;
    }
    return null;
  }

  public async createTool(input: {
    name: string;
    aliases?: string[];
    category?: string;
    color?: string;
  }): Promise<ToolRecord> {
    await this.ready();
    const existing = await this.findToolByNameOrAlias(input.name);
    if (existing) return existing;

    const id = createId('tool');
    const createdAt = new Date().toISOString();
    const count = (await this.listTools()).length;
    const color = input.color || TOOL_COLORS[count % TOOL_COLORS.length];
    const aliases = (input.aliases ?? []).map((a) => a.trim()).filter(Boolean);

    await this.driver.run(
      'INSERT INTO tools (id, name, aliases_json, category, color, created_at) VALUES ($1, $2, $3, $4, $5, $6)',
      [
        id,
        input.name.trim(),
        JSON.stringify(aliases),
        (input.category || 'Hand Tool').trim(),
        color,
        createdAt,
      ]
    );

    return {
      id,
      name: input.name.trim(),
      aliases,
      category: (input.category || 'Hand Tool').trim(),
      color,
      lastSeenLocation: null,
      lastSeenZoneId: null,
      lastAction: null,
      lastSeenAt: null,
      lastConfidence: null,
      lastSnapshotUrl: null,
      lastBbox: null,
      sampleCount: 0,
      createdAt,
    };
  }

  public async updateTool(
    id: string,
    patch: { name?: string; aliases?: string[]; category?: string; color?: string }
  ): Promise<ToolRecord | null> {
    const existing = (await this.listTools()).find((t) => t.id === id);
    if (!existing) return null;
    const name = patch.name !== undefined ? patch.name.trim() : existing.name;
    const aliases =
      patch.aliases !== undefined
        ? patch.aliases.map((a) => a.trim()).filter(Boolean)
        : existing.aliases;
    const category = patch.category !== undefined ? patch.category.trim() : existing.category;
    const color = patch.color !== undefined ? patch.color : existing.color;

    await this.driver.run(
      'UPDATE tools SET name = $1, aliases_json = $2, category = $3, color = $4 WHERE id = $5',
      [name, JSON.stringify(aliases), category, color, id]
    );

    return { ...existing, name, aliases, category, color };
  }

  public async deleteTool(id: string): Promise<boolean> {
    await this.ready();
    const samples = await this.listTrainingSamples('tool', id);
    for (const s of samples) await this.deleteBlobByUrl(s.imageUrl);
    await this.driver.run("DELETE FROM training_samples WHERE kind = 'tool' AND target_id = $1", [id]);
    const res = await this.driver.run('DELETE FROM tools WHERE id = $1', [id]);
    return res.changes > 0;
  }

  // ---- EVENTS ----
  public async recordSighting(input: {
    toolName: string;
    action: ToolAction;
    locationDescription: string;
    zoneName?: string | null;
    zoneId?: string | null;
    confidence: number;
    source: EventSource;
    snapshotUrl?: string | null;
    cropUrl?: string | null;
    bbox?: NormalizedBox | null;
    rawSummary?: string | null;
  }): Promise<SightingEvent> {
    await this.ready();
    const cleanName = input.toolName.trim();
    const tool =
      (await this.findToolByNameOrAlias(cleanName)) ?? (await this.createTool({ name: cleanName }));

    const zones = await this.listZones();
    let matchedZone: WorkspaceZone | null = null;
    if (input.zoneId) {
      matchedZone = zones.find((z) => z.id === input.zoneId) ?? null;
    }
    if (!matchedZone && input.zoneName) {
      const zn = input.zoneName.trim().toLowerCase();
      matchedZone =
        zones.find((z) => z.name.toLowerCase() === zn || z.name.toLowerCase().includes(zn)) ?? null;
    }
    if (!matchedZone && input.bbox) {
      matchedZone = await this.findZoneForBox(input.bbox);
    }

    let finalLocation = input.locationDescription.trim();
    if (!finalLocation && matchedZone) {
      finalLocation = matchedZone.landmarkNote
        ? `${matchedZone.name} (${matchedZone.landmarkNote})`
        : matchedZone.name;
    }
    if (!finalLocation) {
      finalLocation = 'In workspace camera view';
    }

    const id = createId('evt');
    const createdAt = new Date().toISOString();
    const conf = Math.max(0, Math.min(1, Number(input.confidence) || 0.75));

    await this.driver.run(
      `INSERT INTO events (
        id, tool_id, tool_name, action, location_description, zone_id, zone_name,
        confidence, source, snapshot_url, crop_url, bbox_json, raw_summary, created_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
      [
        id,
        tool.id,
        tool.name,
        input.action,
        finalLocation,
        matchedZone?.id ?? null,
        matchedZone?.name ?? input.zoneName ?? null,
        conf,
        input.source,
        input.snapshotUrl ?? null,
        input.cropUrl ?? null,
        input.bbox ? JSON.stringify(input.bbox) : null,
        input.rawSummary ?? null,
        createdAt,
      ]
    );

    await this.driver.run(
      `UPDATE tools SET
        last_seen_location = $1,
        last_seen_zone_id = $2,
        last_action = $3,
        last_seen_at = $4,
        last_confidence = $5,
        last_snapshot_url = COALESCE($6, last_snapshot_url),
        last_bbox_json = COALESCE($7, last_bbox_json)
      WHERE id = $8`,
      [
        finalLocation,
        matchedZone?.id ?? null,
        input.action,
        createdAt,
        conf,
        input.snapshotUrl ?? null,
        input.bbox ? JSON.stringify(input.bbox) : null,
        tool.id,
      ]
    );

    return {
      id,
      toolId: tool.id,
      toolName: tool.name,
      action: input.action,
      locationDescription: finalLocation,
      zoneId: matchedZone?.id ?? null,
      zoneName: matchedZone?.name ?? input.zoneName ?? null,
      confidence: conf,
      source: input.source,
      snapshotUrl: input.snapshotUrl ?? null,
      cropUrl: input.cropUrl ?? null,
      bbox: input.bbox ?? null,
      rawSummary: input.rawSummary ?? null,
      createdAt,
    };
  }

  public async listEvents(limit = 60, toolId?: string): Promise<SightingEvent[]> {
    await this.ready();
    const rows = toolId
      ? await this.driver.all(
          'SELECT * FROM events WHERE tool_id = $1 ORDER BY created_at DESC LIMIT $2',
          [toolId, limit]
        )
      : await this.driver.all('SELECT * FROM events ORDER BY created_at DESC LIMIT $1', [limit]);

    return rows.map((row) => ({
      id: String(row.id),
      toolId: row.tool_id ? String(row.tool_id) : null,
      toolName: String(row.tool_name),
      action: String(row.action) as ToolAction,
      locationDescription: String(row.location_description),
      zoneId: row.zone_id ? String(row.zone_id) : null,
      zoneName: row.zone_name ? String(row.zone_name) : null,
      confidence: Number(row.confidence || 0),
      source: String(row.source) as EventSource,
      snapshotUrl: row.snapshot_url ? String(row.snapshot_url) : null,
      cropUrl: row.crop_url ? String(row.crop_url) : null,
      bbox: row.bbox_json ? (JSON.parse(String(row.bbox_json)) as NormalizedBox) : null,
      rawSummary: row.raw_summary ? String(row.raw_summary) : null,
      createdAt: String(row.created_at),
    }));
  }

  public async deleteEvent(id: string): Promise<boolean> {
    await this.ready();
    const res = await this.driver.run('DELETE FROM events WHERE id = $1', [id]);
    return res.changes > 0;
  }

  public async clearEvents(): Promise<void> {
    await this.ready();
    await this.driver.run('DELETE FROM events');
  }

  // ---- TRAINING SAMPLES ----
  public async listTrainingSamples(
    kind?: 'tool' | 'zone',
    targetId?: string
  ): Promise<TrainingSample[]> {
    await this.ready();
    let sql = 'SELECT * FROM training_samples';
    const params: SqlParam[] = [];
    const conditions: string[] = [];
    if (kind) {
      params.push(kind);
      conditions.push(`kind = $${params.length}`);
    }
    if (targetId) {
      params.push(targetId);
      conditions.push(`target_id = $${params.length}`);
    }
    if (conditions.length > 0) {
      sql += ` WHERE ${conditions.join(' AND ')}`;
    }
    sql += ' ORDER BY created_at DESC';

    const rows = await this.driver.all(sql, params);
    return rows.map((row) => ({
      id: String(row.id),
      kind: String(row.kind) as 'tool' | 'zone',
      targetId: String(row.target_id),
      targetName: String(row.target_name),
      imageUrl: String(row.image_url),
      bbox: row.bbox_json ? (JSON.parse(String(row.bbox_json)) as NormalizedBox) : null,
      createdAt: String(row.created_at),
    }));
  }

  public async addTrainingSample(input: {
    kind: 'tool' | 'zone';
    targetId: string;
    targetName: string;
    imageUrl: string;
    bbox?: NormalizedBox | null;
  }): Promise<TrainingSample> {
    await this.ready();
    const id = createId('smp');
    const createdAt = new Date().toISOString();
    await this.driver.run(
      'INSERT INTO training_samples (id, kind, target_id, target_name, image_url, bbox_json, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7)',
      [
        id,
        input.kind,
        input.targetId,
        input.targetName,
        input.imageUrl,
        input.bbox ? JSON.stringify(input.bbox) : null,
        createdAt,
      ]
    );

    return {
      id,
      kind: input.kind,
      targetId: input.targetId,
      targetName: input.targetName,
      imageUrl: input.imageUrl,
      bbox: input.bbox ?? null,
      createdAt,
    };
  }

  public async deleteTrainingSample(id: string): Promise<boolean> {
    await this.ready();
    const row = await this.driver.get('SELECT image_url FROM training_samples WHERE id = $1', [id]);
    if (row) await this.deleteBlobByUrl(String(row.image_url));
    const res = await this.driver.run('DELETE FROM training_samples WHERE id = $1', [id]);
    return res.changes > 0;
  }

  // ---- LOCAL MODELS ----
  public async listLocalModels(): Promise<Array<LocalModelMetadata & { weightsBlobId: string }>> {
    await this.ready();
    const rows = await this.driver.all('SELECT * FROM local_models ORDER BY trained_at DESC');
    return rows.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      backbone: String(row.backbone) as 'mobilenet_v2' | 'offline_patch_hog',
      embeddingDim: Number(row.embedding_dim),
      classes: JSON.parse(String(row.classes_json)),
      sampleCount: Number(row.sample_count),
      epochs: Number(row.epochs),
      finalAccuracy: Number(row.final_accuracy),
      finalLoss: Number(row.final_loss),
      valAccuracy:
        row.val_accuracy !== null && row.val_accuracy !== undefined
          ? Number(row.val_accuracy)
          : null,
      history: JSON.parse(String(row.history_json)),
      weightsBlobId: String(row.weights_blob_id),
      trainedAt: String(row.trained_at),
    }));
  }

  public async saveLocalModel(
    meta: Omit<LocalModelMetadata, 'id' | 'trainedAt'> & { weightsBlobId: string }
  ): Promise<LocalModelMetadata> {
    await this.ready();
    const id = createId('mdl');
    const trainedAt = new Date().toISOString();
    await this.driver.run(
      `INSERT INTO local_models (
        id, name, backbone, embedding_dim, classes_json, sample_count,
        epochs, final_accuracy, final_loss, val_accuracy, history_json, weights_blob_id, trained_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [
        id,
        meta.name,
        meta.backbone,
        meta.embeddingDim,
        JSON.stringify(meta.classes),
        meta.sampleCount,
        meta.epochs,
        meta.finalAccuracy,
        meta.finalLoss,
        meta.valAccuracy,
        JSON.stringify(meta.history),
        meta.weightsBlobId,
        trainedAt,
      ]
    );

    return {
      id,
      name: meta.name,
      backbone: meta.backbone,
      embeddingDim: meta.embeddingDim,
      classes: meta.classes,
      sampleCount: meta.sampleCount,
      epochs: meta.epochs,
      finalAccuracy: meta.finalAccuracy,
      finalLoss: meta.finalLoss,
      valAccuracy: meta.valAccuracy,
      history: meta.history,
      trainedAt,
    };
  }

  public async deleteLocalModel(id: string): Promise<boolean> {
    await this.ready();
    const row = await this.driver.get(
      'SELECT weights_blob_id FROM local_models WHERE id = $1',
      [id]
    );
    if (row) {
      await this.driver.run('DELETE FROM blobs WHERE id = $1', [String(row.weights_blob_id)]);
    }
    const res = await this.driver.run('DELETE FROM local_models WHERE id = $1', [id]);
    return res.changes > 0;
  }
}
