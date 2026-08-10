const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('lang', {
  load: () => ipcRenderer.invoke('load'),
  setStatus: (deck, ids, status) => ipcRenderer.invoke('set-status', deck, ids, status),
  setPrefs: patch => ipcRenderer.invoke('set-prefs', patch),
  exportProgress: () => ipcRenderer.invoke('export'),
  importProgress: () => ipcRenderer.invoke('import'),
  // Fired when the File menu (rather than a toolbar button) replaces progress.
  onProgressReplaced: fn => ipcRenderer.on('progress-replaced', (_e, p) => fn(p)),
  onToggleScript: fn => ipcRenderer.on('toggle-script', fn),
  onToggleFurigana: fn => ipcRenderer.on('toggle-furigana', fn),
  onSelectDeck: fn => ipcRenderer.on('select-deck', (_e, id) => fn(id)),
});
