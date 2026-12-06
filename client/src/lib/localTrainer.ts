import * as tf from '@tensorflow/tfjs';
import * as mobilenet from '@tensorflow-models/mobilenet';
import type {
  LocalModelMetadata,
  TrainedClassInfo,
  TrainingHistoryPoint,
  TrainingSample,
} from '@shared/types';

export type BackboneType = 'mobilenet_v2' | 'offline_patch_hog';

export interface LocalPrediction {
  classId: string;
  name: string;
  kind: 'tool' | 'zone';
  confidence: number;
}

export interface SerializedWeightsPayload {
  modelTopology: unknown;
  weightSpecs: tf.io.WeightsManifestEntry[];
  weightDataBase64: string;
}

export interface TrainProgressUpdate {
  stage: 'loading_backbone' | 'extracting_features' | 'training' | 'saving' | 'done';
  message: string;
  progress: number; // 0..100
  epoch?: number;
  totalEpochs?: number;
  historyPoint?: TrainingHistoryPoint;
}

let cachedMobileNet: mobilenet.MobileNet | null = null;
let mobileNetLoadFailed = false;

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

/**
 * Pure zero-download 256-dim visual descriptor (4x4 spatial RGB histograms + gradient orientations)
 * used as an instant air-gapped fallback if MobileNet CDN is unreachable.
 */
function extractOfflinePatchHog(source: HTMLImageElement | HTMLCanvasElement | HTMLVideoElement): number[] {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return new Array(256).fill(0);
  ctx.drawImage(source, 0, 0, size, size);
  const data = ctx.getImageData(0, 0, size, size).data;

  // 4x4 grid => 16 cells, each with 16 bins (9 color stats + 7 edge orientation/strength features) = 256 dims
  const grid = 4;
  const cellSize = size / grid;
  const features: number[] = [];

  for (let gy = 0; gy < grid; gy++) {
    for (let gx = 0; gx < grid; gx++) {
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let rSq = 0;
      let gSq = 0;
      let bSq = 0;
      const lumHist = [0, 0, 0];
      const edgeBins = [0, 0, 0, 0, 0, 0, 0];
      let count = 0;

      for (let y = gy * cellSize; y < (gy + 1) * cellSize; y++) {
        for (let x = gx * cellSize; x < (gx + 1) * cellSize; x++) {
          const idx = (y * size + x) * 4;
          const r = data[idx] / 255;
          const g = data[idx + 1] / 255;
          const b = data[idx + 2] / 255;
          rSum += r;
          gSum += g;
          bSum += b;
          rSq += r * r;
          gSq += g * g;
          bSq += b * b;

          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          lumHist[Math.min(2, Math.floor(lum * 3))] += 1;

          if (x + 1 < size && y + 1 < size) {
            const idxR = (y * size + (x + 1)) * 4;
            const idxD = ((y + 1) * size + x) * 4;
            const lumR = (0.299 * data[idxR] + 0.587 * data[idxR + 1] + 0.114 * data[idxR + 2]) / 255;
            const lumD = (0.299 * data[idxD] + 0.587 * data[idxD + 1] + 0.114 * data[idxD + 2]) / 255;
            const gxVal = lumR - lum;
            const gyVal = lumD - lum;
            const mag = Math.hypot(gxVal, gyVal);
            const ang = (Math.atan2(gyVal, gxVal) + Math.PI) / (2 * Math.PI); // 0..1
            const bin = Math.min(5, Math.floor(ang * 6));
            edgeBins[bin] += mag;
            edgeBins[6] += mag;
          }
          count++;
        }
      }

      const inv = 1 / Math.max(1, count);
      const rMean = rSum * inv;
      const gMean = gSum * inv;
      const bMean = bSum * inv;
      features.push(
        rMean,
        gMean,
        bMean,
        Math.sqrt(Math.max(0, rSq * inv - rMean * rMean)),
        Math.sqrt(Math.max(0, gSq * inv - gMean * gMean)),
        Math.sqrt(Math.max(0, bSq * inv - bMean * bMean)),
        lumHist[0] * inv,
        lumHist[1] * inv,
        lumHist[2] * inv,
        ...edgeBins.map((v) => v * inv * 4)
      );
    }
  }

  // L2 normalize
  let norm = 0;
  for (const v of features) norm += v * v;
  norm = Math.sqrt(norm) || 1;
  return features.map((v) => v / norm);
}

export async function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load sample image: ${src}`));
    img.src = src;
  });
}

function makeAugmentedCanvases(img: HTMLImageElement): HTMLCanvasElement[] {
  const variants: HTMLCanvasElement[] = [];
  const size = 224;

  const render = (opts: { flipX?: boolean; brightness?: number; zoom?: number }) => {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return canvas;
    ctx.save();
    if (opts.brightness) {
      ctx.filter = `brightness(${opts.brightness})`;
    }
    if (opts.flipX) {
      ctx.translate(size, 0);
      ctx.scale(-1, 1);
    }
    const zoom = opts.zoom ?? 1;
    const pad = ((zoom - 1) / (2 * zoom)) * size;
    ctx.drawImage(
      img,
      pad * (img.naturalWidth / size),
      pad * (img.naturalHeight / size),
      img.naturalWidth / zoom,
      img.naturalHeight / zoom,
      0,
      0,
      size,
      size
    );
    ctx.restore();
    return canvas;
  };

  variants.push(render({}));
  variants.push(render({ flipX: true }));
  variants.push(render({ brightness: 1.15, zoom: 1.08 }));
  variants.push(render({ brightness: 0.85, flipX: true, zoom: 1.06 }));
  return variants;
}

export class LocalToolClassifier {
  private headModel: tf.LayersModel | null = null;
  private activeMeta: LocalModelMetadata | null = null;

  public get metadata(): LocalModelMetadata | null {
    return this.activeMeta;
  }

  public isLoaded(): boolean {
    return this.headModel !== null && this.activeMeta !== null;
  }

  public async ensureBackbone(preferMobileNet = true): Promise<BackboneType> {
    await tf.ready();
    if (!preferMobileNet || mobileNetLoadFailed) {
      return 'offline_patch_hog';
    }
    if (!cachedMobileNet) {
      try {
        cachedMobileNet = await mobilenet.load({ version: 2, alpha: 1.0 });
      } catch {
        mobileNetLoadFailed = true;
        return 'offline_patch_hog';
      }
    }
    return 'mobilenet_v2';
  }

  private async extractEmbeddingArray(
    source: HTMLImageElement | HTMLCanvasElement | HTMLVideoElement,
    backbone: BackboneType
  ): Promise<number[]> {
    if (backbone === 'mobilenet_v2' && cachedMobileNet) {
      return tf.tidy(() => {
        const activation = cachedMobileNet!.infer(source, true) as tf.Tensor;
        const squeezed = activation.flatten();
        const norm = tf.norm(squeezed).add(1e-6);
        const normalized = squeezed.div(norm);
        return Array.from(normalized.dataSync());
      });
    }
    return extractOfflinePatchHog(source);
  }

  public async trainFromSamples(
    samples: TrainingSample[],
    options: {
      modelName: string;
      epochs: number;
      preferMobileNet?: boolean;
      augment?: boolean;
      onProgress?: (update: TrainProgressUpdate) => void;
    }
  ): Promise<{
    metadata: Omit<LocalModelMetadata, 'id' | 'trainedAt'>;
    weightsPayload: SerializedWeightsPayload;
  }> {
    // Group samples by target class
    const classMap = new Map<string, { info: TrainedClassInfo; samples: TrainingSample[] }>();
    for (const s of samples) {
      const key = `${s.kind}:${s.targetId}`;
      const existing = classMap.get(key);
      if (existing) {
        existing.samples.push(s);
        existing.info.sampleCount = existing.samples.length;
      } else {
        classMap.set(key, {
          info: { id: s.targetId, name: s.targetName, kind: s.kind, sampleCount: 1 },
          samples: [s],
        });
      }
    }

    const classesList = Array.from(classMap.values());
    if (classesList.length < 2) {
      throw new Error('Add training photos for at least 2 distinct tools/zones before training.');
    }

    options.onProgress?.({
      stage: 'loading_backbone',
      message: 'Loading visual feature backbone (MobileNetV2 / Offline Patch-HOG)...',
      progress: 8,
    });

    const backbone = await this.ensureBackbone(options.preferMobileNet !== false);

    options.onProgress?.({
      stage: 'extracting_features',
      message: `Extracting ${backbone === 'mobilenet_v2' ? 'MobileNetV2' : 'Offline HOG'} embeddings...`,
      progress: 16,
    });

    const xsList: number[][] = [];
    const ysList: number[] = [];
    const totalSamples = samples.length;
    let processed = 0;

    for (let classIdx = 0; classIdx < classesList.length; classIdx++) {
      const group = classesList[classIdx];
      for (const sample of group.samples) {
        const img = await loadImageElement(sample.imageUrl);
        const canvases = options.augment !== false ? makeAugmentedCanvases(img) : [img];
        for (const variant of canvases) {
          const emb = await this.extractEmbeddingArray(variant, backbone);
          xsList.push(emb);
          ysList.push(classIdx);
        }
        processed++;
        options.onProgress?.({
          stage: 'extracting_features',
          message: `Embedded ${processed}/${totalSamples} photos (${group.info.name})`,
          progress: 16 + Math.round((processed / totalSamples) * 34),
        });
      }
    }

    const embeddingDim = xsList[0].length;
    const numClasses = classesList.length;

    // Shuffle indices deterministically
    const indices = xsList.map((_, i) => i);
    for (let i = indices.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [indices[i], indices[j]] = [indices[j], indices[i]];
    }

    const shuffledX = indices.map((i) => xsList[i]);
    const shuffledY = indices.map((i) => ysList[i]);

    const xsTensor = tf.tensor2d(shuffledX, [shuffledX.length, embeddingDim]);
    const ysTensor = tf.oneHot(tf.tensor1d(shuffledY, 'int32'), numClasses);

    const model = tf.sequential();
    model.add(
      tf.layers.dense({
        inputShape: [embeddingDim],
        units: Math.min(128, Math.max(32, numClasses * 16)),
        activation: 'relu',
        kernelRegularizer: tf.regularizers.l2({ l2: 1e-4 }),
      })
    );
    model.add(tf.layers.dropout({ rate: 0.25 }));
    model.add(
      tf.layers.dense({
        units: numClasses,
        activation: 'softmax',
      })
    );

    model.compile({
      optimizer: tf.train.adam(0.002),
      loss: 'categoricalCrossentropy',
      metrics: ['accuracy'],
    });

    const history: TrainingHistoryPoint[] = [];
    const epochs = Math.max(8, Math.min(80, options.epochs));
    const useVal = shuffledX.length >= numClasses * 4;

    await model.fit(xsTensor, ysTensor, {
      epochs,
      batchSize: Math.min(16, Math.max(4, Math.floor(shuffledX.length / 4))),
      validationSplit: useVal ? 0.2 : 0,
      shuffle: true,
      callbacks: {
        onEpochEnd: async (epoch, logs) => {
          const point: TrainingHistoryPoint = {
            epoch: epoch + 1,
            loss: Number((logs?.loss ?? 0).toFixed(4)),
            accuracy: Number(((logs?.acc ?? logs?.accuracy ?? 0) as number).toFixed(4)),
            valLoss: logs?.val_loss !== undefined ? Number(logs.val_loss.toFixed(4)) : undefined,
            valAccuracy:
              logs?.val_acc !== undefined || logs?.val_accuracy !== undefined
                ? Number(((logs.val_acc ?? logs.val_accuracy) as number).toFixed(4))
                : undefined,
          };
          history.push(point);
          options.onProgress?.({
            stage: 'training',
            message: `Epoch ${epoch + 1}/${epochs} — acc ${(point.accuracy * 100).toFixed(1)}%, loss ${point.loss.toFixed(3)}`,
            progress: 50 + Math.round(((epoch + 1) / epochs) * 42),
            epoch: epoch + 1,
            totalEpochs: epochs,
            historyPoint: point,
          });
          await tf.nextFrame();
        },
      },
    });

    xsTensor.dispose();
    ysTensor.dispose();

    // Serialize model weights to JSON-safe object
    let savedArtifacts: tf.io.ModelArtifacts | null = null;
    await model.save(
      tf.io.withSaveHandler(async (artifacts) => {
        savedArtifacts = artifacts;
        return {
          modelArtifactsInfo: {
            dateSaved: new Date(),
            modelTopologyType: 'JSON',
          },
        };
      })
    );

    if (!savedArtifacts) {
      throw new Error('Failed to serialize local neural network weights.');
    }

    const artifacts = savedArtifacts as tf.io.ModelArtifacts;
    let weightBuffer: ArrayBuffer;
    if (artifacts.weightData instanceof ArrayBuffer) {
      weightBuffer = artifacts.weightData;
    } else if (Array.isArray(artifacts.weightData)) {
      const totalLen = artifacts.weightData.reduce((sum, buf) => sum + buf.byteLength, 0);
      const merged = new Uint8Array(totalLen);
      let offset = 0;
      for (const buf of artifacts.weightData) {
        merged.set(new Uint8Array(buf), offset);
        offset += buf.byteLength;
      }
      weightBuffer = merged.buffer;
    } else {
      weightBuffer = new ArrayBuffer(0);
    }

    const weightsPayload: SerializedWeightsPayload = {
      modelTopology: artifacts.modelTopology,
      weightSpecs: artifacts.weightSpecs ?? [],
      weightDataBase64: arrayBufferToBase64(weightBuffer),
    };

    if (this.headModel) {
      this.headModel.dispose();
    }
    this.headModel = model;

    const last = history[history.length - 1] ?? { epoch: epochs, loss: 0, accuracy: 0 };
    const metadata: Omit<LocalModelMetadata, 'id' | 'trainedAt'> = {
      name: options.modelName.trim() || `Workspace Model (${classesList.length} classes)`,
      backbone,
      embeddingDim,
      classes: classesList.map((c) => c.info),
      sampleCount: totalSamples,
      epochs,
      finalAccuracy: last.accuracy,
      finalLoss: last.loss,
      valAccuracy: last.valAccuracy ?? null,
      history,
    };

    return { metadata, weightsPayload };
  }

  public async loadSavedModel(
    metadata: LocalModelMetadata,
    weightsPayload: SerializedWeightsPayload
  ): Promise<void> {
    await this.ensureBackbone(metadata.backbone === 'mobilenet_v2');
    const weightData = base64ToArrayBuffer(weightsPayload.weightDataBase64);
    const loaded = await tf.loadLayersModel(
      tf.io.fromMemory({
        modelTopology: weightsPayload.modelTopology as Record<string, unknown>,
        weightSpecs: weightsPayload.weightSpecs,
        weightData,
      })
    );
    if (this.headModel) {
      this.headModel.dispose();
    }
    this.headModel = loaded;
    this.activeMeta = metadata;
  }

  public async predict(
    source: HTMLImageElement | HTMLCanvasElement | HTMLVideoElement
  ): Promise<LocalPrediction[]> {
    if (!this.headModel || !this.activeMeta) {
      return [];
    }
    const emb = await this.extractEmbeddingArray(source, this.activeMeta.backbone);
    if (emb.length !== this.activeMeta.embeddingDim) {
      return [];
    }
    const probs = tf.tidy(() => {
      const input = tf.tensor2d([emb], [1, emb.length]);
      const out = this.headModel!.predict(input) as tf.Tensor;
      return Array.from(out.dataSync());
    });

    return this.activeMeta.classes
      .map((cls, idx) => ({
        classId: cls.id,
        name: cls.name,
        kind: cls.kind,
        confidence: Number((probs[idx] ?? 0).toFixed(4)),
      }))
      .sort((a, b) => b.confidence - a.confidence);
  }
}

export const localClassifier = new LocalToolClassifier();
