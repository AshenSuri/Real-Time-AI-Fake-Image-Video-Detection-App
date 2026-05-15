/**
 * Gives `classifyImage` a readable local URI. Remote images are downloaded to app cache once.
 */

import * as LegacyFileSystem from 'expo-file-system/legacy';

export async function resolveImageUriForClassification(uri: string): Promise<string> {
  if (!/^https?:\/\//i.test(uri)) {
    return uri;
  }
  const base = LegacyFileSystem.cacheDirectory ?? '';
  const dir = `${base}classification-uri-cache/`;
  await LegacyFileSystem.makeDirectoryAsync(dir, { intermediates: true }).catch(() => {});
  const path = `${dir}${Date.now()}-${uri.split('/').pop()?.split('?')[0] ?? 'image'}`;
  const { uri: localUri } = await LegacyFileSystem.downloadAsync(uri, path);
  return localUri;
}
