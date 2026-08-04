'use strict';

// The whole UI is one screen: a frequency-ordered grid of the 3000 commonest
// characters, colored by status, over a summary of how much of it is covered.
// Marking is the hot path, so it is built around a selection (click, ⇧click,
// arrows) that 1/2/3 apply a status to in bulk.

const BANDS = [
  { label: '1–1000', from: 1, to: 1000 },
  { label: '1001–2000', from: 1001, to: 2000 },
  { label: '2001–3000', from: 2001, to: 3000 },
];

const STATUSES = ['unknown', 'learning', 'known'];

const $ = id => document.getElementById(id);

let chars = [];              // [{ rank, char, pinyin, def, radical, strokes, hsk }]
let progress = {};           // char -> { status, ts }
let view = [];               // the currently visible subset of `chars`
let cells = [];              // view index -> the rendered element
let filter = 'all';
let query = '';
let script = 'simplified';   // which forms the grid and detail panel display
let anchor = null;           // view index where the current selection started
let cursor = null;           // view index of the moving end (and of the detail panel)

const statusOf = c => progress[c]?.status || 'unknown';

// ---------- script ----------
//
// Progress is always keyed by the SIMPLIFIED character, whichever script is on
// screen — the toggle is a display choice, not a different set of characters to
// learn. So `c.char` stays the identity everywhere and only rendering consults
// `glyphOf`. 1188 of the 3000 have a distinct traditional form; the rest are
// written identically and carry no `trad` field at all.

const glyphOf = c => (script === 'traditional' && c.trad ? c.trad[0] : c.char);

function applyScriptChrome() {
  document.body.classList.toggle('trad', script === 'traditional');
  for (const el of $('script').children) el.classList.toggle('on', el.dataset.script === script);
}

function setScript(next) {
  if (next === script) return;
  script = next;
  window.cstudy.setPrefs({ script });
  applyScriptChrome();
  // Only the glyphs change — status, order and filtering are script-agnostic,
  // so repaint the text in place rather than rebuilding the grid.
  for (let i = 0; i < cells.length; i++) cells[i].textContent = glyphOf(view[i]);
  renderDetail();
}

// ---------- audio ----------
//
// Pronunciation comes from the macOS voices Chromium exposes through
// speechSynthesis. Every Chinese voice on this machine reports localService,
// so this stays offline and needs no bundled audio.
//
// Caveat worth knowing: the engine is given the character, not our pinyin, so
// for a 多音字 read in isolation it picks its own reading — 发 may come out fā
// (send) when the panel shows the hair sense. Speaking the character is still
// the better trade: pinyin text gets read as letters, and the character is what
// carries tone and any context the engine does use.

// Voices macOS names the same way in both regions; these are the clearest of
// the defaults. Anything else in the right language is an acceptable fallback.
const PREFERRED = { 'zh-CN': ['Tingting', 'Sinji'], 'zh-TW': ['Meijia'] };

let voices = [];
let autoplay = false;

const langFor = () => (script === 'traditional' ? 'zh-TW' : 'zh-CN');

function loadVoices() {
  try { voices = window.speechSynthesis.getVoices() || []; } catch { voices = []; }
}

function pickVoice() {
  const lang = langFor();
  // Some platforms report zh_CN with an underscore.
  const inLang = voices.filter(v => v.lang && v.lang.replace('_', '-') === lang);
  for (const name of PREFERRED[lang] || []) {
    const hit = inLang.find(v => v.name === name);
    if (hit) return hit;
  }
  return inLang[0] || voices.find(v => /^zh/i.test(v.lang || '')) || null;
}

function speak(c) {
  if (!c || !window.speechSynthesis) return;
  if (!voices.length) loadVoices();
  const voice = pickVoice();
  if (!voice) return;                 // no Chinese voice installed; stay silent
  // Arrow-key navigation outruns playback, so drop whatever is still speaking
  // rather than queueing a backlog behind the cursor.
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(glyphOf(c));
  u.voice = voice;
  u.lang = voice.lang;
  u.rate = 0.9;                       // single syllables go by fast at 1.0
  window.speechSynthesis.speak(u);
}

const speakCursor = () => { if (cursor !== null) speak(view[cursor]); };

function setAutoplay(on) {
  autoplay = on;
  const b = $('autoplay');
  b.classList.toggle('on', on);
  b.setAttribute('aria-pressed', String(on));
  if (!on) window.speechSynthesis?.cancel();
}

// ---------- selection ----------

function selectionRange() {
  if (anchor === null || cursor === null) return null;
  return [Math.min(anchor, cursor), Math.max(anchor, cursor)];
}

function selectedChars() {
  const r = selectionRange();
  if (!r) return [];
  return view.slice(r[0], r[1] + 1).map(c => c.char);
}

function setCursor(i, extend) {
  if (!view.length) { anchor = cursor = null; return; }
  cursor = Math.max(0, Math.min(view.length - 1, i));
  if (!extend || anchor === null) anchor = cursor;
  paintSelection();
  cells[cursor]?.scrollIntoView({ block: 'nearest' });
  renderDetail();
  renderSelInfo();
  // Only the moving end is spoken, so extending a range doesn't read it aloud.
  if (autoplay) speak(view[cursor]);
}

function paintSelection() {
  const r = selectionRange();
  for (let i = 0; i < cells.length; i++) {
    const el = cells[i];
    const on = r && i >= r[0] && i <= r[1];
    el.classList.toggle('sel', !!on);
    el.classList.toggle('cursor', i === cursor);
  }
}

// ---------- marking ----------

async function mark(status) {
  const targets = selectedChars();
  if (!targets.length) return;
  progress = await window.cstudy.setStatus(targets, status);
  const r = selectionRange();
  // Only the affected cells changed color — repaint those, not the whole grid.
  for (let i = r[0]; i <= r[1]; i++) applyStatusClass(cells[i], view[i].char);
  renderSummary();
  renderDetail();
  // A status filter is active and these no longer match: drop them from view.
  if (filter !== 'all') renderGrid({ keepCursor: true });
}

function cycle() {
  const r = selectionRange();
  if (!r) return;
  const next = STATUSES[(STATUSES.indexOf(statusOf(view[r[0]].char)) + 1) % STATUSES.length];
  mark(next);
}

// ---------- rendering ----------

function applyStatusClass(el, char) {
  if (!el) return;
  const s = statusOf(char);
  el.classList.remove('s-unknown', 's-learning', 's-known');
  el.classList.add(`s-${s}`);
  el.setAttribute('aria-label', `${char} — ${s}`);
}

function matches(c) {
  if (filter !== 'all' && statusOf(c.char) !== filter) return false;
  if (!query) return true;
  const q = query.toLowerCase();
  // Both scripts always match, regardless of which one is being displayed —
  // pasting a traditional character should find it even in simplified mode.
  return c.char.includes(query) ||
    (c.trad && c.trad.some(t => t.includes(query))) ||
    c.pinyin.toLowerCase().includes(q) ||
    stripTones(c.pinyin).includes(q) ||
    c.def.toLowerCase().includes(q) ||
    String(c.rank) === query;
}

// So typing "cun" finds "cǔn" — the tone marks are the only thing in the way.
const TONED = 'āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜü';
const PLAIN = 'aaaaeeeeiiiioooouuuuuuuuu';
function stripTones(s) {
  let out = '';
  for (const ch of s.toLowerCase()) {
    const i = TONED.indexOf(ch);
    out += i === -1 ? ch : PLAIN[i];
  }
  return out;
}

function renderGrid({ keepCursor = false } = {}) {
  const prevChar = keepCursor && cursor !== null ? view[cursor]?.char : null;

  view = chars.filter(matches);

  const frag = document.createDocumentFragment();
  cells = view.map((c, i) => {
    const el = document.createElement('button');
    el.className = 'cell';
    el.textContent = glyphOf(c);
    el.dataset.i = i;
    el.title = `${c.rank}. ${c.char}${c.trad ? ` / ${c.trad.join(' ')}` : ''} ${c.pinyin} — ${c.def}`;
    applyStatusClass(el, c.char);
    frag.appendChild(el);
    return el;
  });

  const grid = $('grid');
  grid.replaceChildren(frag);

  // Keep the cursor on the same character across a re-filter when we can;
  // otherwise clamp it into the new, shorter view.
  if (!view.length) {
    anchor = cursor = null;
  } else if (prevChar) {
    const at = view.findIndex(c => c.char === prevChar);
    anchor = cursor = at === -1 ? Math.min(cursor ?? 0, view.length - 1) : at;
  } else if (cursor !== null) {
    anchor = cursor = Math.min(cursor, view.length - 1);
  }

  paintSelection();
  renderDetail();
  renderSelInfo();
  $('count').textContent = view.length === chars.length
    ? `${chars.length} characters`
    : `${view.length} of ${chars.length}`;
}

function tally(from, to) {
  let known = 0, learning = 0;
  for (let r = from; r <= to; r++) {
    const s = statusOf(chars[r - 1].char);
    if (s === 'known') known++;
    else if (s === 'learning') learning++;
  }
  return { known, learning, total: to - from + 1 };
}

function renderSummary() {
  const all = tally(1, chars.length);
  const pct = all.total ? (all.known / all.total) * 100 : 0;

  $('headline').textContent = `${all.known} / ${all.total} known · ${pct.toFixed(1)}%`;

  const bar = document.querySelector('#overall .bar');
  bar.querySelector('.known').style.width = `${pct}%`;
  bar.querySelector('.learning').style.width = `${(all.learning / all.total) * 100}%`;

  $('overall-legend').innerHTML = '';
  for (const [cls, n, label] of [
    ['known', all.known, 'known'],
    ['learning', all.learning, 'learning'],
    ['unknown', all.total - all.known - all.learning, 'unknown'],
  ]) {
    const s = document.createElement('span');
    s.className = 'key';
    s.innerHTML = `<i class="sw s-${cls}"></i>${n} ${label}`;
    $('overall-legend').appendChild(s);
  }

  const bands = $('bands');
  bands.innerHTML = '';
  for (const b of BANDS) {
    const t = tally(b.from, b.to);
    const row = document.createElement('div');
    row.className = 'band';

    const label = document.createElement('span');
    label.className = 'band-label';
    label.textContent = b.label;

    // Widths are assigned through the CSSOM rather than a style="" attribute in
    // an innerHTML string: the page's CSP omits 'unsafe-inline', which blocks
    // inline style attributes outright and left these bars permanently empty.
    const bar = document.createElement('span');
    bar.className = 'bar';
    for (const [cls, n] of [['known', t.known], ['learning', t.learning]]) {
      const seg = document.createElement('span');
      seg.className = cls;
      seg.style.width = `${(n / t.total) * 100}%`;
      bar.appendChild(seg);
    }

    const num = document.createElement('span');
    num.className = 'band-num';
    num.textContent = `${t.known}/${t.total}`;

    row.append(label, bar, num);
    bands.appendChild(row);
  }
}

function renderDetail() {
  const panel = $('detail');
  if (cursor === null || !view[cursor]) { panel.hidden = true; return; }
  const c = view[cursor];
  const s = statusOf(c.char);
  const entry = progress[c.char];

  panel.hidden = false;
  panel.innerHTML = '';

  const glyph = document.createElement('div');
  glyph.className = `glyph s-${s}`;
  glyph.textContent = glyphOf(c);
  glyph.title = 'Play pronunciation (S)';
  glyph.addEventListener('click', () => speak(c));
  panel.appendChild(glyph);

  // Show the counterpart form under the glyph, so the character's other script
  // is always one glance away instead of requiring a toggle.
  if (c.trad) {
    const other = document.createElement('div');
    other.className = 'd-other';
    other.textContent = script === 'traditional'
      ? `简 ${c.char}`
      : `繁 ${c.trad[0]}`;
    // 229 characters merge several traditional forms into one simplified one
    // (发 is both 發 and 髮). Naming the rest avoids implying a 1:1 mapping.
    if (script === 'simplified' && c.trad.length > 1) {
      other.textContent += ` (also ${c.trad.slice(1).join(' ')})`;
    }
    panel.appendChild(other);
  }

  const pinyin = document.createElement('div');
  pinyin.className = 'd-pinyin';
  pinyin.textContent = c.pinyin;
  panel.appendChild(pinyin);

  const def = document.createElement('div');
  def.className = 'd-def';
  def.textContent = c.def;
  panel.appendChild(def);

  const rows = [
    ['rank', `#${c.rank}`],
    ['radical', c.radical],
    ['strokes', String(c.strokes)],
    ['HSK', c.hsk ? String(c.hsk) : '—'],
    ['status', s],
  ];
  if (entry?.ts) rows.push(['marked', new Date(entry.ts).toLocaleDateString()]);

  const dl = document.createElement('dl');
  for (const [k, v] of rows) {
    const dt = document.createElement('dt');
    dt.textContent = k;
    const dd = document.createElement('dd');
    dd.textContent = v;
    dl.append(dt, dd);
  }
  panel.appendChild(dl);

  const btns = document.createElement('div');
  btns.className = 'd-actions';
  for (const st of STATUSES) {
    const b = document.createElement('button');
    b.textContent = st;
    b.className = `mark s-${st}${st === s ? ' on' : ''}`;
    b.addEventListener('click', () => mark(st));
    btns.appendChild(b);
  }
  panel.appendChild(btns);
}

function renderSelInfo() {
  const r = selectionRange();
  const n = r ? r[1] - r[0] + 1 : 0;
  $('selinfo').textContent = n > 1 ? `${n} selected` : '';
}

// ---------- events ----------

$('grid').addEventListener('mousedown', e => {
  const cell = e.target.closest('.cell');
  if (!cell) return;
  e.preventDefault();                       // keep focus on the grid for key handling
  $('grid').focus();
  setCursor(Number(cell.dataset.i), e.shiftKey);
});

$('grid').addEventListener('dblclick', e => {
  if (e.target.closest('.cell')) cycle();
});

$('filters').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  filter = b.dataset.filter;
  for (const el of $('filters').children) el.classList.toggle('on', el === b);
  renderGrid({ keepCursor: true });
});

$('script').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (b) setScript(b.dataset.script);
});

$('autoplay').addEventListener('click', () => {
  setAutoplay(!autoplay);
  window.cstudy.setPrefs({ autoplay });
  if (autoplay) speakCursor();          // confirm it's on by actually speaking
});

window.cstudy.onToggleScript(() => {
  setScript(script === 'simplified' ? 'traditional' : 'simplified');
});

let searchTimer = null;
$('search').addEventListener('input', e => {
  clearTimeout(searchTimer);
  const v = e.target.value.trim();
  // Re-filtering rebuilds 3000 nodes; debounce so fast typing doesn't stutter.
  searchTimer = setTimeout(() => { query = v; renderGrid({ keepCursor: true }); }, 120);
});

$('search').addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    e.target.value = '';
    query = '';
    renderGrid({ keepCursor: true });
    $('grid').focus();
  } else if (e.key === 'Enter') {
    $('grid').focus();
    if (view.length && cursor === null) setCursor(0, false);
  }
});

$('export').addEventListener('click', () => window.cstudy.exportProgress());
$('import').addEventListener('click', async () => {
  const p = await window.cstudy.importProgress();
  if (p) { progress = p; renderGrid({ keepCursor: true }); renderSummary(); }
});

window.cstudy.onProgressReplaced(p => {
  progress = p;
  renderGrid({ keepCursor: true });
  renderSummary();
});

// How many cells fit on a row — needed for up/down, and it changes with the
// window, so it is measured from layout rather than hard-coded.
function perRow() {
  if (cells.length < 2) return 1;
  const top = cells[0].offsetTop;
  let n = 1;
  while (n < cells.length && cells[n].offsetTop === top) n++;
  return n;
}

document.addEventListener('keydown', e => {
  const typing = e.target instanceof HTMLInputElement;

  if (e.key === '/' && !typing) { e.preventDefault(); $('search').focus(); return; }
  if (typing) return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;

  if (e.key === '1') { e.preventDefault(); mark('unknown'); return; }
  if (e.key === '2') { e.preventDefault(); mark('learning'); return; }
  if (e.key === '3') { e.preventDefault(); mark('known'); return; }
  if (e.key === ' ') { e.preventDefault(); cycle(); return; }
  if (e.key === 's' || e.key === 'S') { e.preventDefault(); speakCursor(); return; }
  if (e.key === 'a' || e.key === 'A') {
    e.preventDefault();
    setAutoplay(!autoplay);
    window.cstudy.setPrefs({ autoplay });
    if (autoplay) speakCursor();
    return;
  }

  if (cursor === null) {
    if (view.length && e.key.startsWith('Arrow')) { e.preventDefault(); setCursor(0, false); }
    return;
  }

  const row = perRow();
  const moves = {
    ArrowLeft: -1, ArrowRight: 1, ArrowUp: -row, ArrowDown: row,
    PageUp: -row * 10, PageDown: row * 10,
  };
  if (e.key in moves) {
    e.preventDefault();
    setCursor(cursor + moves[e.key], e.shiftKey);
  } else if (e.key === 'Home') {
    e.preventDefault();
    setCursor(0, e.shiftKey);
  } else if (e.key === 'End') {
    e.preventDefault();
    setCursor(view.length - 1, e.shiftKey);
  } else if (e.key === 'Escape') {
    anchor = cursor;
    paintSelection();
    renderSelInfo();
  }
});

// ---------- start ----------

(async function init() {
  const data = await window.cstudy.load();
  chars = data.characters;
  progress = data.progress || {};

  const prefs = data.prefs || {};
  if (prefs.script === 'traditional' || prefs.script === 'simplified') script = prefs.script;
  applyScriptChrome();
  setAutoplay(prefs.autoplay === true);

  // getVoices() is empty until the platform list arrives, and the event fires
  // once — so prime it now and refresh whenever Chromium says it changed.
  loadVoices();
  if (window.speechSynthesis) window.speechSynthesis.onvoiceschanged = loadVoices;

  renderGrid();
  renderSummary();
  $('grid').focus();
})();
