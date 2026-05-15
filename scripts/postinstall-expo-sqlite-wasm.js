/**
 * The npm package `expo-sqlite` omits `web/wa-sqlite/wa-sqlite.wasm`, which breaks
 * Metro when bundling for web. We vendor the binary under `assets/expo-sqlite/` and
 * copy it into `node_modules` after install.
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const src = path.join(root, 'assets', 'expo-sqlite', 'wa-sqlite.wasm');
const destDir = path.join(root, 'node_modules', 'expo-sqlite', 'web', 'wa-sqlite');
const dest = path.join(destDir, 'wa-sqlite.wasm');

function main() {
  if (!fs.existsSync(src)) {
    console.warn(
      '[postinstall-expo-sqlite-wasm] Skip: vendored wasm not found at',
      src,
      '\n  Web builds may fail until this file is added (see script comment).',
    );
    return;
  }

  try {
    fs.mkdirSync(destDir, { recursive: true });
    fs.copyFileSync(src, dest);
    console.log('[postinstall-expo-sqlite-wasm] Copied wa-sqlite.wasm into expo-sqlite.');
  } catch (e) {
    console.warn('[postinstall-expo-sqlite-wasm] Copy failed:', e?.message ?? e);
  }
}

main();
