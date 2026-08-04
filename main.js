const { app, BrowserWindow, Menu, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');

app.setName('CStudy');

const WIN = { width: 1180, height: 820, minWidth: 720, minHeight: 520 };

let win = null;

// ---------- persisted state ----------
//
// Progress lives in one small JSON file keyed by character:
//   { "的": { "status": "known", "ts": 1785803111000 }, ... }
// Only non-default entries are stored, so a fresh install is `{}` and the file
// stays a few tens of KB even at full coverage. `ts` is when the status was
// last changed — it is what makes progress-over-time answerable later.

const userFile = name => path.join(app.getPath('userData'), name);
const PROGRESS = () => userFile('progress.json');
const PREFS = () => userFile('prefs.json');

let progress = {};

// View preferences, kept out of progress.json so exporting progress doesn't
// carry them along. Not stored in the renderer's localStorage: Chromium treats
// file:// as an opaque origin and drops its localStorage between sessions, so
// the setting silently reverted on every restart.
let prefs = { script: 'simplified', autoplay: false };

// One validator per preference, so a hand-edited or stale prefs.json can only
// ever be ignored — never adopted as a bad value.
const PREF_OK = {
  script: v => v === 'simplified' || v === 'traditional',
  autoplay: v => typeof v === 'boolean',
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
    console.error('cstudy: could not save prefs:', err.message);
  }
}

function loadProgress() {
  try {
    const raw = JSON.parse(fs.readFileSync(PROGRESS(), 'utf8'));
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) progress = raw;
  } catch { progress = {}; }
}

// Written through a temp file + rename so a crash mid-write can't truncate the
// only copy of the user's progress.
let saveTimer = null;
function saveProgress() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const file = PROGRESS();
    const tmp = `${file}.tmp`;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(tmp, JSON.stringify(progress));
      fs.renameSync(tmp, file);
    } catch (err) {
      console.error('cstudy: could not save progress:', err.message);
    }
  }, 300);
}

function flushProgress() {
  if (!saveTimer) return;
  clearTimeout(saveTimer);
  saveTimer = null;
  try {
    const file = PROGRESS();
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(progress));
    fs.renameSync(`${file}.tmp`, file);
  } catch {}
}

// ---------- window ----------

function createWindow() {
  win = new BrowserWindow({
    ...WIN,
    title: 'CStudy',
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

ipcMain.handle('load', () => ({
  characters: JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'characters.json'), 'utf8')),
  progress,
  prefs,
}));

ipcMain.handle('set-prefs', (_e, patch) => {
  mergePrefs(patch);
  savePrefs();
  return prefs;
});

// A single edit covers a whole selection, so the renderer sends the char list
// and one status rather than one message per character.
ipcMain.handle('set-status', (_e, chars, status) => {
  if (!VALID.has(status) || !Array.isArray(chars)) return progress;
  const ts = Date.now();
  for (const c of chars) {
    if (typeof c !== 'string') continue;
    if (status === 'unknown') delete progress[c];        // default state isn't stored
    else progress[c] = { status, ts };
  }
  saveProgress();
  return progress;
});

async function exportProgress() {
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: 'Export progress',
    defaultPath: path.join(app.getPath('downloads'), 'cstudy-progress.json'),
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
  let incoming;
  try {
    incoming = JSON.parse(fs.readFileSync(filePaths[0], 'utf8'));
  } catch (err) {
    dialog.showErrorBox('Import failed', `Not valid JSON:\n${err.message}`);
    return null;
  }
  if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
    dialog.showErrorBox('Import failed', 'Expected an object keyed by character.');
    return null;
  }
  // Merge rather than replace, keeping whichever entry was set more recently.
  for (const [c, v] of Object.entries(incoming)) {
    if (!v || !VALID.has(v.status) || v.status === 'unknown') continue;
    const ts = Number(v.ts) || Date.now();
    if (!progress[c] || (progress[c].ts || 0) <= ts) progress[c] = { status: v.status, ts };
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
// instead, and skips them when an input has focus.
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
      label: 'Script',
      submenu: [
        {
          // One toggle rather than two radio items: the renderer's 简/繁
          // buttons can change the script too, and a radio pair here would
          // drift out of sync with them.
          label: 'Toggle Simplified / Traditional',
          accelerator: 'CmdOrCtrl+T',
          click: () => win?.webContents.send('toggle-script'),
        },
      ],
    },
    { role: 'viewMenu' },
    { role: 'windowMenu' },
  ]));
}

// ---------- lifecycle ----------

app.whenReady().then(() => {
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
