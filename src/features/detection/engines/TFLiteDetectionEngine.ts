/**
 * Delegates live start/stop UI to SimulationDetectionEngine; classifies images with bundled TFLite.
 */

import type {
  DetectionEngineInterface,
  DetectionStatusSnapshot,
  ImageClassificationResult,
} from '../../../detection/DetectionEngineInterface';
import type { DetectionResult } from '../../../store/detectionStore';
import { SimulationDetectionEngine } from '../../../detection/SimulationDetectionEngine';
import type { TfliteModel } from 'react-native-fast-tflite';
import { loadDeepfakeTfliteModel } from '../tflite/loadModel';
import { uriToModelInputFloat32 } from '../tflite/preprocessImage';
import { parseTwoClassSoftmax } from '../tflite/parseOutput';

export class TFLiteDetectionEngine implements DetectionEngineInterface {
  private readonly live: SimulationDetectionEngine;
  private model: TfliteModel | null = null;
  private initModelPromise: Promise<void> | null = null;

  constructor() {
    this.live = new SimulationDetectionEngine();
  }

  addListener(listener: (snapshot: DetectionStatusSnapshot) => void): () => void {
    return this.live.addListener(listener);
  }

  async start(): Promise<void> {
    return this.live.start();
  }

  async stop(): Promise<void> {
    return this.live.stop();
  }

  getStatus(): DetectionStatusSnapshot {
    return this.live.getStatus();
  }

  async analyzeFrame(frameRef?: unknown): Promise<{ result: DetectionResult; confidence: number }> {
    return this.live.analyzeFrame(frameRef);
  }

  /**
   * Idempotent native model init. Call before classifyImage or rely on classifyImage calling it.
   */
  async ensureModelLoaded(): Promise<void> {
    if (this.model) return;

    if (!this.initModelPromise) {
      this.initModelPromise = loadDeepfakeTfliteModel()
        .then((m) => {
          this.model = m;
        })
        .catch((e) => {
          this.initModelPromise = null;
          throw e;
        });
    }

    await this.initModelPromise;
    if (!this.model) {
      throw new Error('TFLite model load failed: model handle is null after load.');
    }
  }

  async classifyImage(localImageUri: string): Promise<ImageClassificationResult> {
    await this.ensureModelLoaded();
    const model = this.model;
    if (!model) {
      throw new Error('TFLite inference failed: model is not initialized.');
    }

    let floats: Float32Array;
    try {
      floats = await uriToModelInputFloat32(localImageUri);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      throw new Error(msg.startsWith('Image preprocessing failed') ? msg : `Image preprocessing failed: ${msg}`);
    }

    const copy = Float32Array.from(floats);

    let outputs: ArrayBuffer[];
    try {
      outputs = await model.run([copy.buffer]);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      throw new Error(`TFLite inference failed: ${msg}`);
    }

    const first = outputs[0];
    if (!first) {
      throw new Error('TFLite inference failed: empty output tensors.');
    }

    try {
      return parseTwoClassSoftmax(first);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      throw new Error(msg.startsWith('Inference parse failed') ? msg : `Inference parse failed: ${msg}`);
    }
  }
}
