/**
 * User-facing copy for SQLite / expo-sqlite failures (avoid raw native messages in UI).
 */

export const HISTORY_DB_USER_MESSAGE =
  'Could not save or load the detection history. Please restart the app and try again.';

export function isLikelySqliteHistoryError(message: string): boolean {
  return /prepareAsync|NativeDatabase|NullPointerException|\[database\]\s*Not initialized|SQLiteDatabase|SQLiteException/i.test(
    message,
  );
}

export function friendlyHistoryDbError(raw: unknown): string {
  const msg = raw instanceof Error ? raw.message : String(raw ?? 'Unknown');
  if (isLikelySqliteHistoryError(msg)) return HISTORY_DB_USER_MESSAGE;
  return msg.length > 500 ? `${msg.slice(0, 500)}…` : msg;
}
