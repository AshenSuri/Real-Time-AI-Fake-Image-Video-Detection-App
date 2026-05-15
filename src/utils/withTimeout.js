/**
 * @template T
 * @param {() => Promise<T>} fn
 * @param {number} timeoutMs
 * @param {{ onTimeout?: () => void }} [opts]
 * @returns {Promise<T>}
 */
export async function withTimeout(fn, timeoutMs, opts = {}) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => {
      opts.onTimeout?.();
      reject(Object.assign(new Error('Operation timed out'), { code: 'TIMEOUT', timeoutMs }));
    }, timeoutMs);
    Promise.resolve(fn())
      .then((v) => {
        clearTimeout(t);
        resolve(v);
      })
      .catch((e) => {
        clearTimeout(t);
        reject(e);
      });
  });
}
