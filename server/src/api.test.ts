import { describe, expect, it, afterAll } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ToolBuddyDB } from './db';
import { createApp } from './index';

const tmpDbPath = path.join(os.tmpdir(), `tool-buddy-test-${Date.now()}.db`);
const db = new ToolBuddyDB({ dbPath: tmpDbPath });
const app = createApp(db);

// 1x1 transparent PNG base64
const TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

afterAll(async () => {
  await db.close();
  for (const suffix of ['', '-wal', '-shm']) {
    if (fs.existsSync(tmpDbPath + suffix)) fs.unlinkSync(tmpDbPath + suffix);
  }
});

describe('Tool Buddy Backend API', () => {
  it('returns health with sqlite driver by default', async () => {
    const res = await app.request('/api/health');
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.ok).toBe(true);
    expect(data.storageDriver).toBe('sqlite');
  });

  it('creates a workspace scan, stores frame blobs, and serves snapshots from DB', async () => {
    const res = await app.request('/api/workspace/scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Morning Bench Scan',
        manualSummary: 'Main workbench center; brown table beside the door on the right.',
        frames: [
          { angleLabel: 'Center Workbench', imageDataUrl: TINY_PNG, note: 'Soldering mat' },
          { angleLabel: 'Brown table beside the door', imageDataUrl: TINY_PNG, note: 'Near entrance' },
        ],
      }),
    });
    expect(res.status).toBe(201);
    const payload = await res.json();
    expect(payload.scan.frames.length).toBe(2);
    expect(payload.scan.spatialSummary).toContain('brown table beside the door');

    // Verify snapshot served directly from DB blobs table
    const snapRes = await app.request(payload.scan.frames[0].imageUrl);
    expect(snapRes.status).toBe(200);
    expect(snapRes.headers.get('content-type')).toContain('image/png');
  });

  it('creates a workspace zone, logs a tool sighting, and answers recall locally', async () => {
    const zoneRes = await app.request('/api/zones', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Brown table beside the door',
        landmarkNote: 'wooden table right of entrance',
        polygon: [
          { x: 0.6, y: 0.4 },
          { x: 0.95, y: 0.4 },
          { x: 0.95, y: 0.9 },
          { x: 0.6, y: 0.9 },
        ],
      }),
    });
    expect(zoneRes.status).toBe(201);

    const evtRes = await app.request('/api/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        toolName: 'Tweezers',
        action: 'placed',
        locationDescription: 'beside the brown table beside the door',
        confidence: 0.92,
        source: 'local-trained',
        imageDataUrl: TINY_PNG,
        bbox: { x: 0.7, y: 0.55, w: 0.1, h: 0.08 },
      }),
    });
    expect(evtRes.status).toBe(201);
    const evt = await evtRes.json();
    expect(evt.zoneName).toBe('Brown table beside the door');

    const askRes = await app.request('/api/recall/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'Where did I put my tweezers?' }),
    });
    expect(askRes.status).toBe(200);
    const answer = await askRes.json();
    expect(answer.answer.toLowerCase()).toContain('tweezers');
    expect(answer.answer.toLowerCase()).toContain('brown table beside the door');
    expect(answer.matchedEvents.length).toBeGreaterThan(0);
  });

  it('persists training samples and local model weights in DB blobs', async () => {
    const toolRes = await app.request('/api/tools', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Soldering Iron', aliases: ['iron'] }),
    });
    const tool = await toolRes.json();

    const sampleRes = await app.request('/api/training/samples', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'tool',
        targetId: tool.id,
        targetName: tool.name,
        imageDataUrl: TINY_PNG,
      }),
    });
    expect(sampleRes.status).toBe(201);

    const modelRes = await app.request('/api/models/local', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Bench Classifier v1',
        backbone: 'mobilenet_v2',
        embeddingDim: 1024,
        classes: [{ id: tool.id, name: tool.name, kind: 'tool', sampleCount: 1 }],
        sampleCount: 1,
        epochs: 12,
        finalAccuracy: 0.96,
        finalLoss: 0.11,
        valAccuracy: 0.92,
        history: [{ epoch: 1, loss: 0.6, accuracy: 0.7 }],
        weightsPayload: { modelTopology: {}, weightSpecs: [], weightDataBase64: 'AAAA' },
      }),
    });
    expect(modelRes.status).toBe(201);
    const saved = await modelRes.json();

    const weightsRes = await app.request(`/api/models/local/${saved.id}/weights`);
    expect(weightsRes.status).toBe(200);
    const weightsBody = await weightsRes.json();
    expect(weightsBody.weightsPayload.weightDataBase64).toBe('AAAA');
  });

  it('creates workspace checkpoints and computes git-style tool diffs between intervals', async () => {
    const cp1Res = await app.request('/api/workspace/checkpoints', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        label: '10:00 Clean Bench',
        cameraLabel: 'Cam 1 Overhead',
        imageDataUrl: TINY_PNG,
      }),
    });
    expect(cp1Res.status).toBe(201);
    const cp1 = await cp1Res.json();

    // Move Tweezers & place Multimeter
    await app.request('/api/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        toolName: 'Tweezers',
        action: 'placed',
        locationDescription: 'on the cutting mat',
        source: 'manual',
      }),
    });
    await app.request('/api/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        toolName: 'Multimeter',
        action: 'placed',
        locationDescription: 'left corner shelf',
        source: 'manual',
      }),
    });

    const cp2Res = await app.request('/api/workspace/checkpoints', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        label: '10:30 Mid-Work',
        cameraLabel: 'Cam 1 Overhead',
        imageDataUrl: TINY_PNG,
      }),
    });
    expect(cp2Res.status).toBe(201);
    const cp2 = await cp2Res.json();

    const diffRes = await app.request('/api/workspace/diff', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fromId: cp1.id, toId: cp2.id }),
    });
    expect(diffRes.status).toBe(200);
    const diff = await diffRes.json();
    expect(diff.changes.some((c: { toolName: string; type: string }) => c.toolName === 'Multimeter' && c.type === 'added')).toBe(true);
    expect(diff.changes.some((c: { toolName: string; type: string }) => c.toolName === 'Tweezers' && c.type === 'moved')).toBe(true);
    expect(diff.cleanupChecklist.length).toBeGreaterThanOrEqual(2);
  });
});
