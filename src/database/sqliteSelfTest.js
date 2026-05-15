/**
 * Temporary SQLite verification for `deepfake_detection.db` (expo-sqlite async API).
 *
 * How to verify persistence (device/emulator):
 * 1. Tap "Test SQLite" — Metro/console shows rows; note `row count` and `databasePath`.
 * 2. Force-quit the app and reopen; tap again — previous rows are still listed (same ids), count increases by 1 new insert.
 * 3. That proves the file lives on-device (app sandbox), not in Metro or a cloud DB.
 *
 * Remove this file and `SqliteTestButton` when you no longer need the check.
 */

import { initializeDatabase } from './db';

const SAMPLE_NAME = 'SQLite Working';

/**
 * Ensures the temporary `test` table exists on the shared DB instance.
 * @param {import('expo-sqlite').SQLiteDatabase} db
 */
export async function ensureTestTable(db) {
  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS test (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT
    );
  `);
}

/**
 * Inserts a sample row, reads all rows, logs to console. Uses the same DB file as the rest of the app.
 * @returns {Promise<{ rows: Array<{ id: number; name: string }>; databasePath: string }>}
 */
export async function runSqliteSelfTest() {
  const db = await initializeDatabase();
  const databasePath = db.databasePath;

  await ensureTestTable(db);

  const insertResult = await db.runAsync('INSERT INTO test (name) VALUES (?)', [SAMPLE_NAME]);

  const rows = await db.getAllAsync('SELECT id, name FROM test ORDER BY id ASC');

  console.log('[SQLite Self-Test] database file (local sandbox):', databasePath);
  console.log('[SQLite Self-Test] lastInsertRowId:', insertResult.lastInsertRowId, 'changes:', insertResult.changes);
  console.log('[SQLite Self-Test] all rows in table "test":', JSON.stringify(rows, null, 2));
  console.log('[SQLite Self-Test] total rows:', rows.length);

  return { rows: /** @type {Array<{ id: number; name: string }>} */ (rows ?? []), databasePath };
}
