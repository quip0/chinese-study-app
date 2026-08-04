const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cstudy', {
  load: () => ipcRenderer.invoke('load'),
  setStatus: (chars, status) => ipcRenderer.invoke('set-status', chars, status),
  setScript: script => ipcRenderer.invoke('set-script', script),
  exportProgress: () => ipcRenderer.invoke('export'),
  importProgress: () => ipcRenderer.invoke('import'),
  // Fired when the File menu (rather than a toolbar button) replaces progress.
  onProgressReplaced: fn => ipcRenderer.on('progress-replaced', (_e, p) => fn(p)),
  onToggleScript: fn => ipcRenderer.on('toggle-script', fn),
});
