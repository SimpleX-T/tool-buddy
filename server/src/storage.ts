import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ROOT_DIR = path.resolve(import.meta.dir, '../..');
export const DATA_DIR = path.join(ROOT_DIR, 'data');
export const SNAPSHOTS_DIR = path.join(DATA_DIR, 'snapshots');
export const MODELS_DIR = path.join(DATA_DIR, 'models');

export function ensureStorageDirs() {
  fs.mkdirSync(SNAPSHOTS_DIR, { recursive: true });
  fs.mkdirSync(MODELS_DIR, { recursive: true });
}

export function saveBase64Image(dataUrl: string, prefix = 'snap'): string {
  ensureStorageDirs();
  const match = dataUrl.match(/^data:image\/(jpeg|jpg|png|webp);base64,(.+)$/i);
  let ext = 'jpg';
  let base64Payload = dataUrl;

  if (match) {
    ext = match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase();
    base64Payload = match[2];
  } else if (dataUrl.includes(',')) {
    base64Payload = dataUrl.split(',')[1];
  }

  const buffer = Buffer.from(base64Payload, 'base64');
  const filename = `${prefix}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${ext}`;
  const fullPath = path.join(SNAPSHOTS_DIR, filename);
  fs.writeFileSync(fullPath, buffer);
  return `/snapshots/${filename}`;
}

export function deleteSnapshotByUrl(url: string | null | undefined) {
  if (!url || !url.startsWith('/snapshots/')) return;
  const base = path.basename(url);
  const fullPath = path.join(SNAPSHOTS_DIR, base);
  if (fs.existsSync(fullPath)) {
    try {
      fs.unlinkSync(fullPath);
    } catch {
      // ignore cleanup failures
    }
  }
}

export function resolveSnapshotPath(filename: string): string | null {
  const safeName = path.basename(filename);
  const fullPath = path.join(SNAPSHOTS_DIR, safeName);
  if (!fullPath.startsWith(SNAPSHOTS_DIR) || !fs.existsSync(fullPath)) {
    return null;
  }
  return fullPath;
}

export function saveModelWeights(modelId: string, payload: unknown): string {
  ensureStorageDirs();
  const safeId = modelId.replace(/[^a-zA-Z0-9_-]/g, '');
  const filename = `model-${safeId}.json`;
  const fullPath = path.join(MODELS_DIR, filename);
  fs.writeFileSync(fullPath, JSON.stringify(payload));
  return filename;
}

export function readModelWeights(filename: string): unknown | null {
  const safeName = path.basename(filename);
  const fullPath = path.join(MODELS_DIR, safeName);
  if (!fullPath.startsWith(MODELS_DIR) || !fs.existsSync(fullPath)) {
    return null;
  }
  return JSON.parse(fs.readFileSync(fullPath, 'utf8'));
}

export function deleteModelWeights(filename: string) {
  const safeName = path.basename(filename);
  const fullPath = path.join(MODELS_DIR, safeName);
  if (fullPath.startsWith(MODELS_DIR) && fs.existsSync(fullPath)) {
    try {
      fs.unlinkSync(fullPath);
    } catch {
      // ignore cleanup failures
    }
  }
}

export function stripDataUrlPrefix(dataUrl: string): { mimeType: string; base64: string } {
  const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/i);
  if (match) {
    return { mimeType: match[1], base64: match[2] };
  }
  return { mimeType: 'image/jpeg', base64: dataUrl };
}
