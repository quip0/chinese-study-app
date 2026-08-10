// Shared source-caching download helper for the build-* scripts.
//
// Every upstream file lands in data/sources/ and is reused on later runs, so a
// rebuild works offline once the sources have been fetched. `npm run data --
// --refresh` (or any --refresh on the argv) re-downloads them.

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { execFileSync } = require('child_process');

const DATA = path.join(__dirname, '..', '..', 'data');
const SRC = path.join(DATA, 'sources');

const refresh = process.argv.includes('--refresh');

// Returns the file's text, downloading it into data/sources/<name> first if it
// isn't cached. `gunzip` un-gzips the response before caching, so the cache is
// always plain text and the callers never think about compression.
function source(name, url, { gunzip = false } = {}) {
  const file = path.join(SRC, name);
  if (fs.existsSync(file) && !refresh) return fs.readFileSync(file, 'utf8');
  fs.mkdirSync(SRC, { recursive: true });
  console.log(`  downloading ${url}`);
  const raw = execFileSync('curl', ['-sSL', '--max-time', '900', url], { maxBuffer: 1 << 30 });
  const text = (gunzip ? zlib.gunzipSync(raw) : raw).toString('utf8');
  fs.writeFileSync(file, text);
  return text;
}

// Same, but for sources too large to hold in memory or to keep around — the
// raw download is distilled to a small cache file by `distill` and then
// deleted. Later builds read only the distilled cache, so the 550 MB Wiktionary
// extract costs its download once and 400 KB of disk forever.
async function distilled(cacheName, rawName, url, distill) {
  const cache = path.join(SRC, cacheName);
  if (fs.existsSync(cache) && !refresh) return fs.readFileSync(cache, 'utf8');
  const raw = path.join(SRC, rawName);
  if (!fs.existsSync(raw) || refresh) {
    fs.mkdirSync(SRC, { recursive: true });
    console.log(`  downloading ${url}`);
    // Streamed to disk rather than through a Buffer: this one is ~550 MB.
    execFileSync('curl', ['-sSL', '--max-time', '1800', '-o', raw, url], { stdio: 'inherit' });
  }
  console.log(`  distilling ${rawName} -> ${cacheName}`);
  const text = await distill(raw);
  fs.writeFileSync(cache, text);
  fs.rmSync(raw, { force: true });
  return text;
}

module.exports = { source, distilled, refresh, DATA, SRC };
