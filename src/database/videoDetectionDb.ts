/**
 * SQLite persistence for video screening (defensive writes; never throws raw native errors to UI callers).
 */

import type { SQLiteDatabase } from 'expo-sqlite';
import * as Crypto from 'expo-crypto';
import { friendlyHistoryDbError } from '../utils/friendlyHistoryDbError';
import { ensureDatabaseReady, sanitizeSqlBindings, runSerializedDb, getDatabase } from './db';
import type { VideoDetectionAggregate } from '../features/video-detection/types';
import type { VideoScreeningVerdict } from '../features/video-detection/predictVideoApiTypes';

export type VideoDetectionRow = {
  id: number;
  video_uri: string;
  duration_ms: number;
  analyzed_frame_count: number;
  final_result: string;
  ai_probability_percent: number | null;
  confidence: number;
  overall_risk_level: string | null;
  explanation: string | null;
  details_json: string;
  created_at: string;
};

/** Row shape for `video_screening_history` (TEXT id). */
export type VideoScreeningHistoryRow = {
  id: string;
  video_uri: string;
  file_name: string | null;
  duration_ms: number;
  verdict: string;
  confidence: number;
  summary: string | null;
  frame_results_json: string | null;
  timeline_json: string | null;
  extracted_frames_json: string | null;
  selected_frames_json: string | null;
  parameter_analysis_json: string | null;
  authenticity_verification_json: string | null;
  details_json: string | null;
  created_at: number;
};

export type VideoSessionRow = {
  id: string;
  video_uri: string;
  status: string;
  final_verdict: string | null;
  confidence_score: number | null;
  created_at: string;
};

export type InsertVideoSessionFrameInput = {
  sessionId: string;
  frameIndex: number;
  timestampMs: number;
  localDetectionResult: string;
  localConfidence: number;
  localAiPercent: number;
  usedBackend: boolean;
  backendIsAi: boolean | null;
  backendConfidence: number | null;
  backendReasoning: string | null;
  effectiveAiPercent: number;
};

export type SaveVideoDetectionResult =
  | { success: true; id: string }
  | { success: false; error: string };

function sqlParam(value: unknown): string | number | null {
  if (value === undefined) return null;
  return value as string | number | null;
}

function safeJsonStringify(value: unknown, label: string): string {
  try {
    return JSON.stringify(value ?? null);
  } catch (e) {
    if (__DEV__) {
      console.warn(`[videoDetectionDb] JSON stringify failed (${label})`, e);
    }
    return 'null';
  }
}

async function withSerializedDb<T>(fn: (db: SQLiteDatabase) => Promise<T>): Promise<T> {
  return runSerializedDb(async () => {
    await ensureDatabaseReady();
    const db = await getDatabase();
    return fn(db);
  });
}

function logDbError(op: string, err: unknown) {
  if (__DEV__) {
    console.warn(`[videoDetectionDb] ${op} failed`, err);
  }
}

async function newUuidV4(): Promise<string> {
  const bytes = await Crypto.getRandomBytesAsync(16);
  const b = [...bytes];
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const hex = b.map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function verdictFromAggregate(aggregate: VideoDetectionAggregate): VideoScreeningVerdict | string {
  if (aggregate.videoVerdict) return aggregate.videoVerdict;
  if (aggregate.final_result === 'ai_generated') return 'likely_ai_generated';
  if (aggregate.final_result === 'authentic') return 'authentic';
  return 'inconclusive';
}

function summaryFromAggregate(aggregate: VideoDetectionAggregate): string {
  const s =
    aggregate.screeningSummary?.trim() ||
    aggregate.forensic_summary?.trim() ||
    aggregate.explanation?.trim() ||
    '';
  return s.slice(0, 4000);
}

export async function createVideoSession(videoUri: string): Promise<string> {
  try {
    return await withSerializedDb(async (db) => {
      const id = await newUuidV4();
      const created_at = new Date().toISOString();
      await db.runAsync(
        `INSERT INTO video_sessions (id, video_uri, status, final_verdict, confidence_score, created_at)
       VALUES (?, ?, 'processing', NULL, NULL, ?)`,
        sanitizeSqlBindings([sqlParam(id), sqlParam(videoUri), sqlParam(created_at)]),
      );
      return id;
    });
  } catch (e) {
    logDbError('createVideoSession', e);
    throw e;
  }
}

export async function updateVideoSessionCompleted(input: {
  sessionId: string;
  finalVerdict: string;
  confidenceScore: number;
}): Promise<void> {
  try {
    await withSerializedDb(async (db) => {
      await db.runAsync(
        `UPDATE video_sessions SET status = 'completed', final_verdict = ?, confidence_score = ? WHERE id = ?`,
        sanitizeSqlBindings([
          sqlParam(input.finalVerdict),
          sqlParam(input.confidenceScore),
          sqlParam(input.sessionId),
        ]),
      );
    });
  } catch (e) {
    logDbError('updateVideoSessionCompleted', e);
  }
}

export async function insertVideoSessionFrame(row: InsertVideoSessionFrameInput): Promise<void> {
  try {
    await withSerializedDb(async (db) => {
      const created_at = new Date().toISOString();
      await db.runAsync(
        `INSERT INTO video_session_frames (
        session_id, frame_index, timestamp_ms,
        local_detection_result, local_confidence, local_ai_percent,
        used_backend, backend_is_ai, backend_confidence, backend_reasoning,
        effective_ai_percent, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        sanitizeSqlBindings([
          sqlParam(row.sessionId),
          sqlParam(row.frameIndex),
          sqlParam(row.timestampMs),
          sqlParam(row.localDetectionResult),
          sqlParam(row.localConfidence),
          sqlParam(row.localAiPercent),
          row.usedBackend ? 1 : 0,
          row.backendIsAi == null ? null : row.backendIsAi ? 1 : 0,
          sqlParam(row.backendConfidence),
          sqlParam(row.backendReasoning ?? null),
          sqlParam(row.effectiveAiPercent),
          sqlParam(created_at),
        ]),
      );
    });
  } catch (e) {
    logDbError('insertVideoSessionFrame', e);
  }
}

export async function getVideoSessionById(id: string): Promise<VideoSessionRow | null> {
  try {
    return await withSerializedDb(async (db) => {
      const row = await db.getFirstAsync<VideoSessionRow>(
        `SELECT id, video_uri, status, final_verdict, confidence_score, created_at
       FROM video_sessions WHERE id = ?`,
        sanitizeSqlBindings([sqlParam(id)]),
      );
      return row ?? null;
    });
  } catch (e) {
    logDbError('getVideoSessionById', e);
    return null;
  }
}

/**
 * Persists screening outcome to `video_screening_history`. Does not throw — returns success flag for UI.
 */
export async function saveVideoDetection(input: {
  videoUri: string;
  aggregate: VideoDetectionAggregate;
  fileName?: string | null;
  extractedFramesJson?: string | null;
  selectedFramesJson?: string | null;
}): Promise<SaveVideoDetectionResult> {
  try {
    return await withSerializedDb(async (db) => {
      const videoUri = (input.videoUri ?? '').trim();
      if (!videoUri) {
        return { success: false, error: 'Missing video path.' };
      }

      const id = await newUuidV4();
      const rawVerdict = verdictFromAggregate(input.aggregate);
      const verdict =
        typeof rawVerdict === 'string' && rawVerdict.trim() ? rawVerdict.trim() : 'inconclusive';
      let conf01 =
        typeof input.aggregate.confidence01 === 'number' && Number.isFinite(input.aggregate.confidence01)
          ? Math.max(0, Math.min(1, input.aggregate.confidence01))
          : Math.max(0, Math.min(1, (input.aggregate.confidence ?? 50) / 100));
      if (!Number.isFinite(conf01)) conf01 = 0;

      let frameResultsJson = safeJsonStringify(input.aggregate.frame_results ?? [], 'frame_results');
      if (!frameResultsJson || frameResultsJson === 'null') frameResultsJson = '[]';
      let timelineJson = safeJsonStringify(input.aggregate.timelineMarkers ?? [], 'timeline');
      if (!timelineJson || timelineJson === 'null') timelineJson = '[]';
      const detailsJson = safeJsonStringify(input.aggregate, 'details');
      const extracted = input.extractedFramesJson ?? null;
      const selected = input.selectedFramesJson ?? null;
      const summary = (summaryFromAggregate(input.aggregate) || '').slice(0, 4000);
      const createdAt = Date.now();

      const parameterAnalysisJson =
        input.aggregate.parameterAnalysis != null
          ? safeJsonStringify(input.aggregate.parameterAnalysis, 'parameter_analysis')
          : null;

      const authenticityVerificationJson =
        input.aggregate.authenticVideoVerification != null
          ? safeJsonStringify(input.aggregate.authenticVideoVerification, 'authenticity_verification')
          : null;

      await db.runAsync(
        `INSERT INTO video_screening_history (
        id, video_uri, file_name, duration_ms, verdict, confidence, summary,
        frame_results_json, timeline_json, extracted_frames_json, selected_frames_json, parameter_analysis_json, authenticity_verification_json, details_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        sanitizeSqlBindings([
          sqlParam(id),
          sqlParam(videoUri),
          sqlParam(input.fileName ?? null),
          sqlParam(Math.max(0, Math.floor(input.aggregate.duration_ms ?? 0))),
          sqlParam(verdict),
          sqlParam(conf01),
          sqlParam(summary),
          sqlParam(frameResultsJson),
          sqlParam(timelineJson),
          sqlParam(extracted),
          sqlParam(selected),
          sqlParam(parameterAnalysisJson),
          sqlParam(authenticityVerificationJson),
          sqlParam(detailsJson),
          sqlParam(createdAt),
        ]),
      );

      try {
        const createdIso = new Date(createdAt).toISOString();
        await db.runAsync(
          `INSERT INTO video_detection_results (
          video_uri, duration_ms, analyzed_frame_count, final_result,
          ai_probability_percent, confidence, overall_risk_level, explanation, details_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          sanitizeSqlBindings([
            sqlParam(videoUri),
            sqlParam(input.aggregate.duration_ms ?? 0),
            sqlParam(input.aggregate.total_frames_analyzed ?? 0),
            sqlParam(input.aggregate.final_result ?? 'uncertain'),
            sqlParam(input.aggregate.ai_probability_percent ?? null),
            sqlParam(input.aggregate.confidence ?? 0),
            sqlParam(input.aggregate.overall_risk_level ?? null),
            sqlParam(input.aggregate.explanation ?? ''),
            sqlParam(detailsJson),
            sqlParam(createdIso),
          ]),
        );
      } catch (legacyErr) {
        logDbError('saveVideoDetection legacy video_detection_results', legacyErr);
      }

      return { success: true, id };
    });
  } catch (e) {
    logDbError('saveVideoDetection', e);
    return { success: false, error: friendlyHistoryDbError(e) };
  }
}

export async function getVideoScreeningHistory(limit = 50): Promise<VideoScreeningHistoryRow[]> {
  try {
    return await withSerializedDb(async (db) => {
      const cap = Math.min(Math.max(1, Math.floor(limit)), 200);
      const rows = await db.getAllAsync<VideoScreeningHistoryRow>(
        `SELECT id, video_uri, file_name, duration_ms, verdict, confidence, summary,
              frame_results_json, timeline_json, extracted_frames_json, selected_frames_json, parameter_analysis_json, authenticity_verification_json, details_json, created_at
       FROM video_screening_history
       ORDER BY created_at DESC, id DESC
       LIMIT ?`,
        sanitizeSqlBindings([cap]),
      );
      return rows ?? [];
    });
  } catch (e) {
    logDbError('getVideoScreeningHistory', e);
    return [];
  }
}

/** @deprecated Prefer {@link getVideoScreeningHistory}. */
export async function getVideoDetectionHistory(limit = 50): Promise<VideoDetectionRow[]> {
  try {
    return await withSerializedDb(async (db) => {
      const cap = Math.min(Math.max(1, Math.floor(limit)), 200);
      const rows = await db.getAllAsync<VideoDetectionRow>(
        `SELECT id, video_uri, duration_ms, analyzed_frame_count, final_result,
              ai_probability_percent, confidence, overall_risk_level, explanation, details_json, created_at
       FROM video_detection_results
       ORDER BY datetime(created_at) DESC, id DESC
       LIMIT ?`,
        sanitizeSqlBindings([cap]),
      );
      return rows ?? [];
    });
  } catch (e) {
    logDbError('getVideoDetectionHistory', e);
    return [];
  }
}

export async function deleteVideoDetection(id: number): Promise<void> {
  if (!Number.isFinite(id) || id < 1) {
    if (__DEV__) {
      console.warn('[videoDetectionDb] deleteVideoDetection skipped: invalid id', id);
    }
    return;
  }
  try {
    await withSerializedDb(async (db) => {
      await db.runAsync(
        'DELETE FROM video_detection_results WHERE id = ?',
        sanitizeSqlBindings([sqlParam(id)]),
      );
    });
  } catch (e) {
    logDbError('deleteVideoDetection', e);
    throw e;
  }
}

export async function deleteVideoScreeningByTextId(id: string): Promise<void> {
  const trimmed = typeof id === 'string' ? id.trim() : '';
  if (!trimmed) {
    if (__DEV__) {
      console.warn('[videoDetectionDb] deleteVideoScreeningByTextId skipped: empty id');
    }
    return;
  }
  try {
    await withSerializedDb(async (db) => {
      await db.runAsync(
        'DELETE FROM video_screening_history WHERE id = ?',
        sanitizeSqlBindings([sqlParam(trimmed)]),
      );
    });
  } catch (e) {
    logDbError('deleteVideoScreeningByTextId', e);
    throw e;
  }
}

export async function getVideoDetectionById(id: number): Promise<VideoDetectionRow | null> {
  try {
    return await withSerializedDb(async (db) => {
      const row = await db.getFirstAsync<VideoDetectionRow>(
        `SELECT id, video_uri, duration_ms, analyzed_frame_count, final_result,
              ai_probability_percent, confidence, overall_risk_level, explanation, details_json, created_at
       FROM video_detection_results WHERE id = ?`,
        sanitizeSqlBindings([sqlParam(id)]),
      );
      return row ?? null;
    });
  } catch (e) {
    logDbError('getVideoDetectionById', e);
    return null;
  }
}

export function parseJsonArray<T>(raw: string | null | undefined, label: string): T[] {
  if (raw == null || typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const v = JSON.parse(raw) as unknown;
    return Array.isArray(v) ? (v as T[]) : [];
  } catch {
    if (__DEV__) {
      console.warn(`[videoDetectionDb] parseJsonArray failed (${label})`);
    }
    return [];
  }
}
