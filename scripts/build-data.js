// Regenerates data/characters.json — the 3000 most common simplified hanzi,
// in frequency order, each with pinyin, definition, radical, stroke count and
// HSK level.
//
// Two upstream sources, both cached under data/sources/ so a rebuild works
// offline once they've been fetched:
//
//   hanzi_db.csv  ruddfawcett/hanziDB.csv — Jun Da's Modern Chinese Character
//                 Frequency List (9900 chars) joined to radical/stroke/HSK data.
//                 This is what supplies the frequency ranking.
//   cedict.txt    CC-CEDICT (CC BY-SA 4.0) — only used to fill the ~40 entries
//                 in the top 3000 whose hanziDB definition is blank.
//   STCharacters  OpenCC's simplified→traditional character table (Apache-2.0),
//   TWVariants    plus its Taiwan-variant layer, together supplying `trad`.
//                 STCharacters alone yields the mainland "orthodox" traditional
//                 forms (为→爲, 里→裏, 众→衆); TWVariants maps those onto the
//                 Taiwan/HK standard (為, 裡, 眾) that traditional-character
//                 learners actually read. Composing the two is what OpenCC's
//                 own `s2tw` configuration does.
//
// CC-CEDICT also carries traditional forms, but its trad/simp pairs are per
// *entry*, so collecting them per character yields obscure variants ahead of
// the standard form (和 → 咊, 以 → 㕥). OpenCC's table is curated and ordered
// with the preferred conversion first, which is what the toggle needs.
//
// The generated JSON is committed, so the app never needs the network. Rerun
// with `npm run data` (add --refresh to re-download the sources).

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { execFileSync } = require('child_process');

const COUNT = 3000;

const DATA = path.join(__dirname, '..', 'data');
const SRC = path.join(DATA, 'sources');
const OUT = path.join(DATA, 'characters.json');

const HANZI_DB_URL = 'https://raw.githubusercontent.com/ruddfawcett/hanziDB.csv/master/hanzi_db.csv';
const CEDICT_URL = 'https://www.mdbg.net/chinese/export/cedict/cedict_1_0_ts_utf-8_mdbg.txt.gz';
const OPENCC = 'https://raw.githubusercontent.com/BYVoid/OpenCC/master/data/dictionary';
const OPENCC_ST_URL = `${OPENCC}/STCharacters.txt`;
const OPENCC_TW_URL = `${OPENCC}/TWVariants.txt`;

const refresh = process.argv.includes('--refresh');

function fetchTo(url, file, { gunzip = false } = {}) {
  if (fs.existsSync(file) && !refresh) return fs.readFileSync(file, 'utf8');
  fs.mkdirSync(SRC, { recursive: true });
  console.log(`build-data: downloading ${url}`);
  const raw = execFileSync('curl', ['-sSL', url], { maxBuffer: 1 << 28 });
  const text = (gunzip ? zlib.gunzipSync(raw) : raw).toString('utf8');
  fs.writeFileSync(file, text);
  return text;
}

// Minimal RFC-4180 splitter: hanziDB quotes any definition containing a comma.
function splitCsvLine(line) {
  const out = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; }   // escaped quote
        else quoted = false;
      } else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

// simplified -> first definition gloss, for single-character entries only.
function cedictIndex(text) {
  const map = new Map();
  // trad simp [pin1 yin1] /sense/sense/
  const re = /^(\S+)\s+(\S+)\s+\[([^\]]*)\]\s+\/(.+)\/\s*$/;
  for (const line of text.split('\n')) {
    if (!line || line[0] === '#') continue;
    const m = re.exec(line);
    if (!m) continue;
    const simp = m[2];
    if ([...simp].length !== 1) continue;
    if (map.has(simp)) continue;                        // keep the first (primary) sense
    const senses = m[4].split('/')
      // Drop cross-references and variant pointers — they gloss nothing.
      .filter(s => s && !/^(variant of|old variant of|see |used in |surname )/i.test(s));
    if (!senses.length) continue;
    map.set(simp, senses.slice(0, 3).join('; '));
  }
  return map;
}

const csv = fetchTo(HANZI_DB_URL, path.join(SRC, 'hanzi_db.csv'));
const lines = csv.trim().split('\n');
const header = splitCsvLine(lines[0]);
const col = Object.fromEntries(header.map((h, i) => [h.trim(), i]));

for (const need of ['frequency_rank', 'character', 'pinyin', 'definition', 'radical', 'stroke_count', 'hsk_level']) {
  if (!(need in col)) throw new Error(`build-data: hanzi_db.csv is missing column "${need}"`);
}

const rows = lines.slice(1).map(splitCsvLine)
  .filter(f => f.length >= header.length)
  .map(f => ({
    rank: Number(f[col.frequency_rank]),
    char: f[col.character].trim(),
    pinyin: f[col.pinyin].trim(),
    def: f[col.definition].trim(),
    radical: f[col.radical].trim(),
    strokes: Number(f[col.stroke_count]),
    hsk: f[col.hsk_level].trim() ? Number(f[col.hsk_level]) : null,
  }))
  .sort((a, b) => a.rank - b.rank)
  .slice(0, COUNT);

if (rows.length !== COUNT) throw new Error(`build-data: expected ${COUNT} rows, got ${rows.length}`);
rows.forEach((r, i) => {
  if (r.rank !== i + 1) throw new Error(`build-data: rank gap at ${i + 1} (saw ${r.rank})`);
  if ([...r.char].length !== 1) throw new Error(`build-data: bad character at rank ${r.rank}: ${r.char}`);
});

const cedict = cedictIndex(fetchTo(CEDICT_URL, path.join(SRC, 'cedict.txt'), { gunzip: true }));
let filled = 0;
for (const r of rows) {
  if (r.def) continue;
  const d = cedict.get(r.char);
  if (d) { r.def = d; filled++; }
}
const stillBlank = rows.filter(r => !r.def);
for (const r of stillBlank) r.def = '(no gloss)';

// Both OpenCC files share the format `key<TAB>value1 value2 ...`, preferred
// value first. A character absent from a table passes through unchanged.
function openccTable(text) {
  const map = new Map();
  for (const line of text.split('\n')) {
    if (!line || line[0] === '#') continue;
    const tab = line.indexOf('\t');
    if (tab === -1) continue;
    const key = line.slice(0, tab);
    const vals = line.slice(tab + 1).trim().split(/\s+/).filter(Boolean);
    if ([...key].length === 1 && vals.length) map.set(key, vals);
  }
  return map;
}

const st = openccTable(fetchTo(OPENCC_ST_URL, path.join(SRC, 'STCharacters.txt')));
const tw = openccTable(fetchTo(OPENCC_TW_URL, path.join(SRC, 'TWVariants.txt')));
if (st.size < 3000) throw new Error(`build-data: STCharacters.txt looks truncated (${st.size} entries)`);
// TWVariants is genuinely tiny — around 40 entries — so the guard only catches
// an empty or error-page download, not a short-but-valid file.
if (tw.size < 20) throw new Error(`build-data: TWVariants.txt looks truncated (${tw.size} entries)`);

// 爲 -> 為. Only the first value: TWVariants' extra values are alternates, not
// preferences, and one canonical Taiwan form per character is what we want.
const toTW = ch => tw.get(ch)?.[0] || ch;

// `trad` is omitted when the character is identical in both scripts, which is
// true of 1800-odd of the 3000 — it keeps the file meaningfully smaller and
// lets the renderer fall back to `char` with a single `??`.
let differing = 0;
let variants = 0;
for (const r of rows) {
  const t = st.get(r.char);
  if (!t) continue;
  // Map through TWVariants, then dedupe — two orthodox forms can collapse onto
  // the same Taiwan form and would otherwise be listed twice.
  const forms = [...new Set(t.map(toTW))];
  if (forms.length === 1 && forms[0] === r.char) continue;
  r.trad = forms;
  differing++;
  if (forms.length > 1) variants++;
}

fs.mkdirSync(DATA, { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(rows));

console.log(`build-data: wrote ${rows.length} characters to ${path.relative(process.cwd(), OUT)}`);
console.log(`build-data: filled ${filled} blank definitions from CC-CEDICT` +
  (stillBlank.length ? `, ${stillBlank.length} still blank` : ''));
console.log(`build-data: ${differing} characters differ in traditional (${variants} with several variants)`);
