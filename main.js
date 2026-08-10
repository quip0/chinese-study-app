const { app, BrowserWindow, Menu, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');

app.setName('Lang');

const WIN = { width: 1180, height: 820, minWidth: 720, minHeight: 520 };

let win = null;

// ---------- decks ----------
//
// One deck per language page. `file` is the frequency table the renderer draws;
// `key` is how an item in it identifies itself in progress.json — the character
// for Chinese, the word for French, and spelling+reading for Japanese, where
// 市場 is two different words (いちば a marketplace, しじょう a market).

const DECKS = [
  { id: 'zh', label: '中文', title: 'Chinese characters', file: 'chinese.json' },
  { id: 'fr', label: 'Français', title: 'French vocabulary', file: 'french.json' },
  { id: 'ja', label: '日本語', title: 'Japanese vocabulary', file: 'japanese.json' },
];

const DECK_IDS = DECKS.map(d => d.id);
const isDeck = id => DECK_IDS.includes(id);

// ---------- persisted state ----------
//
// Progress lives in one small JSON file, namespaced by deck and keyed by item:
//   { "zh": { "的": { "status": "known", "ts": 1785803111000 } }, "fr": {...} }
// Only non-default entries are stored, so a fresh install is `{}` and the file
// stays a few tens of KB even at full coverage. `ts` is when the status was
// last changed — it is what makes progress-over-time answerable later.

const userFile = name => path.join(app.getPath('userData'), name);
const PROGRESS = () => userFile('progress.json');
const PREFS = () => userFile('prefs.json');

let progress = Object.fromEntries(DECK_IDS.map(id => [id, {}]));

// View preferences, kept out of progress.json so exporting progress doesn't
// carry them along. Not stored in the renderer's localStorage: Chromium treats
// file:// as an opaque origin and drops its localStorage between sessions, so
// the setting silently reverted on every restart.
let prefs = { deck: 'zh', script: 'simplified', autoplay: false, furigana: 'hard' };

// One validator per preference, so a hand-edited or stale prefs.json can only
// ever be ignored — never adopted as a bad value.
const PREF_OK = {
  deck: isDeck,
  script: v => v === 'simplified' || v === 'traditional',
  autoplay: v => typeof v === 'boolean',
  furigana: v => v === 'off' || v === 'hard' || v === 'all',
};

function mergePrefs(patch) {
  if (!patch || typeof patch !== 'object') return;
  for (const [k, v] of Object.entries(patch)) {
    if (PREF_OK[k] && PREF_OK[k](v)) prefs[k] = v;
  }
}

function loadPrefs() {
  try { mergePrefs(JSON.parse(fs.readFileSync(PREFS(), 'utf8'))); } catch {}
}

function savePrefs() {
  try {
    fs.mkdirSync(path.dirname(PREFS()), { recursive: true });
    fs.writeFileSync(PREFS(), JSON.stringify(prefs));
  } catch (err) {
    console.error('lang: could not save prefs:', err.message);
  }
}

// Progress files written before the app grew past Chinese are a flat map of
// character -> entry. They are recognised by having no deck namespace at the
// top level, and become the Chinese deck.
function normalizeProgress(raw) {
  const out = Object.fromEntries(DECK_IDS.map(id => [id, {}]));
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const namespaced = Object.keys(raw).some(isDeck);
  if (!namespaced) {
    out.zh = raw;
    return out;
  }
  for (const id of DECK_IDS) {
    const d = raw[id];
    if (d && typeof d === 'object' && !Array.isArray(d)) out[id] = d;
  }
  return out;
}

// Renaming the app from CStudy to Lang moved userData to a new directory, which
// would have silently orphaned existing progress. Carry it across once.
function adoptOldUserData() {
  if (fs.existsSync(PROGRESS())) return;
  const old = path.join(path.dirname(app.getPath('userData')), 'CStudy', 'progress.json');
  if (!fs.existsSync(old)) return;
  try {
    fs.mkdirSync(path.dirname(PROGRESS()), { recursive: true });
    fs.copyFileSync(old, PROGRESS());
    console.log('lang: adopted progress from the previous CStudy install');
  } catch (err) {
    console.error('lang: could not adopt old progress:', err.message);
  }
}

function loadProgress() {
  try {
    progress = normalizeProgress(JSON.parse(fs.readFileSync(PROGRESS(), 'utf8')));
  } catch { progress = normalizeProgress(null); }
}

// Written through a temp file + rename so a crash mid-write can't truncate the
// only copy of the user's progress.
let saveTimer = null;
function writeProgress() {
  const file = PROGRESS();
  const tmp = `${file}.tmp`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(progress));
    fs.renameSync(tmp, file);
  } catch (err) {
    console.error('lang: could not save progress:', err.message);
  }
}

function saveProgress() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { saveTimer = null; writeProgress(); }, 300);
}

function flushProgress() {
  if (!saveTimer) return;
  clearTimeout(saveTimer);
  saveTimer = null;
  writeProgress();
}

// ---------- window ----------

function createWindow() {
  win = new BrowserWindow({
    ...WIN,
    title: 'Lang',
    backgroundColor: '#1d2021',
    titleBarStyle: 'hiddenInset',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });

  win.loadFile('index.html');
  win.on('closed', () => { win = null; });
}

// ---------- ipc ----------

const VALID = new Set(['unknown', 'learning', 'known']);

const readDeck = d => JSON.parse(fs.readFileSync(path.join(__dirname, 'data', d.file), 'utf8'));

ipcMain.handle('load', () => ({
  decks: DECKS.map(d => ({ id: d.id, label: d.label, title: d.title, items: readDeck(d) })),
  progress,
  prefs,
}));

ipcMain.handle('set-prefs', (_e, patch) => {
  mergePrefs(patch);
  savePrefs();
  return prefs;
});

// A single edit covers a whole selection, so the renderer sends the id list and
// one status rather than one message per item.
ipcMain.handle('set-status', (_e, deck, ids, status) => {
  if (!isDeck(deck) || !VALID.has(status) || !Array.isArray(ids)) return progress;
  const ts = Date.now();
  const d = progress[deck];
  for (const id of ids) {
    if (typeof id !== 'string') continue;
    if (status === 'unknown') delete d[id];              // default state isn't stored
    else d[id] = { status, ts };
  }
  saveProgress();
  return progress;
});

async function exportProgress() {
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: 'Export progress',
    defaultPath: path.join(app.getPath('downloads'), 'lang-progress.json'),
    filters: [{ name: 'JSON', extensions: ['json'] }],
  });
  if (canceled || !filePath) return null;
  fs.writeFileSync(filePath, JSON.stringify(progress, null, 2));
  return filePath;
}

async function importProgress() {
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: 'Import progress',
    properties: ['openFile'],
    filters: [{ name: 'JSON', extensions: ['json'] }],
  });
  if (canceled || !filePaths.length) return null;
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(filePaths[0], 'utf8'));
  } catch (err) {
    dialog.showErrorBox('Import failed', `Not valid JSON:\n${err.message}`);
    return null;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    dialog.showErrorBox('Import failed', 'Expected an object keyed by deck, or by character.');
    return null;
  }
  // A pre-rename export is a flat character map; normalize handles both shapes.
  const incoming = normalizeProgress(raw);
  // Merge rather than replace, keeping whichever entry was set more recently.
  for (const id of DECK_IDS) {
    for (const [k, v] of Object.entries(incoming[id])) {
      if (!v || !VALID.has(v.status) || v.status === 'unknown') continue;
      const ts = Number(v.ts) || Date.now();
      if (!progress[id][k] || (progress[id][k].ts || 0) <= ts) progress[id][k] = { status: v.status, ts };
    }
  }
  saveProgress();
  return progress;
}

// Both reachable from the menu and from the renderer's toolbar buttons; the
// renderer needs the return value to re-render, the menu path pushes it.
ipcMain.handle('export', exportProgress);
ipcMain.handle('import', async () => importProgress());

// ---------- menu ----------

// The 1/2/3 marking keys are deliberately NOT menu accelerators: Electron
// matches accelerators before the focused element sees the key, so bare digits
// would be swallowed while typing in the search box. The renderer binds them
// instead, and skips them when an input has focus. ⌘1/⌘2/⌘3 are safe, since a
// modifier is never part of typing.
function buildMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'appMenu' },
    {
      label: 'File',
      submenu: [
        {
          label: 'Export Progress…',
          accelerator: 'CmdOrCtrl+E',
          click: () => { exportProgress(); },
        },
        {
          label: 'Import Progress…',
          accelerator: 'CmdOrCtrl+I',
          click: async () => {
            const p = await importProgress();
            if (p) win?.webContents.send('progress-replaced', p);
          },
        },
        { type: 'separator' },
        { role: 'close' },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'Language',
      submenu: [
        ...DECKS.map((d, i) => ({
          label: d.title,
          accelerator: `CmdOrCtrl+${i + 1}`,
          click: () => win?.webContents.send('select-deck', d.id),
        })),
        { type: 'separator' },
        {
          // One toggle rather than two radio items: the renderer's 简/繁
          // buttons can change the script too, and a radio pair here would
          // drift out of sync with them.
          label: 'Toggle Simplified / Traditional',
          accelerator: 'CmdOrCtrl+T',
          click: () => win?.webContents.send('toggle-script'),
        },
        {
          // Not plain ⌘F: the renderer binds that to the search box, which is
          // what ⌘F means everywhere else.
          label: 'Cycle Furigana',
          accelerator: 'CmdOrCtrl+Shift+F',
          click: () => win?.webContents.send('toggle-furigana'),
        },
      ],
    },
    { role: 'viewMenu' },
    { role: 'windowMenu' },
  ]));
}

// ---------- lifecycle ----------

app.whenReady().then(() => {
  adoptOldUserData();
  loadProgress();
  loadPrefs();
  buildMenu();
  createWindow();
});

// Electron keeps running after the last window closes, and qcommand relies on
// that: it re-sends the Dock's reopen event to build a window again.
app.on('activate', () => { if (!win) createWindow(); });
app.on('before-quit', flushProgress);
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
