/**
 * Local SQLite (expo-sqlite) — offline only, no cloud.
 *
 * @typedef {{ id: number; label: string; confidence: number; detected_at: string }} DetectionResultRow
 * @typedef {{ id: number; detection_enabled: number; overlay_enabled: number }} AppSettingsRow
 */

import { openDatabaseAsync } from 'expo-sqlite';

export const DB_NAME = 'deepfake_detection.db';

/**
 * Android / native SQLite rejects undefined bind parameters (can surface as prepareAsync NPE).
 * @param {unknown[]} values
 * @returns {(string|number|null)[]}
 */
export function sanitizeSqlBindings(values) {
  if (!Array.isArray(values)) return [];
  return values.map((v) => (v === undefined ? null : v));
}

/**
 * Await this before any screen reads/writes history. Same as {@link initializeDatabase}; explicit name for call sites.
 * @returns {Promise<import('expo-sqlite').SQLiteDatabase>}
 */
export async function ensureDatabaseReady() {
  return initializeDatabase();
}

/** @type {Promise<void>} */
let dbOpTail = Promise.resolve();

/**
 * Serialize all native SQLite work. Concurrent `runAsync` / `getAllAsync` on Android has been seen to
 * reject `prepareAsync` with NPE (expo-sqlite / libsql).
 * @template T
 * @param {() => Promise<T>} fn
 * @returns {Promise<T>}
 */
export function runSerializedDb(fn) {
  const run = dbOpTail.then(() => fn());
  dbOpTail = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/**
 * Single in-flight open so App init, Fact Check history, and video saves never race
 * parallel native opens (Android `prepareAsync` / NPE).
 * @type {Promise<import('expo-sqlite').SQLiteDatabase> | null}
 */
let openDatabasePromise = null;

/** @type {import('expo-sqlite').SQLiteDatabase | null} */
let dbInstance = null;

/** @returns {Promise<import('expo-sqlite').SQLiteDatabase>} */
async function ensureDb() {
  if (!dbInstance) {
    await initializeDatabase();
  }
  if (!dbInstance) {
    throw new Error('[database] Not initialized');
  }
  return dbInstance;
}

/**
 * Returns the shared SQLite database (opens + migrates on first use).
 * @returns {Promise<import('expo-sqlite').SQLiteDatabase>}
 */
export async function getDatabase() {
  return ensureDb();
}

/**
 * Opens the DB, creates tables, seeds default settings. Safe to call multiple times.
 * Concurrent calls share one in-flight open (Android-safe).
 * @returns {Promise<import('expo-sqlite').SQLiteDatabase>}
 */
export async function initializeDatabase() {
  if (dbInstance) {
    return dbInstance;
  }
  if (!openDatabasePromise) {
    openDatabasePromise = (async () => {
      let db;
      try {
        db = await openDatabaseAsync(DB_NAME);
      } catch (e) {
        if (__DEV__) {
          console.error('[database] openDatabaseAsync failed', e);
        }
        throw e;
      }

      await db.execAsync(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS detection_results (
      id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
      label TEXT NOT NULL,
      confidence REAL NOT NULL,
      detected_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
      detection_enabled INTEGER NOT NULL DEFAULT 1,
      overlay_enabled INTEGER NOT NULL DEFAULT 1
    );

    CREATE INDEX IF NOT EXISTS idx_detection_results_detected_at
      ON detection_results (detected_at DESC);

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
      email TEXT NOT NULL COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      UNIQUE(email)
    );

    CREATE TABLE IF NOT EXISTS auth_session (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      user_id INTEGER,
      logged_in INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS uploaded_fact_checks (
      id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
      image_uri TEXT NOT NULL,
      image_name TEXT,
      image_size INTEGER,
      prediction_label TEXT,
      confidence REAL,
      source_type TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_uploaded_fact_checks_created_at
      ON uploaded_fact_checks (datetime(created_at) DESC);

    CREATE TABLE IF NOT EXISTS fact_checks (
      id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
      media_uri TEXT NOT NULL,
      media_type TEXT NOT NULL,
      media_name TEXT,
      media_size INTEGER,
      prediction_label TEXT,
      confidence REAL,
      frame_count INTEGER,
      processing_time REAL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_fact_checks_created_at
      ON fact_checks (datetime(created_at) DESC);

    CREATE TABLE IF NOT EXISTS video_frames (
      id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
      fact_check_id INTEGER NOT NULL,
      frame_uri TEXT NOT NULL,
      frame_index INTEGER,
      frame_timestamp REAL,
      prediction_label TEXT,
      confidence REAL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (fact_check_id) REFERENCES fact_checks(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_video_frames_fact_check ON video_frames (fact_check_id);

    CREATE TABLE IF NOT EXISTS video_detection_results (
      id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
      video_uri TEXT NOT NULL,
      duration_ms REAL NOT NULL,
      analyzed_frame_count INTEGER NOT NULL,
      final_result TEXT NOT NULL,
      ai_probability_percent REAL,
      confidence REAL NOT NULL,
      overall_risk_level TEXT,
      explanation TEXT,
      details_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_video_detection_results_created_at
      ON video_detection_results (datetime(created_at) DESC);

    CREATE TABLE IF NOT EXISTS video_sessions (
      id TEXT PRIMARY KEY NOT NULL,
      video_uri TEXT NOT NULL,
      status TEXT NOT NULL,
      final_verdict TEXT,
      confidence_score REAL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_video_sessions_created_at
      ON video_sessions (datetime(created_at) DESC);

    CREATE TABLE IF NOT EXISTS video_session_frames (
      id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
      session_id TEXT NOT NULL,
      frame_index INTEGER NOT NULL,
      timestamp_ms INTEGER NOT NULL,
      local_detection_result TEXT,
      local_confidence REAL,
      local_ai_percent REAL,
      used_backend INTEGER NOT NULL DEFAULT 0,
      backend_is_ai INTEGER,
      backend_confidence REAL,
      backend_reasoning TEXT,
      effective_ai_percent REAL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (session_id) REFERENCES video_sessions(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_video_session_frames_session
      ON video_session_frames (session_id);

    CREATE TABLE IF NOT EXISTS video_screening_history (
      id TEXT PRIMARY KEY NOT NULL,
      video_uri TEXT NOT NULL,
      file_name TEXT,
      duration_ms INTEGER NOT NULL,
      verdict TEXT NOT NULL,
      confidence REAL NOT NULL,
      summary TEXT,
      frame_results_json TEXT,
      timeline_json TEXT,
      extracted_frames_json TEXT,
      selected_frames_json TEXT,
      parameter_analysis_json TEXT,
      authenticity_verification_json TEXT,
      details_json TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_video_screening_history_created
      ON video_screening_history (created_at DESC);
  `);

  await ensureFactChecksProcessingTimeColumn(db);
  await ensureFactChecksInsightsJsonColumn(db);

  await ensureVideoScreeningHistoryParameterAnalysisColumn(db);

  await ensureVideoScreeningHistoryAuthenticityVerificationColumn(db);

  await migrateUploadedFactChecksToFactChecks(db);

  await db.runAsync(
    'INSERT OR IGNORE INTO auth_session (id, user_id, logged_in) VALUES (1, NULL, 0)',
  );

  const existing = await db.getFirstAsync('SELECT id FROM app_settings ORDER BY id ASC LIMIT 1');
  if (!existing) {
    await db.runAsync(
      'INSERT INTO app_settings (detection_enabled, overlay_enabled) VALUES (?, ?)',
      [1, 1],
    );
  }

      dbInstance = db;
      if (__DEV__) {
        console.log('[database] opened and migrated:', DB_NAME);
      }
      return db;
    })();
  }
  try {
    const db = await openDatabasePromise;
    if (!dbInstance && db) {
      dbInstance = db;
    }
    return db;
  } catch (e) {
    openDatabasePromise = null;
    dbInstance = null;
    if (__DEV__) {
      console.error('[database] initializeDatabase failed', e);
    }
    throw e;
  }
}

/**
 * Add authenticity_verification_json for authentic-camera forensic module.
 * @param {import('expo-sqlite').SQLiteDatabase} db
 */
async function ensureVideoScreeningHistoryAuthenticityVerificationColumn(db) {
  try {
    const info = await db.getAllAsync('PRAGMA table_info(video_screening_history)');
    const names = new Set((info ?? []).map((/** @type {{ name: string }} */ row) => row.name));
    if (!names.has('authenticity_verification_json')) {
      await db.execAsync('ALTER TABLE video_screening_history ADD COLUMN authenticity_verification_json TEXT');
    }
  } catch (e) {
    console.warn('[database] ensureVideoScreeningHistoryAuthenticityVerificationColumn:', e);
  }
}

/**
 * Add parameter_analysis_json for AI video parameter screening history.
 * @param {import('expo-sqlite').SQLiteDatabase} db
 */
async function ensureVideoScreeningHistoryParameterAnalysisColumn(db) {
  try {
    const info = await db.getAllAsync('PRAGMA table_info(video_screening_history)');
    const names = new Set((info ?? []).map((/** @type {{ name: string }} */ row) => row.name));
    if (!names.has('parameter_analysis_json')) {
      await db.execAsync('ALTER TABLE video_screening_history ADD COLUMN parameter_analysis_json TEXT');
    }
  } catch (e) {
    console.warn('[database] ensureVideoScreeningHistoryParameterAnalysisColumn:', e);
  }
}

/**
 * Add processing_time when upgrading older DB files.
 * @param {import('expo-sqlite').SQLiteDatabase} db
 */
async function ensureFactChecksProcessingTimeColumn(db) {
  try {
    const info = await db.getAllAsync('PRAGMA table_info(fact_checks)');
    const names = new Set((info ?? []).map((/** @type {{ name: string }} */ row) => row.name));
    if (!names.has('processing_time')) {
      await db.execAsync('ALTER TABLE fact_checks ADD COLUMN processing_time REAL');
    }
  } catch (e) {
    console.warn('[database] ensureFactChecksProcessingTimeColumn:', e);
  }
}

/** Structured AI summary / reasoning / artifacts (JSON string). */
async function ensureFactChecksInsightsJsonColumn(db) {
  try {
    const info = await db.getAllAsync('PRAGMA table_info(fact_checks)');
    const names = new Set((info ?? []).map((/** @type {{ name: string }} */ row) => row.name));
    if (!names.has('insights_json')) {
      await db.execAsync('ALTER TABLE fact_checks ADD COLUMN insights_json TEXT');
    }
  } catch (e) {
    console.warn('[database] ensureFactChecksInsightsJsonColumn:', e);
  }
}

/**
 * One-time style migration from legacy uploaded_fact_checks → fact_checks.
 * @param {import('expo-sqlite').SQLiteDatabase} db
 */
async function migrateUploadedFactChecksToFactChecks(db) {
  await db.execAsync(`
    INSERT OR IGNORE INTO fact_checks (
      id, media_uri, media_type, media_name, media_size, prediction_label, confidence, frame_count, created_at
    )
    SELECT
      id, image_uri, 'image', image_name, image_size, prediction_label, confidence, 1, created_at
    FROM uploaded_fact_checks;
  `);
}

/**
 * @param {{ label: string; confidence: number; detectedAt?: string }} row
 * @returns {Promise<number>} last insert row id
 */
export async function insertDetectionResult(row) {
  return runSerializedDb(async () => {
    const db = await ensureDb();
    const when = row.detectedAt ?? new Date().toISOString();
    const res = await db.runAsync(
      'INSERT INTO detection_results (label, confidence, detected_at) VALUES (?, ?, ?)',
      sanitizeSqlBindings([row.label, row.confidence, when]),
    );
    return res.lastInsertRowId;
  });
}

/**
 * @param {{ limit?: number }} [opts]
 * @returns {Promise<DetectionResultRow[]>}
 */
export async function getDetectionResults(opts = {}) {
  return runSerializedDb(async () => {
    const db = await ensureDb();
    const limit = Number(opts.limit);
    const safeLimit = Number.isFinite(limit) && limit > 0 ? Math.min(Math.floor(limit), 10_000) : 500;
    const rows = await db.getAllAsync(
      `SELECT id, label, confidence, detected_at FROM detection_results
       ORDER BY datetime(detected_at) DESC, id DESC
       LIMIT ?`,
      sanitizeSqlBindings([safeLimit]),
    );
    return /** @type {DetectionResultRow[]} */ (rows ?? []);
  });
}

/**
 * @param {import('expo-sqlite').SQLiteDatabase} db
 * @returns {Promise<AppSettingsRow>}
 */
async function readAppSettingsWithDb(db) {
  const row = await db.getFirstAsync(
    'SELECT id, detection_enabled, overlay_enabled FROM app_settings ORDER BY id ASC LIMIT 1',
  );
  if (row) {
    return /** @type {AppSettingsRow} */ (row);
  }
  await db.runAsync(
    'INSERT INTO app_settings (detection_enabled, overlay_enabled) VALUES (?, ?)',
    sanitizeSqlBindings([1, 1]),
  );
  const again = await db.getFirstAsync(
    'SELECT id, detection_enabled, overlay_enabled FROM app_settings ORDER BY id ASC LIMIT 1',
  );
  return /** @type {AppSettingsRow} */ (again);
}

/**
 * Updates the first settings row (single-row settings table).
 * @param {{ detection_enabled?: boolean | number; overlay_enabled?: boolean | number }} partial
 * @returns {Promise<void>}
 */
export async function updateSettings(partial) {
  return runSerializedDb(async () => {
    const db = await ensureDb();
    const cur = await readAppSettingsWithDb(db);

    const det =
      partial.detection_enabled !== undefined
        ? toFlag(partial.detection_enabled)
        : cur.detection_enabled;
    const ovl =
      partial.overlay_enabled !== undefined ? toFlag(partial.overlay_enabled) : cur.overlay_enabled;

    await db.runAsync(
      'UPDATE app_settings SET detection_enabled = ?, overlay_enabled = ? WHERE id = ?',
      sanitizeSqlBindings([det, ovl, cur.id]),
    );
  });
}

/**
 * @returns {Promise<AppSettingsRow>}
 */
export async function getSettings() {
  return runSerializedDb(async () => {
    const db = await ensureDb();
    return readAppSettingsWithDb(db);
  });
}

/** @param {boolean | number} v */
function toFlag(v) {
  if (typeof v === 'boolean') return v ? 1 : 0;
  return v ? 1 : 0;
}

/**
 * Close DB (e.g. tests). Next call re-runs initializeDatabase().
 * @returns {Promise<void>}
 */
export async function closeDatabase() {
  await runSerializedDb(async () => {
    if (!dbInstance) return;
    await dbInstance.closeAsync();
    dbInstance = null;
    openDatabasePromise = null;
  });
}
