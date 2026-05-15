/**
 * Local-auth helpers backed by SQLite (`deepfake_detection.db`).
 * Passwords stored as SHA-256 hashes only — no remote backend.
 */

import * as Crypto from 'expo-crypto';
import { initializeDatabase, runSerializedDb, sanitizeSqlBindings } from './db';

const PEPPER = 'aifakedetection.local.v1';

/**
 * @param {string} email
 * @param {string} password
 * @returns {Promise<string>}
 */
export async function hashPassword(email, password) {
  const e = email.trim().toLowerCase();
  return Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    `${PEPPER}|${e}|${password}`,
  );
}

/**
 * @returns {Promise<import('expo-sqlite').SQLiteDatabase>}
 */
async function db() {
  return initializeDatabase();
}

/**
 * @typedef {{ id: number; email: string; name: string; phone: string }} LocalUser
 */

/**
 * @returns {Promise<LocalUser | null>}
 */
export async function getLoggedInUser() {
  return runSerializedDb(async () => {
    const database = await db();
    const row = await database.getFirstAsync(
      `SELECT u.id AS id, u.email AS email, u.name AS name, u.phone AS phone
     FROM auth_session s
     JOIN users u ON u.id = s.user_id
     WHERE s.id = 1 AND s.logged_in = 1`,
    );
    return row ? /** @type {LocalUser} */ (row) : null;
  });
}

/**
 * @param {{ email: string; password: string; name: string }} input
 * @returns {Promise<LocalUser>}
 */
export async function registerUser(input) {
  const email = input.email.trim().toLowerCase();
  const name = input.name.trim();
  if (!email || !input.password || !name) {
    throw new Error('Missing name, email, or password.');
  }

  return runSerializedDb(async () => {
    const database = await db();

    const existing = await database.getFirstAsync(
      'SELECT id FROM users WHERE email = ?',
      sanitizeSqlBindings([email]),
    );
    if (existing) {
      throw new Error('An account with this email already exists.');
    }

    const password_hash = await hashPassword(email, input.password);
    const created_at = new Date().toISOString();

    const ins = await database.runAsync(
      'INSERT INTO users (email, password_hash, name, phone, created_at) VALUES (?, ?, ?, ?, ?)',
      sanitizeSqlBindings([email, password_hash, name, '', created_at]),
    );

    await database.runAsync(
      'UPDATE auth_session SET user_id = ?, logged_in = 1 WHERE id = 1',
      sanitizeSqlBindings([ins.lastInsertRowId]),
    );

    return {
      id: ins.lastInsertRowId,
      email,
      name,
      phone: '',
    };
  });
}

/**
 * @param {{ email: string; password: string }} input
 * @returns {Promise<LocalUser>}
 */
export async function loginUser(input) {
  const email = input.email.trim().toLowerCase();
  return runSerializedDb(async () => {
    const database = await db();
    const row = await database.getFirstAsync(
      'SELECT id, email, name, phone, password_hash FROM users WHERE email = ?',
      sanitizeSqlBindings([email]),
    );
    if (!row) {
      throw new Error('Invalid email or password.');
    }

    if (typeof row.password_hash === 'string' && row.password_hash.startsWith('GOOGLE_OAUTH:')) {
      throw new Error('This account uses Google sign-in. Use Continue with Google.');
    }

    const h = await hashPassword(email, input.password);
    if (h !== row.password_hash) {
      throw new Error('Invalid email or password.');
    }

    await database.runAsync(
      'UPDATE auth_session SET user_id = ?, logged_in = 1 WHERE id = 1',
      sanitizeSqlBindings([row.id]),
    );

    return {
      id: row.id,
      email: row.email,
      name: row.name,
      phone: row.phone ?? '',
    };
  });
}

export async function logoutUser() {
  return runSerializedDb(async () => {
    const database = await db();
    await database.runAsync('UPDATE auth_session SET user_id = NULL, logged_in = 0 WHERE id = 1');
  });
}

/**
 * Sign in or register using Google (OpenID). Persists a non-password sentinel in `password_hash`
 * so password login cannot impersonate OAuth accounts.
 *
 * @param {{ sub: string; email: string; name: string }} p
 * @returns {Promise<LocalUser>}
 */
export async function signInWithGoogleUserInfo(p) {
  const sub = String(p.sub || '').trim();
  const email = String(p.email || '').trim().toLowerCase();
  const name = String(p.name || '').trim() || email.split('@')[0] || 'Google user';
  if (!sub || !email) {
    throw new Error('Google sign-in did not return a valid profile.');
  }

  return runSerializedDb(async () => {
    const database = await db();
    const row = await database.getFirstAsync(
      'SELECT id, email, name, phone, password_hash FROM users WHERE email = ?',
      sanitizeSqlBindings([email]),
    );

    const oauthHash = `GOOGLE_OAUTH:${sub}`;

    if (row) {
      if (typeof row.password_hash === 'string' && row.password_hash.startsWith('GOOGLE_OAUTH:')) {
        if (row.password_hash !== oauthHash) {
          throw new Error('This Google account does not match the saved profile for this email.');
        }
      } else {
        throw new Error('An account with this email already exists. Sign in with email and password.');
      }

      await database.runAsync(
        'UPDATE auth_session SET user_id = ?, logged_in = 1 WHERE id = 1',
        sanitizeSqlBindings([row.id]),
      );
      return {
        id: row.id,
        email: row.email,
        name: row.name,
        phone: row.phone ?? '',
      };
    }

    const created_at = new Date().toISOString();
    const ins = await database.runAsync(
      'INSERT INTO users (email, password_hash, name, phone, created_at) VALUES (?, ?, ?, ?, ?)',
      sanitizeSqlBindings([email, oauthHash, name, '', created_at]),
    );

    await database.runAsync(
      'UPDATE auth_session SET user_id = ?, logged_in = 1 WHERE id = 1',
      sanitizeSqlBindings([ins.lastInsertRowId]),
    );

    return {
      id: ins.lastInsertRowId,
      email,
      name,
      phone: '',
    };
  });
}

/**
 * @param {string} currentPassword
 * @param {string} newPassword
 * @returns {Promise<void>}
 */
export async function changeLocalPassword(currentPassword, newPassword) {
  const user = await getLoggedInUser();
  if (!user) {
    throw new Error('Not signed in.');
  }
  return runSerializedDb(async () => {
    const database = await db();
    const row = await database.getFirstAsync(
      'SELECT password_hash FROM users WHERE id = ?',
      sanitizeSqlBindings([user.id]),
    );
    if (!row?.password_hash) {
      throw new Error('Account not found.');
    }
    if (typeof row.password_hash === 'string' && row.password_hash.startsWith('GOOGLE_OAUTH:')) {
      throw new Error('Password changes are not available for Google-only accounts.');
    }
    const curHash = await hashPassword(user.email, currentPassword);
    if (curHash !== row.password_hash) {
      throw new Error('Current password is incorrect.');
    }
    const newHash = await hashPassword(user.email, newPassword);
    await database.runAsync(
      'UPDATE users SET password_hash = ? WHERE id = ?',
      sanitizeSqlBindings([newHash, user.id]),
    );
  });
}

/**
 * @param {string} password
 * @returns {Promise<void>}
 */
export async function deleteLocalAccount(password) {
  const user = await getLoggedInUser();
  if (!user) {
    throw new Error('Not signed in.');
  }
  return runSerializedDb(async () => {
    const database = await db();
    const row = await database.getFirstAsync(
      'SELECT password_hash FROM users WHERE id = ?',
      sanitizeSqlBindings([user.id]),
    );
    if (!row?.password_hash) {
      throw new Error('Account not found.');
    }
    if (typeof row.password_hash === 'string' && row.password_hash.startsWith('GOOGLE_OAUTH:')) {
      throw new Error('Google accounts cannot be deleted with a password here. Contact support or clear app data.');
    }
    const h = await hashPassword(user.email, password);
    if (h !== row.password_hash) {
      throw new Error('Password is incorrect.');
    }

    await database.runAsync('DELETE FROM users WHERE id = ?', sanitizeSqlBindings([user.id]));
    await database.runAsync(
      'UPDATE auth_session SET user_id = NULL, logged_in = 0 WHERE id = 1',
    );
  });
}

/**
 * @param {{ name?: string; email?: string; phone?: string }} partial
 * @returns {Promise<void>}
 */
export async function updateLocalUserProfile(partial) {
  const user = await getLoggedInUser();
  if (!user) {
    throw new Error('Not signed in.');
  }
  return runSerializedDb(async () => {
    const database = await db();
    const cur = await database.getFirstAsync(
      'SELECT name, email, phone FROM users WHERE id = ?',
      sanitizeSqlBindings([user.id]),
    );
    if (!cur) {
      throw new Error('Account not found.');
    }

    const name = partial.name !== undefined ? String(partial.name).trim() : cur.name;
    const email = partial.email !== undefined ? String(partial.email).trim().toLowerCase() : cur.email;
    const phone = partial.phone !== undefined ? String(partial.phone).trim() : cur.phone;

    if (partial.email !== undefined && email !== cur.email) {
      const taken = await database.getFirstAsync(
        'SELECT id FROM users WHERE email = ? AND id != ?',
        sanitizeSqlBindings([email, user.id]),
      );
      if (taken) {
        throw new Error('That email is already in use.');
      }
    }

    await database.runAsync(
      'UPDATE users SET name = ?, email = ?, phone = ? WHERE id = ?',
      sanitizeSqlBindings([name, email, phone, user.id]),
    );
  });
}
