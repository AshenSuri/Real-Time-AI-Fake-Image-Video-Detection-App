import { Platform } from 'react-native';
import * as LegacyFileSystem from 'expo-file-system/legacy';

export function guessImageMimeFromUri(uri: string): 'image/jpeg' | 'image/png' | 'image/webp' {
  const lower = uri.split('?')[0]?.toLowerCase() ?? '';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}

async function blobOrRemoteToBase64(uri: string): Promise<{ base64: string; mimeType: string }> {
  const res = await fetch(uri);
  if (!res.ok) {
    throw new Error(`Could not read image bytes (${res.status})`);
  }
  const blob = await res.blob();
  const sniff = blob.type?.split(';')[0]?.trim().toLowerCase() ?? '';
  const mimeGuess =
    sniff === 'image/png' || sniff === 'image/webp' ? sniff : guessImageMimeFromUri(uri);
  const mimeType = mimeGuess as 'image/jpeg' | 'image/png' | 'image/webp';

  let binary: Uint8Array;
  if (typeof TextDecoder !== 'undefined' && 'arrayBuffer' in blob) {
    const buf = await blob.arrayBuffer();
    binary = new Uint8Array(buf);
  } else {
    throw new Error('Blob.arrayBuffer unsupported in this environment');
  }

  /** Avoid stack blow-ups on RN web for large buffers */
  const chunkSize = 0x8000;
  let text = '';
  for (let i = 0; i < binary.length; i += chunkSize) {
    const chunk = binary.subarray(i, i + chunkSize);
    text += String.fromCharCode.apply(null, Array.from(chunk) as unknown as number[]);
  }
  if (typeof btoa === 'undefined') {
    throw new Error('btoa is not available — cannot encode image for API');
  }
  const base64 = btoa(text);

  return { base64, mimeType };
}

export async function readLocalImageAsBase64(uri: string): Promise<{ base64: string; mimeType: string }> {
  const lowered = uri.toLowerCase();

  /** Web blobs / HTTPS often cannot use Expo FileSystem's Base64 encoder. */
  if (
    Platform.OS === 'web' &&
    (lowered.startsWith('blob:') || lowered.startsWith('data:') || /^https?:/i.test(uri))
  ) {
    return blobOrRemoteToBase64(uri);
  }

  /** data: URLs everywhere */
  if (lowered.startsWith('data:image')) {
    return blobOrRemoteToBase64(uri);
  }

  try {
    const base64 = await LegacyFileSystem.readAsStringAsync(uri, {
      encoding: LegacyFileSystem.EncodingType.Base64,
    });
    return {
      base64,
      mimeType: guessImageMimeFromUri(uri),
    };
  } catch (e) {
    /** Fallback: some platforms reject file:// thumbnails — try fetch for http(s)/blob/data. */
    if (/^blob:|^data:|^https?:/i.test(uri)) {
      return blobOrRemoteToBase64(uri);
    }
    throw e instanceof Error ? e : new Error(String(e));
  }
}
