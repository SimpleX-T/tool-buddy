import type { NormalizedBox, NormalizedPoint, WorkspaceZone } from '@shared/types';

export function captureElementToDataUrl(
  source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement,
  maxWidth = 960,
  quality = 0.84
): string | null {
  const srcW =
    source instanceof HTMLVideoElement
      ? source.videoWidth
      : source instanceof HTMLImageElement
        ? source.naturalWidth
        : source.width;
  const srcH =
    source instanceof HTMLVideoElement
      ? source.videoHeight
      : source instanceof HTMLImageElement
        ? source.naturalHeight
        : source.height;

  if (!srcW || !srcH) return null;

  const scale = srcW > maxWidth ? maxWidth / srcW : 1;
  const w = Math.round(srcW * scale);
  const h = Math.round(srcH * scale);

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(source, 0, 0, w, h);
  return canvas.toDataURL('image/jpeg', quality);
}

export function cropElementToDataUrl(
  source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement,
  bbox: NormalizedBox,
  outputSize = 256
): string | null {
  const srcW =
    source instanceof HTMLVideoElement
      ? source.videoWidth
      : source instanceof HTMLImageElement
        ? source.naturalWidth
        : source.width;
  const srcH =
    source instanceof HTMLVideoElement
      ? source.videoHeight
      : source instanceof HTMLImageElement
        ? source.naturalHeight
        : source.height;
  if (!srcW || !srcH) return null;

  const sx = Math.max(0, Math.floor(bbox.x * srcW));
  const sy = Math.max(0, Math.floor(bbox.y * srcH));
  const sw = Math.max(8, Math.min(srcW - sx, Math.floor(bbox.w * srcW)));
  const sh = Math.max(8, Math.min(srcH - sy, Math.floor(bbox.h * srcH)));

  const canvas = document.createElement('canvas');
  canvas.width = outputSize;
  canvas.height = outputSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, outputSize, outputSize);
  return canvas.toDataURL('image/jpeg', 0.88);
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

export function resolveZoneForBox(
  bbox: NormalizedBox | null | undefined,
  zones: WorkspaceZone[]
): WorkspaceZone | null {
  if (!bbox) return null;
  const center: NormalizedPoint = {
    x: bbox.x + bbox.w / 2,
    y: bbox.y + bbox.h / 2,
  };
  for (const zone of zones) {
    if (pointInPolygon(center, zone.polygon)) return zone;
  }
  return null;
}

export interface MotionTickResult {
  motionScore: number; // 0..100
  state: 'idle' | 'moving' | 'settled';
  settledEvent: boolean;
  changeBbox: NormalizedBox | null;
}

/**
 * Watches a video stream at low resolution (160x90) to detect when the user
 * moves into the workspace, places or grabs a tool, and then pulls their hand away.
 * Comparing the pre-motion reference frame against the post-settle frame isolates
 * the exact normalized bounding box of the newly placed / changed object!
 */
export class MotionSettleDetector {
  private readonly w = 160;
  private readonly h = 90;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private prevGray: Uint8ClampedArray | null = null;
  private baselineGray: Uint8ClampedArray | null = null;
  private isMoving = false;
  private motionEndedAt = 0;

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.w;
    this.canvas.height = this.h;
    const ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas 2D unavailable');
    this.ctx = ctx;
  }

  public resetBaseline() {
    this.baselineGray = null;
    this.prevGray = null;
    this.isMoving = false;
    this.motionEndedAt = 0;
  }

  public setBaselineFromElement(source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement) {
    this.ctx.drawImage(source, 0, 0, this.w, this.h);
    const img = this.ctx.getImageData(0, 0, this.w, this.h).data;
    this.baselineGray = this.toGrayscale(img);
    this.prevGray = new Uint8ClampedArray(this.baselineGray);
  }

  private toGrayscale(rgba: Uint8ClampedArray): Uint8ClampedArray {
    const gray = new Uint8ClampedArray(this.w * this.h);
    for (let i = 0, p = 0; i < rgba.length; i += 4, p++) {
      gray[p] = (rgba[i] * 77 + rgba[i + 1] * 150 + rgba[i + 2] * 29) >> 8;
    }
    return gray;
  }

  private computeChangeBbox(ref: Uint8ClampedArray, curr: Uint8ClampedArray): NormalizedBox | null {
    const pixelThreshold = 26;
    let minX = this.w;
    let minY = this.h;
    let maxX = 0;
    let maxY = 0;
    let changedCount = 0;

    for (let y = 0; y < this.h; y++) {
      const rowOffset = y * this.w;
      for (let x = 0; x < this.w; x++) {
        const diff = Math.abs(curr[rowOffset + x] - ref[rowOffset + x]);
        if (diff > pixelThreshold) {
          changedCount++;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }

    if (changedCount < 22 || maxX <= minX || maxY <= minY) return null;

    // Pad slightly so the full tool is framed nicely
    const padX = 8;
    const padY = 6;
    const bx = Math.max(0, minX - padX) / this.w;
    const by = Math.max(0, minY - padY) / this.h;
    const bw = Math.min(1 - bx, (maxX - minX + padX * 2) / this.w);
    const bh = Math.min(1 - by, (maxY - minY + padY * 2) / this.h);

    return {
      x: Number(bx.toFixed(3)),
      y: Number(by.toFixed(3)),
      w: Number(Math.max(0.08, bw).toFixed(3)),
      h: Number(Math.max(0.08, bh).toFixed(3)),
    };
  }

  public tick(
    video: HTMLVideoElement,
    motionThreshold = 16,
    settleDelayMs = 1400
  ): MotionTickResult {
    if (!video.videoWidth || !video.videoHeight) {
      return { motionScore: 0, state: 'idle', settledEvent: false, changeBbox: null };
    }

    this.ctx.drawImage(video, 0, 0, this.w, this.h);
    const img = this.ctx.getImageData(0, 0, this.w, this.h).data;
    const curr = this.toGrayscale(img);

    if (!this.prevGray || !this.baselineGray) {
      this.prevGray = curr;
      this.baselineGray = new Uint8ClampedArray(curr);
      return { motionScore: 0, state: 'idle', settledEvent: false, changeBbox: null };
    }

    let diffSum = 0;
    for (let i = 0; i < curr.length; i++) {
      const d = Math.abs(curr[i] - this.prevGray[i]);
      if (d > 14) diffSum += d;
    }
    const motionScore = Math.min(100, Math.round((diffSum / curr.length) * 3.2));
    this.prevGray = curr;

    const now = Date.now();
    if (motionScore >= motionThreshold) {
      this.isMoving = true;
      this.motionEndedAt = 0;
      return { motionScore, state: 'moving', settledEvent: false, changeBbox: null };
    }

    if (this.isMoving) {
      if (this.motionEndedAt === 0) {
        this.motionEndedAt = now;
      }
      if (now - this.motionEndedAt >= settleDelayMs) {
        const changeBbox = this.computeChangeBbox(this.baselineGray, curr);
        this.baselineGray = new Uint8ClampedArray(curr);
        this.isMoving = false;
        this.motionEndedAt = 0;
        return { motionScore, state: 'settled', settledEvent: true, changeBbox };
      }
      return { motionScore, state: 'moving', settledEvent: false, changeBbox: null };
    }

    return { motionScore, state: 'idle', settledEvent: false, changeBbox: null };
  }
}

export interface PixelDiffOutput {
  overlayDataUrl: string;
  changePercent: number;
  changedRegions: NormalizedBox[];
}

/**
 * Computes a Git-style visual pixel diff between two workspace checkpoints.
 * Unchanged background pixels are muted in grayscale while changed objects
 * glow in vivid chartreuse/emerald so moved or newly scattered tools pop immediately.
 */
export async function computePixelDiffOverlay(
  beforeUrl: string,
  afterUrl: string,
  sensitivity = 28
): Promise<PixelDiffOutput> {
  const load = (src: string) =>
    new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Could not load checkpoint image'));
      img.src = src;
    });

  const [imgA, imgB] = await Promise.all([load(beforeUrl), load(afterUrl)]);
  const w = 640;
  const h = 360;

  const cA = document.createElement('canvas');
  cA.width = w;
  cA.height = h;
  const ctxA = cA.getContext('2d', { willReadFrequently: true })!;
  ctxA.drawImage(imgA, 0, 0, w, h);

  const cB = document.createElement('canvas');
  cB.width = w;
  cB.height = h;
  const ctxB = cB.getContext('2d', { willReadFrequently: true })!;
  ctxB.drawImage(imgB, 0, 0, w, h);

  const dA = ctxA.getImageData(0, 0, w, h).data;
  const dB = ctxB.getImageData(0, 0, w, h).data;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = w;
  outCanvas.height = h;
  const outCtx = outCanvas.getContext('2d')!;
  const outImg = outCtx.createImageData(w, h);
  const out = outImg.data;

  // Divide into 16x9 coarse grid to extract localized bounding boxes of changed clusters
  const cols = 16;
  const rows = 9;
  const cellCounts = new Uint32Array(cols * rows);
  const cellW = w / cols;
  const cellH = h / rows;

  let changedPixels = 0;
  const totalPixels = w * h;

  for (let y = 0; y < h; y++) {
    const gy = Math.min(rows - 1, Math.floor(y / cellH));
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const dr = Math.abs(dB[idx] - dA[idx]);
      const dg = Math.abs(dB[idx + 1] - dA[idx + 1]);
      const db = Math.abs(dB[idx + 2] - dA[idx + 2]);
      const delta = (dr + dg + db) / 3;

      if (delta > sensitivity) {
        changedPixels++;
        const gx = Math.min(cols - 1, Math.floor(x / cellW));
        cellCounts[gy * cols + gx]++;

        // Highlight changed pixels by blending live "after" color with electric lime/emerald
        const intensity = Math.min(1, (delta - sensitivity) / 70);
        out[idx] = Math.round(dB[idx] * (1 - intensity * 0.55) + 216 * intensity * 0.55);
        out[idx + 1] = Math.round(dB[idx + 1] * (1 - intensity * 0.55) + 247 * intensity * 0.55);
        out[idx + 2] = Math.round(dB[idx + 2] * (1 - intensity * 0.55) + 56 * intensity * 0.55);
        out[idx + 3] = 255;
      } else {
        // Mute unchanged areas to soft charcoal-tinted grayscale so diffs pop
        const lum = Math.round((dB[idx] * 0.3 + dB[idx + 1] * 0.59 + dB[idx + 2] * 0.11) * 0.55);
        out[idx] = lum;
        out[idx + 1] = lum;
        out[idx + 2] = lum;
        out[idx + 3] = 255;
      }
    }
  }

  outCtx.putImageData(outImg, 0, 0);

  // Connected-component merge of active coarse cells into clean changed regions
  const active = new Uint8Array(cols * rows);
  const minCellPixels = (cellW * cellH) * 0.12;
  for (let i = 0; i < cellCounts.length; i++) {
    if (cellCounts[i] >= minCellPixels) active[i] = 1;
  }

  const visited = new Uint8Array(cols * rows);
  const changedRegions: NormalizedBox[] = [];

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const start = r * cols + c;
      if (!active[start] || visited[start]) continue;
      const queue = [start];
      visited[start] = 1;
      let minC = c;
      let maxC = c;
      let minR = r;
      let maxR = r;

      while (queue.length > 0) {
        const cur = queue.pop()!;
        const cr = Math.floor(cur / cols);
        const cc = cur % cols;
        if (cc < minC) minC = cc;
        if (cc > maxC) maxC = cc;
        if (cr < minR) minR = cr;
        if (cr > maxR) maxR = cr;

        for (const [dr, dc] of [
          [-1, 0],
          [1, 0],
          [0, -1],
          [0, 1],
        ]) {
          const nr = cr + dr;
          const nc = cc + dc;
          if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
          const nIdx = nr * cols + nc;
          if (active[nIdx] && !visited[nIdx]) {
            visited[nIdx] = 1;
            queue.push(nIdx);
          }
        }
      }

      changedRegions.push({
        x: Number((minC / cols).toFixed(3)),
        y: Number((minR / rows).toFixed(3)),
        w: Number(((maxC - minC + 1) / cols).toFixed(3)),
        h: Number(((maxR - minR + 1) / rows).toFixed(3)),
      });
    }
  }

  return {
    overlayDataUrl: outCanvas.toDataURL('image/jpeg', 0.88),
    changePercent: Number(((changedPixels / totalPixels) * 100).toFixed(1)),
    changedRegions: changedRegions.slice(0, 6),
  };
}
