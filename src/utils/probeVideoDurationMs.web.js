/** @returns {Promise<number | null>} Duration in milliseconds, or null */

function probeWithVideo(uri) {
  return new Promise((resolve) => {
    if (typeof document === 'undefined') {
      resolve(null);
      return;
    }
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.setAttribute('playsinline', '');
    const done = () => {
      v.removeAttribute('src');
      v.src = '';
      v.load();
    };
    const fail = () => {
      done();
      resolve(null);
    };
    const ok = () => {
      const d = typeof v.duration === 'number' && Number.isFinite(v.duration) ? v.duration * 1000 : null;
      done();
      resolve(d != null && d > 0 ? d : null);
    };
    const t = window.setTimeout(fail, 12000);
    v.onloadedmetadata = () => {
      window.clearTimeout(t);
      ok();
    };
    v.onerror = () => {
      window.clearTimeout(t);
      fail();
    };
    if (!/^https?:\/\//i.test(uri)) {
      v.preload = 'metadata';
    } else {
      v.crossOrigin = 'anonymous';
      v.preload = 'metadata';
    }
    v.muted = true;
    v.src = uri;
    try {
      v.load();
    } catch {
      window.clearTimeout(t);
      fail();
    }
  });
}

/**
 * @param {string | string[]} uris Tried in order (or a single URI string)
 * @returns {Promise<number | null>}
 */
export async function probeVideoDurationMs(uris) {
  const list = Array.isArray(uris) ? uris : typeof uris === 'string' && uris ? [uris] : [];
  for (const u of list) {
    if (typeof u !== 'string' || !u) continue;
    const d = await probeWithVideo(u);
    if (d != null) return d;
  }
  return null;
}
