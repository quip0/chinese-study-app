'use strict';

// Three frequency tables — Chinese characters, French words, Japanese words —
// each drawn as a coverage map over a summary of how much of it is known.
// Marking is the hot path, so the whole thing is built around a selection
// (click, ⇧click, arrows) that 1/2/3 apply a status to in bulk.
//
// Everything here is language-agnostic; src/decks.js supplies the per-language
// parts. See that file for the split.

const BANDS = [
  { label: '1–1000', from: 1, to: 1000 },
  { label: '1001–2000', from: 1001, to: 2000 },
  { label: '2001–3000', from: 2001, to: 3000 },
];

const STATUSES = ['unknown', 'learning', 'known'];
const FURIGANA = ['off', 'hard', 'all'];

const $ = id => document.getElementById(id);

let decks = [];              // [{ id, label, title, items }] in tab order
let progress = {};           // deck id -> item id -> { status, ts }
let deck = null;             // the deck descriptor currently shown
let adapter = null;          // window.DECKS[deck.id]

// Per-deck view state, so switching languages and coming back lands where you
// left off rather than at the top of an unfiltered list.
const ui = {};

let view = [];               // the currently visible subset of the deck's items
let cells = [];              // view index -> the rendered element

// Display preferences, shared across decks even where only one of them uses
// the setting; `script` is Chinese-only and `furigana` Japanese-only.
const display = { script: 'simplified', furigana: 'hard' };

const state = () => ui[deck.id];
const statusOf = id => progress[deck.id]?.[id]?.status || 'unknown';
const idOf = item => adapter.idOf(item);

// ---------- audio ----------
//
// Pronunciation comes from the system voices Chromium exposes through
// speechSynthesis. The voices this asks for all report localService on macOS,
// so it stays offline and needs no bundled audio.
//
// Caveat worth knowing for Chinese: the engine is given the character, not our
// pinyin, so for a 多音字 read in isolation it picks its own reading — 发 may
// come out fā (send) when the panel shows the hair sense.

let voices = [];
let autoplay = false;

function loadVoices() {
  try { voices = window.speechSynthesis.getVoices() || []; } catch { voices = []; }
}

function pickVoice() {
  const lang = adapter.lang(display);
  const base = lang.split('-')[0];
  // Some platforms report zh_CN with an underscore.
  const norm = v => (v.lang || '').replace('_', '-');
  const inLang = voices.filter(v => norm(v) === lang);
  for (const name of adapter.preferredVoices(display)) {
    const hit = inLang.find(v => v.name === name);
    if (hit) return hit;
  }
  return inLang[0] ||
    voices.find(v => norm(v).startsWith(`${base}-`)) ||
    voices.find(v => norm(v) === base) ||
    null;
}

function speak(item) {
  if (!item || !window.speechSynthesis) return;
  if (!voices.length) loadVoices();
  const voice = pickVoice();
  if (!voice) return;                 // no voice for this language installed
  // Arrow-key navigation outruns playback, so drop whatever is still speaking
  // rather than queueing a backlog behind the cursor.
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(adapter.speechText(item, display));
  u.voice = voice;
  u.lang = voice.lang;
  u.rate = 0.9;                       // single syllables go by fast at 1.0
  window.speechSynthesis.speak(u);
}

const speakCursor = () => { if (state().cursor !== null) speak(view[state().cursor]); };

function setAutoplay(on) {
  autoplay = on;
  const b = $('autoplay');
  b.classList.toggle('on', on);
  b.setAttribute('aria-pressed', String(on));
  if (!on) window.speechSynthesis?.cancel();
}

// ---------- selection ----------

function selectionRange() {
  const { anchor, cursor } = state();
  if (anchor === null || cursor === null) return null;
  return [Math.min(anchor, cursor), Math.max(anchor, cursor)];
}

function selectedIds() {
  const r = selectionRange();
  if (!r) return [];
  return view.slice(r[0], r[1] + 1).map(idOf);
}

function setCursor(i, extend) {
  const s = state();
  if (!view.length) { s.anchor = s.cursor = null; return; }
  s.cursor = Math.max(0, Math.min(view.length - 1, i));
  if (!extend || s.anchor === null) s.anchor = s.cursor;
  paintSelection();
  cells[s.cursor]?.scrollIntoView({ block: 'nearest' });
  renderDetail();
  renderSelInfo();
  // Only the moving end is spoken, so extending a range doesn't read it aloud.
  if (autoplay) speak(view[s.cursor]);
}

function paintSelection() {
  const r = selectionRange();
  const { cursor } = state();
  for (let i = 0; i < cells.length; i++) {
    const on = r && i >= r[0] && i <= r[1];
    cells[i].classList.toggle('sel', !!on);
    cells[i].classList.toggle('cursor', i === cursor);
  }
}

// ---------- marking ----------

async function mark(status) {
  const targets = selectedIds();
  if (!targets.length) return;
  progress = await window.lang.setStatus(deck.id, targets, status);
  const r = selectionRange();
  // Only the affected cells changed color — repaint those, not the whole list.
  for (let i = r[0]; i <= r[1]; i++) applyStatusClass(cells[i], idOf(view[i]));
  renderSummary();
  renderDetail();
  // A status filter is active and these no longer match: drop them from view.
  if (state().filter !== 'all') renderItems({ keepCursor: true });
}

function cycle() {
  const r = selectionRange();
  if (!r) return;
  const next = STATUSES[(STATUSES.indexOf(statusOf(idOf(view[r[0]]))) + 1) % STATUSES.length];
  mark(next);
}

// ---------- rendering ----------

function applyStatusClass(node, id) {
  if (!node) return;
  const s = statusOf(id);
  node.classList.remove('s-unknown', 's-learning', 's-known');
  node.classList.add(`s-${s}`);
}

function matches(item) {
  const s = state();
  if (s.filter !== 'all' && statusOf(idOf(item)) !== s.filter) return false;
  return adapter.matches(item, s.query);
}

function renderItems({ keepCursor = false } = {}) {
  const s = state();
  const prevId = keepCursor && s.cursor !== null && view[s.cursor] ? idOf(view[s.cursor]) : null;

  view = deck.items.filter(matches);

  const frag = document.createDocumentFragment();
  cells = view.map((item, i) => {
    const node = adapter.layout === 'grid' ? adapter.cell(item, display) : adapter.row(item, display);
    node.dataset.i = i;
    applyStatusClass(node, idOf(item));
    node.setAttribute('aria-label', `${adapter.speechText(item, display)} — ${statusOf(idOf(item))}`);
    frag.appendChild(node);
    return node;
  });

  $('items').replaceChildren(frag);

  // Keep the cursor on the same item across a re-filter when we can; otherwise
  // clamp it into the new, shorter view.
  if (!view.length) {
    s.anchor = s.cursor = null;
  } else if (prevId) {
    const at = view.findIndex(x => idOf(x) === prevId);
    s.anchor = s.cursor = at === -1 ? Math.min(s.cursor ?? 0, view.length - 1) : at;
  } else if (s.cursor !== null) {
    s.anchor = s.cursor = Math.min(s.cursor, view.length - 1);
  }

  paintSelection();
  renderDetail();
  renderSelInfo();
  const noun = deck.id === 'zh' ? 'characters' : 'words';
  $('count').textContent = view.length === deck.items.length
    ? `${deck.items.length} ${noun}`
    : `${view.length} of ${deck.items.length}`;
}

function tally(from, to) {
  let known = 0, learning = 0;
  for (let r = from; r <= to && r <= deck.items.length; r++) {
    const s = statusOf(idOf(deck.items[r - 1]));
    if (s === 'known') known++;
    else if (s === 'learning') learning++;
  }
  return { known, learning, total: Math.min(to, deck.items.length) - from + 1 };
}

// Widths are assigned through the CSSOM rather than a style="" attribute in an
// innerHTML string: the page's CSP omits 'unsafe-inline', which blocks inline
// style attributes outright and left these bars permanently empty.
function fillBar(bar, known, learning, total) {
  bar.querySelector('.known').style.width = `${total ? (known / total) * 100 : 0}%`;
  bar.querySelector('.learning').style.width = `${total ? (learning / total) * 100 : 0}%`;
}

function newBar(cls) {
  const bar = document.createElement('span');
  bar.className = cls;
  bar.appendChild(Object.assign(document.createElement('span'), { className: 'known' }));
  bar.appendChild(Object.assign(document.createElement('span'), { className: 'learning' }));
  return bar;
}

function renderSummary() {
  const all = tally(1, deck.items.length);
  const pct = all.total ? (all.known / all.total) * 100 : 0;

  $('headline').textContent = `${all.known} / ${all.total} known · ${pct.toFixed(1)}%`;
  fillBar(document.querySelector('#overall .bar'), all.known, all.learning, all.total);

  const legend = $('overall-legend');
  legend.replaceChildren();
  for (const [cls, n, label] of [
    ['known', all.known, 'known'],
    ['learning', all.learning, 'learning'],
    ['unknown', all.total - all.known - all.learning, 'unknown'],
  ]) {
    const key = document.createElement('span');
    key.className = 'key';
    const sw = document.createElement('i');
    sw.className = `sw s-${cls}`;
    key.append(sw, document.createTextNode(`${n} ${label}`));
    legend.appendChild(key);
  }

  const bands = $('bands');
  bands.replaceChildren();
  for (const b of BANDS) {
    if (b.from > deck.items.length) continue;
    const t = tally(b.from, b.to);
    const row = document.createElement('div');
    row.className = 'band';

    const label = document.createElement('span');
    label.className = 'band-label';
    label.textContent = b.label;

    const bar = newBar('bar');
    fillBar(bar, t.known, t.learning, t.total);

    const num = document.createElement('span');
    num.className = 'band-num';
    num.textContent = `${t.known}/${t.total}`;

    row.append(label, bar, num);
    bands.appendChild(row);
  }
}

function renderDetail() {
  const panel = $('detail');
  const { cursor } = state();
  if (cursor === null || !view[cursor]) { panel.hidden = true; return; }
  const item = view[cursor];
  const id = idOf(item);
  const s = statusOf(id);
  const entry = progress[deck.id]?.[id];

  panel.hidden = false;
  panel.replaceChildren();
  adapter.detail(panel, item, display, s);

  // `marked` is the one fact the engine owns rather than the deck, so it is
  // appended to whichever list the adapter built.
  if (entry?.ts) {
    const dl = panel.querySelector('dl');
    if (dl) {
      const dt = document.createElement('dt');
      dt.textContent = 'marked';
      const dd = document.createElement('dd');
      dd.textContent = new Date(entry.ts).toLocaleDateString();
      dl.append(dt, dd);
    }
  }

  // Clicking the big glyph speaks it, wherever in the panel the deck put it.
  panel.querySelector('.glyph')?.addEventListener('click', () => speak(item));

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

// ---------- display modes ----------

function applyChrome() {
  document.body.dataset.deck = deck.id;
  document.body.classList.toggle('trad', display.script === 'traditional');
  document.body.dataset.furigana = display.furigana;

  $('items').className = adapter.layout;
  $('items').setAttribute('aria-label', `${deck.title} in frequency order`);
  $('search').placeholder = deck.id === 'zh'
    ? 'search character, pinyin, or meaning'
    : 'search word, reading, or meaning';

  for (const b of $('decks').children) {
    const on = b.dataset.deck === deck.id;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', String(on));
  }
  for (const b of $('script').children) b.classList.toggle('on', b.dataset.script === display.script);

  // Only ever show the controls the current language has a use for.
  for (const [id, name] of [['script', 'script'], ['furigana', 'furigana']]) {
    $(id).hidden = !adapter.controls.includes(name);
  }
  $('furigana').textContent = `furigana: ${display.furigana}`;

  for (const b of $('filters').children) b.classList.toggle('on', b.dataset.filter === state().filter);
  $('search').value = state().query;
}

function setScript(next) {
  if (next === display.script || !adapter.controls.includes('script')) return;
  display.script = next;
  window.lang.setPrefs({ script: next });
  applyChrome();
  // Only the glyphs change — status, order and filtering are script-agnostic,
  // so repaint the text in place rather than rebuilding the grid.
  for (let i = 0; i < cells.length; i++) cells[i].textContent = adapter.glyph(view[i], display);
  renderDetail();
}

// The <rt> elements are always in the markup; which of them are visible is a
// CSS rule keyed off body[data-furigana], so this costs no re-render.
function setFurigana(next) {
  display.furigana = next;
  window.lang.setPrefs({ furigana: next });
  applyChrome();
}

function setDeck(id, { focus = true } = {}) {
  const next = decks.find(d => d.id === id);
  if (!next || next === deck) return;
  window.speechSynthesis?.cancel();
  // A debounce still in flight belongs to the page being left; letting it land
  // would apply that page's search text to this one.
  clearTimeout(searchTimer);
  deck = next;
  adapter = window.DECKS[id];
  window.lang.setPrefs({ deck: id });
  applyChrome();
  renderItems();
  renderSummary();
  if (focus) $('items').focus();
}

// ---------- events ----------

$('decks').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (b) setDeck(b.dataset.deck);
});

$('items').addEventListener('mousedown', e => {
  const node = e.target.closest('.cell, .row');
  if (!node) return;
  e.preventDefault();                       // keep focus on the list for key handling
  $('items').focus();
  setCursor(Number(node.dataset.i), e.shiftKey);
});

$('items').addEventListener('dblclick', e => {
  if (e.target.closest('.cell, .row')) cycle();
});

$('filters').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  state().filter = b.dataset.filter;
  for (const el of $('filters').children) el.classList.toggle('on', el === b);
  renderItems({ keepCursor: true });
});

$('script').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (b) setScript(b.dataset.script);
});

$('furigana').addEventListener('click', () => {
  setFurigana(FURIGANA[(FURIGANA.indexOf(display.furigana) + 1) % FURIGANA.length]);
});

$('autoplay').addEventListener('click', () => {
  setAutoplay(!autoplay);
  window.lang.setPrefs({ autoplay });
  if (autoplay) speakCursor();          // confirm it's on by actually speaking
});

window.lang.onToggleScript(() => {
  if (adapter.controls.includes('script')) {
    setScript(display.script === 'simplified' ? 'traditional' : 'simplified');
  }
});

window.lang.onToggleFurigana(() => {
  if (adapter.controls.includes('furigana')) {
    setFurigana(FURIGANA[(FURIGANA.indexOf(display.furigana) + 1) % FURIGANA.length]);
  }
});

window.lang.onSelectDeck(id => setDeck(id));

let searchTimer = null;
$('search').addEventListener('input', e => {
  clearTimeout(searchTimer);
  const v = e.target.value.trim();
  // Re-filtering rebuilds up to 3000 nodes; debounce so fast typing doesn't
  // stutter.
  searchTimer = setTimeout(() => { state().query = v; renderItems({ keepCursor: true }); }, 120);
});

$('search').addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    e.target.value = '';
    state().query = '';
    renderItems({ keepCursor: true });
    $('items').focus();
  } else if (e.key === 'Enter') {
    $('items').focus();
    if (view.length && state().cursor === null) setCursor(0, false);
  }
});

$('export').addEventListener('click', () => window.lang.exportProgress());
$('import').addEventListener('click', async () => {
  const p = await window.lang.importProgress();
  if (p) { progress = p; renderItems({ keepCursor: true }); renderSummary(); }
});

window.lang.onProgressReplaced(p => {
  progress = p;
  renderItems({ keepCursor: true });
  renderSummary();
});

// How many items fit on a row — needed for up/down, and it changes with the
// window, so it is measured from layout rather than hard-coded. Lists are one
// per row by construction.
function perRow() {
  if (adapter.layout === 'list' || cells.length < 2) return 1;
  const top = cells[0].offsetTop;
  let n = 1;
  while (n < cells.length && cells[n].offsetTop === top) n++;
  return n;
}

document.addEventListener('keydown', e => {
  const typing = e.target instanceof HTMLInputElement;

  // ⌘F is what every other app uses to start searching, and the menu leaves it
  // free precisely so this can have it.
  if ((e.metaKey || e.ctrlKey) && e.key === 'f' && !e.shiftKey) {
    e.preventDefault();
    $('search').focus();
    $('search').select();
    return;
  }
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
    window.lang.setPrefs({ autoplay });
    if (autoplay) speakCursor();
    return;
  }
  if ((e.key === 'f' || e.key === 'F') && adapter.controls.includes('furigana')) {
    e.preventDefault();
    setFurigana(FURIGANA[(FURIGANA.indexOf(display.furigana) + 1) % FURIGANA.length]);
    return;
  }

  const { cursor } = state();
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
    state().anchor = cursor;
    paintSelection();
    renderSelInfo();
  }
});

// ---------- start ----------

(async function init() {
  const data = await window.lang.load();
  decks = data.decks;
  progress = data.progress || {};

  const tabs = document.createDocumentFragment();
  decks.forEach((d, i) => {
    ui[d.id] = { filter: 'all', query: '', anchor: null, cursor: null };
    const b = document.createElement('button');
    b.dataset.deck = d.id;
    b.textContent = d.label;
    b.setAttribute('role', 'tab');
    b.title = `${d.title} (⌘${i + 1})`;
    tabs.appendChild(b);
  });
  $('decks').replaceChildren(tabs);

  const prefs = data.prefs || {};
  if (prefs.script === 'traditional' || prefs.script === 'simplified') display.script = prefs.script;
  if (FURIGANA.includes(prefs.furigana)) display.furigana = prefs.furigana;

  deck = decks.find(d => d.id === prefs.deck) || decks[0];
  adapter = window.DECKS[deck.id];
  applyChrome();
  setAutoplay(prefs.autoplay === true);

  // getVoices() is empty until the platform list arrives, and the event fires
  // once — so prime it now and refresh whenever Chromium says it changed.
  loadVoices();
  if (window.speechSynthesis) window.speechSynthesis.onvoiceschanged = loadVoices;

  renderItems();
  renderSummary();
  $('items').focus();
})();
