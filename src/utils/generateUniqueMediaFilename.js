/**
 * Unique filenames under app `fact_checks/` for images and videos.
 * @param {string} sourceUri
 * @param {'image' | 'video'} mediaType
 * @returns {string}
 */
export function generateUniqueMediaFilename(sourceUri, mediaType) {
  const lower = (sourceUri || '').toLowerCase();
  let ext = mediaType === 'video' ? 'mp4' : 'jpg';

  if (mediaType === 'video') {
    if (lower.endsWith('.mov') || lower.includes('.mov')) ext = 'mov';
    else if (lower.endsWith('.webm') || lower.includes('.webm')) ext = 'webm';
    else if (lower.endsWith('.m4v')) ext = 'm4v';
  } else {
    if (lower.endsWith('.png') || lower.includes('.png')) ext = 'png';
    else if (lower.endsWith('.webp') || lower.includes('.webp')) ext = 'webp';
    else if (lower.endsWith('.heic') || lower.includes('.heic')) ext = 'heic';
    else if (lower.endsWith('.jpeg')) ext = 'jpeg';
  }

  const suffix = Math.random().toString(36).slice(2, 10);
  const prefix = mediaType === 'video' ? 'fcv' : 'fci';
  return `${prefix}_${Date.now()}_${suffix}.${ext}`;
}
