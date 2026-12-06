import { Hono } from 'hono';
import { cors } from 'hono/cors';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AnalyzeFrameResult,
  DiffToolChange,
  EventSource,
  HealthStatus,
  NormalizedBox,
  NormalizedPoint,
  SettingsUpdatePayload,
  ToolAction,
  WorkspaceDiffResult,
  WorkspaceScanFrame,
  WorkspaceScanLandmark,
} from '../../shared/types';
import { ToolBuddyDB } from './db';
import { askToolBuddy } from './recall';
import { resolveSnapshotPath } from './storage';
import {
  analyzeWithHuggingFace,
  analyzeWithOllama,
  analyzeWorkspaceScanWithHuggingFace,
  analyzeWorkspaceScanWithOllama,
  compareCheckpointsWithHuggingFace,
  compareCheckpointsWithOllama,
  listLiveHfVisionModels,
  testHuggingFaceConnection,
  testOllamaConnection,
} from './vlm';

export function createApp(dbInstance?: ToolBuddyDB) {
  const db = dbInstance ?? new ToolBuddyDB();
  const app = new Hono();

  app.use('/api/*', cors());

  app.get('/api/health', async (c) => {
    const [settings, tools, zones, events, models, scans, checkpoints] = await Promise.all([
      db.getPublicSettings(),
      db.listTools(),
      db.listZones(),
      db.listEvents(500),
      db.listLocalModels(),
      db.listWorkspaceScans(),
      db.listCheckpoints(200),
    ]);
    const health: HealthStatus = {
      ok: true,
      storageDriver: db.storageDriver,
      providerMode: settings.providerMode,
      hfTokenSet: settings.hfTokenSet,
      toolCount: tools.length,
      zoneCount: zones.length,
      eventCount: events.length,
      localModelCount: models.length,
      scanCount: scans.length,
      checkpointCount: checkpoints.length,
    };
    return c.json(health);
  });

  // ---- SETTINGS ----
  app.get('/api/settings', async (c) => c.json(await db.getPublicSettings()));

  app.put('/api/settings', async (c) => {
    const body = (await c.req.json()) as SettingsUpdatePayload;
    return c.json(await db.updateSettings(body));
  });

  app.get('/api/providers/hf-vision-models', async (c) => {
    const models = await listLiveHfVisionModels();
    return c.json({ models });
  });

  app.post('/api/providers/test-hf', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { hfToken?: string; hfModel?: string };
    const settings = await db.getPublicSettings();
    const token = body.hfToken?.trim() || (await db.getSecretHfToken());
    const model = body.hfModel?.trim() || settings.hfModel;
    const result = await testHuggingFaceConnection(token, model);
    return c.json(result, result.ok ? 200 : 400);
  });

  app.post('/api/providers/test-ollama', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { ollamaUrl?: string };
    const url = body.ollamaUrl?.trim() || (await db.getPublicSettings()).ollamaUrl;
    const result = await testOllamaConnection(url);
    return c.json(result, result.ok ? 200 : 400);
  });

  // ---- PRE-WORK WORKSPACE SCANS ----
  app.get('/api/workspace/scans', async (c) => c.json(await db.listWorkspaceScans()));

  app.post('/api/workspace/scan', async (c) => {
    const body = (await c.req.json()) as {
      title?: string;
      autoCreateZones?: boolean;
      recordInitialTools?: boolean;
      manualSummary?: string;
      frames: Array<{ angleLabel: string; imageDataUrl: string; note?: string }>;
    };

    if (!Array.isArray(body.frames) || body.frames.length === 0) {
      return c.json({ error: 'Capture at least 1 workspace angle frame first.' }, 400);
    }

    const savedFrames: WorkspaceScanFrame[] = [];
    for (let i = 0; i < body.frames.length; i++) {
      const f = body.frames[i];
      const imageUrl = await db.saveImageBlob(f.imageDataUrl, `scan-${i + 1}`);
      savedFrames.push({
        id: `frame_${i + 1}_${Date.now().toString(36)}`,
        angleLabel: f.angleLabel?.trim() || `Angle ${i + 1}`,
        imageUrl,
        note: f.note?.trim() || undefined,
      });
    }

    const settings = await db.getPublicSettings();
    const hfToken = await db.getSecretHfToken();

    let spatialSummary = body.manualSummary?.trim() || '';
    let landmarks: WorkspaceScanLandmark[] = [];
    let initialToolsCount = 0;
    let provider: EventSource = 'manual';
    let vlmWarning: string | undefined;

    const shouldUseHF =
      (settings.providerMode === 'huggingface' || settings.providerMode === 'hybrid') && !!hfToken;
    const shouldUseOllama = settings.providerMode === 'ollama';

    if (shouldUseHF || shouldUseOllama) {
      try {
        const analysis = shouldUseOllama
          ? await analyzeWorkspaceScanWithOllama(
              settings.ollamaUrl,
              settings.ollamaModel,
              body.frames
            )
          : await analyzeWorkspaceScanWithHuggingFace(hfToken, settings.hfModel, body.frames);

        spatialSummary = analysis.spatialSummary;
        landmarks = analysis.landmarks;
        provider = shouldUseOllama ? 'ollama' : 'huggingface';

        if (body.recordInitialTools !== false && analysis.initialTools.length > 0) {
          for (const det of analysis.initialTools) {
            await db.recordSighting({
              toolName: det.toolName,
              action: 'spotted',
              locationDescription: det.locationDescription,
              zoneName: det.zoneName ?? null,
              confidence: det.confidence,
              source: provider,
              snapshotUrl: savedFrames[0]?.imageUrl ?? null,
              bbox: det.bbox ?? null,
              rawSummary: `Initial pre-work scan: ${spatialSummary}`,
            });
            initialToolsCount++;
          }
        }
      } catch (err) {
        vlmWarning = err instanceof Error ? err.message : 'VLM scan failed; saved manual scan.';
      }
    }

    if (!spatialSummary) {
      const angleDescriptions = savedFrames
        .map((f) => `${f.angleLabel}${f.note ? ` (${f.note})` : ''}`)
        .join('; ');
      spatialSummary = `Pre-work workspace scan covering ${savedFrames.length} views: ${angleDescriptions}.`;
    }

    if (landmarks.length === 0) {
      landmarks = savedFrames.map((f) => ({
        name: f.angleLabel,
        description: f.note || `Scanned reference angle (${f.angleLabel})`,
        relativePosition: f.angleLabel,
        suggestedBox: null,
      }));
    }

    // Optionally convert landmarks with suggested boxes into Workspace Zones automatically
    const createdZones = [];
    if (body.autoCreateZones) {
      const existingZones = await db.listZones();
      const existingNames = new Set(existingZones.map((z) => z.name.toLowerCase()));
      for (const lm of landmarks) {
        if (!lm.suggestedBox) continue;
        if (existingNames.has(lm.name.toLowerCase())) continue;
        const b = lm.suggestedBox;
        const polygon: NormalizedPoint[] = [
          { x: b.x, y: b.y },
          { x: Math.min(1, b.x + b.w), y: b.y },
          { x: Math.min(1, b.x + b.w), y: Math.min(1, b.y + b.h) },
          { x: b.x, y: Math.min(1, b.y + b.h) },
        ];
        const created = await db.createZone({
          name: lm.name,
          landmarkNote: lm.description || lm.relativePosition,
          polygon,
        });
        createdZones.push(created);
        existingNames.add(lm.name.toLowerCase());
      }
    }

    const scan = await db.createWorkspaceScan({
      title: body.title?.trim() || `Workspace Scan ${new Date().toLocaleTimeString()}`,
      spatialSummary,
      landmarks,
      frames: savedFrames,
      provider,
    });

    // Automatically record a baseline checkpoint for Git-style Workspace Diff
    if (savedFrames[0]?.imageUrl) {
      await db.createCheckpoint({
        label: `Baseline · ${scan.title}`,
        cameraId: 'primary',
        cameraLabel: savedFrames[0].angleLabel || 'Primary Camera',
        snapshotUrl: savedFrames[0].imageUrl,
        note: 'Auto-created from Pre-Work Workspace Scan',
      });
    }

    return c.json(
      {
        scan,
        createdZones,
        initialToolsCount,
        warning: vlmWarning,
      },
      201
    );
  });

  app.delete('/api/workspace/scans/:id', async (c) => {
    const ok = await db.deleteWorkspaceScan(c.req.param('id'));
    return c.json({ ok }, ok ? 200 : 404);
  });

  // ---- WORKSPACE DIFF CHECKPOINTS (Git-style temporal diff) ----
  app.get('/api/workspace/checkpoints', async (c) => {
    const limit = Number(c.req.query('limit')) || 60;
    return c.json(await db.listCheckpoints(limit));
  });

  app.post('/api/workspace/checkpoints', async (c) => {
    const body = (await c.req.json()) as {
      label?: string;
      cameraId?: string;
      cameraLabel?: string;
      imageDataUrl: string;
      note?: string;
    };
    if (!body.imageDataUrl) {
      return c.json({ error: 'imageDataUrl is required to save a workspace checkpoint.' }, 400);
    }
    const snapshotUrl = await db.saveImageBlob(body.imageDataUrl, 'chk');
    const cp = await db.createCheckpoint({
      label: body.label?.trim() || `Checkpoint ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
      cameraId: body.cameraId || 'primary',
      cameraLabel: body.cameraLabel || 'Main Camera',
      snapshotUrl,
      note: body.note || '',
    });
    return c.json(cp, 201);
  });

  app.delete('/api/workspace/checkpoints/:id', async (c) => {
    const ok = await db.deleteCheckpoint(c.req.param('id'));
    return c.json({ ok }, ok ? 200 : 404);
  });

  app.post('/api/workspace/diff', async (c) => {
    const body = (await c.req.json()) as {
      fromId: string;
      toId: string;
      useVlm?: boolean;
    };
    const [fromCp, toCp] = await Promise.all([
      db.getCheckpoint(body.fromId),
      db.getCheckpoint(body.toId),
    ]);
    if (!fromCp || !toCp) {
      return c.json({ error: 'Both checkpoints must exist to compute a workspace diff.' }, 404);
    }

    // Deterministic Git-style tool ledger diff between the two checkpoints
    const fromMap = new Map(fromCp.toolsSnapshot.map((t) => [t.toolName.toLowerCase(), t]));
    const toMap = new Map(toCp.toolsSnapshot.map((t) => [t.toolName.toLowerCase(), t]));
    const changes: DiffToolChange[] = [];

    for (const [key, toTool] of toMap.entries()) {
      const fromTool = fromMap.get(key);
      if (!fromTool) {
        changes.push({
          type: 'added',
          toolName: toTool.toolName,
          fromLocation: null,
          toLocation: toTool.location,
          fromBox: null,
          toBox: toTool.bbox,
        });
      } else if (fromTool.location.toLowerCase() !== toTool.location.toLowerCase()) {
        changes.push({
          type: 'moved',
          toolName: toTool.toolName,
          fromLocation: fromTool.location,
          toLocation: toTool.location,
          fromBox: fromTool.bbox,
          toBox: toTool.bbox,
        });
      } else {
        changes.push({
          type: 'unchanged',
          toolName: toTool.toolName,
          fromLocation: fromTool.location,
          toLocation: toTool.location,
          fromBox: fromTool.bbox,
          toBox: toTool.bbox,
        });
      }
    }

    for (const [key, fromTool] of fromMap.entries()) {
      if (!toMap.has(key)) {
        changes.push({
          type: 'removed',
          toolName: fromTool.toolName,
          fromLocation: fromTool.location,
          toLocation: null,
          fromBox: fromTool.bbox,
          toBox: null,
        });
      }
    }

    const added = changes.filter((ch) => ch.type === 'added');
    const moved = changes.filter((ch) => ch.type === 'moved');
    const removed = changes.filter((ch) => ch.type === 'removed');

    let summary =
      added.length + moved.length + removed.length === 0
        ? `No tracked tool shifts between #${fromCp.shortHash} and #${toCp.shortHash}. Use Visual Pixel Heatmap or VLM Diff for visual clutter checks.`
        : `Diff #${fromCp.shortHash} → #${toCp.shortHash}: +${added.length} placed out, ~${moved.length} moved, -${removed.length} put away.`;

    let cleanupChecklist: string[] = [
      ...added.map((a) => `Put away ${a.toolName} (currently ${a.toLocation})`),
      ...moved.map((m) => `Return ${m.toolName} from ${m.toLocation} back to ${m.fromLocation}`),
    ];
    let provider: 'huggingface' | 'ollama' | 'local-diff' = 'local-diff';

    if (body.useVlm) {
      const [settings, hfToken, fromBlob, toBlob] = await Promise.all([
        db.getPublicSettings(),
        db.getSecretHfToken(),
        db.getBlob(fromCp.snapshotUrl),
        db.getBlob(toCp.snapshotUrl),
      ]);
      if (fromBlob && toBlob) {
        const fromDataUrl = `data:${fromBlob.contentType};base64,${fromBlob.buffer.toString('base64')}`;
        const toDataUrl = `data:${toBlob.contentType};base64,${toBlob.buffer.toString('base64')}`;
        try {
          if (settings.providerMode === 'ollama') {
            const vlm = await compareCheckpointsWithOllama(
              settings.ollamaUrl,
              settings.ollamaModel,
              fromDataUrl,
              toDataUrl,
              fromCp.label,
              toCp.label
            );
            summary = vlm.summary;
            if (vlm.cleanupChecklist.length > 0) cleanupChecklist = vlm.cleanupChecklist;
            provider = 'ollama';
          } else if (hfToken) {
            const vlm = await compareCheckpointsWithHuggingFace(
              hfToken,
              settings.hfModel,
              fromDataUrl,
              toDataUrl,
              fromCp.label,
              toCp.label
            );
            summary = vlm.summary;
            if (vlm.cleanupChecklist.length > 0) cleanupChecklist = vlm.cleanupChecklist;
            provider = 'huggingface';
          }
        } catch {
          // keep deterministic local diff summary
        }
      }
    }

    const result: WorkspaceDiffResult = {
      fromCheckpoint: fromCp,
      toCheckpoint: toCp,
      changes,
      summary,
      provider,
      cleanupChecklist,
    };
    return c.json(result);
  });

  // ---- WORKSPACE ZONES ----
  app.get('/api/zones', async (c) => c.json(await db.listZones()));

  app.post('/api/zones', async (c) => {
    const body = (await c.req.json()) as {
      name: string;
      landmarkNote?: string;
      color?: string;
      polygon: NormalizedPoint[];
    };
    if (!body.name?.trim() || !Array.isArray(body.polygon) || body.polygon.length < 3) {
      return c.json({ error: 'Zone requires a name and at least 3 polygon points.' }, 400);
    }
    return c.json(await db.createZone(body), 201);
  });

  app.put('/api/zones/:id', async (c) => {
    const body = (await c.req.json()) as {
      name?: string;
      landmarkNote?: string;
      color?: string;
      polygon?: NormalizedPoint[];
    };
    const updated = await db.updateZone(c.req.param('id'), body);
    if (!updated) return c.json({ error: 'Zone not found' }, 404);
    return c.json(updated);
  });

  app.delete('/api/zones/:id', async (c) => {
    const ok = await db.deleteZone(c.req.param('id'));
    return c.json({ ok }, ok ? 200 : 404);
  });

  // ---- TOOLS ----
  app.get('/api/tools', async (c) => c.json(await db.listTools()));

  app.post('/api/tools', async (c) => {
    const body = (await c.req.json()) as {
      name: string;
      aliases?: string[];
      category?: string;
      color?: string;
    };
    if (!body.name?.trim()) {
      return c.json({ error: 'Tool name is required.' }, 400);
    }
    return c.json(await db.createTool(body), 201);
  });

  app.put('/api/tools/:id', async (c) => {
    const body = (await c.req.json()) as {
      name?: string;
      aliases?: string[];
      category?: string;
      color?: string;
    };
    const updated = await db.updateTool(c.req.param('id'), body);
    if (!updated) return c.json({ error: 'Tool not found' }, 404);
    return c.json(updated);
  });

  app.delete('/api/tools/:id', async (c) => {
    const ok = await db.deleteTool(c.req.param('id'));
    return c.json({ ok }, ok ? 200 : 404);
  });

  // ---- EVENTS ----
  app.get('/api/events', async (c) => {
    const limit = Number(c.req.query('limit')) || 60;
    const toolId = c.req.query('toolId') || undefined;
    return c.json(await db.listEvents(limit, toolId));
  });

  app.post('/api/events', async (c) => {
    const body = (await c.req.json()) as {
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
    };

    if (!body.toolName?.trim()) {
      return c.json({ error: 'toolName is required' }, 400);
    }

    const snapshotUrl = body.imageDataUrl ? await db.saveImageBlob(body.imageDataUrl, 'evt') : null;
    const cropUrl = body.cropDataUrl ? await db.saveImageBlob(body.cropDataUrl, 'crop') : null;

    const event = await db.recordSighting({
      toolName: body.toolName,
      action: body.action || 'placed',
      locationDescription: body.locationDescription ?? '',
      zoneId: body.zoneId ?? null,
      zoneName: body.zoneName ?? null,
      confidence: body.confidence ?? 0.85,
      source: body.source ?? 'local-trained',
      snapshotUrl,
      cropUrl,
      bbox: body.bbox ?? null,
      rawSummary: body.rawSummary ?? null,
    });

    return c.json(event, 201);
  });

  app.delete('/api/events/:id', async (c) => {
    const ok = await db.deleteEvent(c.req.param('id'));
    return c.json({ ok }, ok ? 200 : 404);
  });

  app.delete('/api/events', async (c) => {
    await db.clearEvents();
    return c.json({ ok: true });
  });

  // ---- VISION ANALYSIS (HF / OLLAMA) ----
  app.post('/api/vision/analyze', async (c) => {
    const started = Date.now();
    const body = (await c.req.json()) as {
      imageDataUrl: string;
      providerOverride?: 'huggingface' | 'ollama';
      changeBbox?: NormalizedBox | null;
      cameraLabel?: string;
      userNote?: string;
    };

    if (!body.imageDataUrl) {
      return c.json({ error: 'imageDataUrl is required' }, 400);
    }

    const [settings, hfToken, latestScan, zones, tools] = await Promise.all([
      db.getPublicSettings(),
      db.getSecretHfToken(),
      db.getLatestWorkspaceScan(),
      db.listZones(),
      db.listTools(),
    ]);

    const provider =
      body.providerOverride ??
      (settings.providerMode === 'ollama' ? 'ollama' : 'huggingface');

    const snapshotUrl = await db.saveImageBlob(body.imageDataUrl, 'watch');
    const vlmInput = {
      imageDataUrl: body.imageDataUrl,
      workspaceContext: settings.workspaceContext,
      latestScan,
      zones,
      tools,
      changeBbox: body.changeBbox ?? null,
      cameraLabel: body.cameraLabel,
      userNote: body.userNote,
    };

    try {
      const output =
        provider === 'ollama'
          ? await analyzeWithOllama(settings.ollamaUrl, settings.ollamaModel, vlmInput)
          : await analyzeWithHuggingFace(hfToken, settings.hfModel, vlmInput);

      const createdEvents = [];
      for (const det of output.detections) {
        createdEvents.push(
          await db.recordSighting({
            toolName: det.toolName,
            action: det.action,
            locationDescription: det.locationDescription,
            zoneName: det.zoneName ?? null,
            confidence: det.confidence,
            source: provider,
            snapshotUrl,
            bbox: det.bbox ?? body.changeBbox ?? null,
            rawSummary: output.summary,
          })
        );
      }

      const response: AnalyzeFrameResult = {
        summary: output.summary,
        provider,
        detections: output.detections,
        events: createdEvents,
        snapshotUrl,
        latencyMs: Date.now() - started,
      };
      return c.json(response);
    } catch (err) {
      return c.json(
        {
          error: err instanceof Error ? err.message : 'Vision analysis failed',
          snapshotUrl,
        },
        502
      );
    }
  });

  // ---- RECALL Q&A ----
  app.post('/api/recall/ask', async (c) => {
    const body = (await c.req.json()) as { question: string; liveImageDataUrl?: string };
    if (!body.question?.trim()) {
      return c.json({ error: 'Question cannot be empty.' }, 400);
    }
    return c.json(await askToolBuddy(db, body.question.trim(), body.liveImageDataUrl ?? null));
  });

  // ---- TRAINING SAMPLES ----
  app.get('/api/training/samples', async (c) => {
    const kind = c.req.query('kind') as 'tool' | 'zone' | undefined;
    const targetId = c.req.query('targetId') || undefined;
    return c.json(await db.listTrainingSamples(kind, targetId));
  });

  app.post('/api/training/samples', async (c) => {
    const body = (await c.req.json()) as {
      kind: 'tool' | 'zone';
      targetId: string;
      targetName: string;
      imageDataUrl: string;
      bbox?: NormalizedBox | null;
    };
    if (!body.kind || !body.targetId || !body.targetName || !body.imageDataUrl) {
      return c.json({ error: 'Missing required training sample fields.' }, 400);
    }
    const imageUrl = await db.saveImageBlob(body.imageDataUrl, `train-${body.kind}`);
    const sample = await db.addTrainingSample({
      kind: body.kind,
      targetId: body.targetId,
      targetName: body.targetName,
      imageUrl,
      bbox: body.bbox ?? null,
    });
    return c.json(sample, 201);
  });

  app.delete('/api/training/samples/:id', async (c) => {
    const ok = await db.deleteTrainingSample(c.req.param('id'));
    return c.json({ ok }, ok ? 200 : 404);
  });

  app.get('/api/training/export', async (c) => {
    const [samples, events, scans] = await Promise.all([
      db.listTrainingSamples(),
      db.listEvents(200),
      db.listWorkspaceScans(),
    ]);
    const lines: string[] = [];

    for (const scan of scans) {
      for (const frame of scan.frames) {
        lines.push(
          JSON.stringify({
            image: frame.imageUrl,
            kind: 'workspace_scan',
            angle: frame.angleLabel,
            spatialSummary: scan.spatialSummary,
            landmarks: scan.landmarks,
          })
        );
      }
    }

    for (const s of samples) {
      lines.push(
        JSON.stringify({
          image: s.imageUrl,
          kind: s.kind,
          label: s.targetName,
          bbox: s.bbox,
          messages: [
            {
              role: 'user',
              content:
                s.kind === 'tool'
                  ? 'Identify the workshop tool in this image crop.'
                  : 'Identify which workspace zone or landmark is shown in this image.',
            },
            {
              role: 'assistant',
              content: JSON.stringify({
                kind: s.kind,
                name: s.targetName,
                bbox: s.bbox,
              }),
            },
          ],
        })
      );
    }

    for (const e of events) {
      if (!e.snapshotUrl) continue;
      lines.push(
        JSON.stringify({
          image: e.snapshotUrl,
          kind: 'sighting',
          messages: [
            {
              role: 'user',
              content: 'Identify visible tools and describe where each tool was placed.',
            },
            {
              role: 'assistant',
              content: JSON.stringify({
                detections: [
                  {
                    toolName: e.toolName,
                    action: e.action,
                    locationDescription: e.locationDescription,
                    zoneName: e.zoneName,
                    bbox: e.bbox,
                  },
                ],
              }),
            },
          ],
        })
      );
    }

    return new Response(lines.join('\n'), {
      headers: {
        'Content-Type': 'application/jsonl; charset=utf-8',
        'Content-Disposition': 'attachment; filename="tool-buddy-vlm-dataset.jsonl"',
      },
    });
  });

  // ---- LOCAL TRAINED MODELS ----
  app.get('/api/models/local', async (c) => {
    const models = (await db.listLocalModels()).map(({ weightsBlobId: _wb, ...meta }) => meta);
    return c.json(models);
  });

  app.post('/api/models/local', async (c) => {
    const body = (await c.req.json()) as {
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
    };

    if (!body.name || !body.weightsPayload || !Array.isArray(body.classes)) {
      return c.json({ error: 'Invalid model payload.' }, 400);
    }

    const weightsBlobId = await db.saveJsonBlob(body.weightsPayload, 'model');
    const saved = await db.saveLocalModel({
      name: body.name,
      backbone: body.backbone,
      embeddingDim: body.embeddingDim,
      classes: body.classes,
      sampleCount: body.sampleCount,
      epochs: body.epochs,
      finalAccuracy: body.finalAccuracy,
      finalLoss: body.finalLoss,
      valAccuracy: body.valAccuracy,
      history: body.history,
      weightsBlobId,
    });

    return c.json(saved, 201);
  });

  app.get('/api/models/local/:id/weights', async (c) => {
    const model = (await db.listLocalModels()).find((m) => m.id === c.req.param('id'));
    if (!model) return c.json({ error: 'Model not found' }, 404);
    const blob = await db.getBlob(model.weightsBlobId);
    if (!blob) return c.json({ error: 'Model weights blob missing' }, 404);
    const { weightsBlobId: _wb, ...meta } = model;
    return c.json({ metadata: meta, weightsPayload: JSON.parse(blob.buffer.toString('utf8')) });
  });

  app.delete('/api/models/local/:id', async (c) => {
    const ok = await db.deleteLocalModel(c.req.param('id'));
    return c.json({ ok }, ok ? 200 : 404);
  });

  // ---- PHONE / IP CAMERA PROXY (Enables DroidCam & IP Webcam without browser CORS canvas taint) ----
  app.get('/api/camera/proxy', async (c) => {
    const rawUrl = c.req.query('url')?.trim();
    if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) {
      return c.json({ error: 'Valid http:// or https:// camera URL required.' }, 400);
    }
    try {
      const upstream = await fetch(rawUrl);
      if (!upstream.ok || !upstream.body) {
        return c.json({ error: `Camera stream responded with HTTP ${upstream.status}` }, 502);
      }
      const contentType = upstream.headers.get('content-type') || 'image/jpeg';
      return new Response(upstream.body, {
        headers: {
          'Content-Type': contentType,
          'Cache-Control': 'no-store',
          'Access-Control-Allow-Origin': '*',
        },
      });
    } catch (err) {
      return c.json(
        { error: `Could not reach camera at ${rawUrl}: ${err instanceof Error ? err.message : 'offline'}` },
        502
      );
    }
  });

  // ---- DB-BACKED SNAPSHOT SERVING (with disk fallback) ----
  app.get('/snapshots/:filename', async (c) => {
    const filename = c.req.param('filename');
    const blob = await db.getBlob(filename);
    if (blob) {
      return new Response(new Uint8Array(blob.buffer), {
        headers: {
          'Content-Type': blob.contentType,
          'Cache-Control': 'public, max-age=31536000, immutable',
        },
      });
    }
    const resolved = resolveSnapshotPath(filename);
    if (!resolved) return c.text('Not found', 404);
    const ext = path.extname(resolved).toLowerCase();
    const contentType =
      ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
    return new Response(Bun.file(resolved), {
      headers: {
        'Content-Type': contentType,
        'Cache-Control': 'public, max-age=31536000, immutable',
      },
    });
  });

  // ---- PRODUCTION FRONTEND SPA SERVING ----
  const distDir = path.resolve(import.meta.dir, '../../dist');
  if (fs.existsSync(distDir)) {
    app.get('*', (c) => {
      const reqPath = c.req.path === '/' ? '/index.html' : c.req.path;
      const safePath = path.join(distDir, path.normalize(reqPath).replace(/^(\.\.[/\\])+/, ''));
      if (fs.existsSync(safePath) && fs.statSync(safePath).isFile()) {
        return new Response(Bun.file(safePath));
      }
      return new Response(Bun.file(path.join(distDir, 'index.html')));
    });
  }

  return app;
}

if (import.meta.main) {
  const port = Number(process.env.PORT) || 3001;
  const app = createApp();
  console.log(
    `[Tool Buddy API] listening on http://localhost:${port} (${
      process.env.DATABASE_URL ? 'PostgreSQL' : 'SQLite'
    })`
  );
  Bun.serve({
    port,
    fetch: app.fetch,
  });
}
