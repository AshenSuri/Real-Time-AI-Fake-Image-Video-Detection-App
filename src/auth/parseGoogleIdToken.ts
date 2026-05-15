/**
 * Decodes Google OIDC `id_token` JWT payload (no signature verification — acceptable here
 * because the token was obtained via expo-auth-session from Google's authorization server).
 */

import { Buffer } from 'buffer';

export type GoogleIdTokenClaims = {
  sub?: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
};

export function parseGoogleIdTokenPayload(idToken: string): GoogleIdTokenClaims | null {
  try {
    const parts = idToken.split('.');
    if (parts.length < 2 || typeof parts[1] !== 'string') return null;
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const pad = '='.repeat((4 - (b64.length % 4)) % 4);
    const json = Buffer.from(b64 + pad, 'base64').toString('utf8');
    const data = JSON.parse(json) as unknown;
    return data && typeof data === 'object' ? (data as GoogleIdTokenClaims) : null;
  } catch {
    return null;
  }
}
