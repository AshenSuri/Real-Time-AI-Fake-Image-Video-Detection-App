/**
 * Simulation implementation of DetectionEngineInterface.
 * Simulates status transitions, confidence drift, and random results for demo.
 */

import type {
  DetectionEngineInterface,
  DetectionStatusSnapshot,
  ImageClassificationResult,
} from './DetectionEngineInterface';
import type { DetectionStatus, DetectionResult } from '../store/detectionStore';
import {
  classifyFromTwoProbabilities,
  detectionResultDisplayLabel,
  winningConfidencePercent,
} from './classificationUtils';

type Listener = (snapshot: DetectionStatusSnapshot) => void;

export class SimulationDetectionEngine implements DetectionEngineInterface {
  private status: DetectionStatus = 'idle';
  private confidence = 0;
  private lastResult: DetectionResult | null = null;
  private listeners = new Set<Listener>();
  private intervalId: ReturnType<typeof setInterval> | null = null;

  addListener(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify() {
    const snapshot: DetectionStatusSnapshot = {
      status: this.status,
      confidence: this.confidence,
      lastResult: this.lastResult,
    };
    this.listeners.forEach((l) => l(snapshot));
  }

  async start(): Promise<void> {
    if (this.status === 'active') return;
    this.status = 'initializing';
    this.confidence = 0;
    this.notify();

    await new Promise((r) => setTimeout(r, 600));

    this.status = 'active';
    {
      const u = Math.random();
      const v = Math.random();
      const s = u + v || 1;
      const pAi = u / s;
      const pAuth = v / s;
      this.lastResult = classifyFromTwoProbabilities(pAi, pAuth);
      this.confidence = winningConfidencePercent(pAi, pAuth);
    }
    this.notify();

    this.intervalId = setInterval(() => {
      this.confidence = Math.max(50, Math.min(98, this.confidence + (Math.random() - 0.5) * 8));
      if (Math.random() < 0.15) {
        const u = Math.random();
        const v = Math.random();
        const s = u + v || 1;
        this.lastResult = classifyFromTwoProbabilities(u / s, v / s);
      }
      this.notify();
    }, 2000);
  }

  async stop(): Promise<void> {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
    this.status = 'idle';
    this.confidence = 0;
    this.lastResult = null;
    this.notify();
  }

  getStatus(): DetectionStatusSnapshot {
    return {
      status: this.status,
      confidence: this.confidence,
      lastResult: this.lastResult,
    };
  }

  async analyzeFrame(_frameRef?: unknown): Promise<{ result: DetectionResult; confidence: number }> {
    const u = Math.random();
    const v = Math.random();
    const sum = u + v || 1;
    const pAi = u / sum;
    const pAuth = v / sum;
    return {
      result: classifyFromTwoProbabilities(pAi, pAuth),
      confidence: winningConfidencePercent(pAi, pAuth),
    };
  }

  async classifyImage(_localImageUri: string): Promise<ImageClassificationResult> {
    const a = Math.random();
    const b = Math.random();
    const sum = a + b || 1;
    const aiGenerated = a / sum;
    const authentic = b / sum;
    const detectionResult = classifyFromTwoProbabilities(aiGenerated, authentic);
    return {
      label: detectionResultDisplayLabel(detectionResult),
      confidence: winningConfidencePercent(aiGenerated, authentic),
      rawProbabilities: { aiGenerated, authentic },
      detectionResult,
      source: 'simulation',
    };
  }
}
