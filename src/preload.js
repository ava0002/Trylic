const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('overlayApi', {
  syncLine: (id, cue) => ipcRenderer.send('overlay:sync-line', id, cue),
  controlHover: hovered => ipcRenderer.send('overlay:control-hover', hovered),
  openSettings: () => ipcRenderer.invoke('overlay:settings'),
  control: action => ipcRenderer.invoke('music:control', action),
  onStateUpdate: (handler) => {
    const wrapped = (_, payload) => handler(payload);
    ipcRenderer.on('state:update', wrapped);
    return () => ipcRenderer.removeListener('state:update', wrapped);
  },
  setMode: (mode) => ipcRenderer.invoke('overlay:set-mode', mode),
  updateZoom: (delta) => ipcRenderer.invoke('overlay:update-zoom', delta),
  toggleClickThrough: () => ipcRenderer.invoke('overlay:toggle-click-through'),
  hideOverlay: () => ipcRenderer.invoke('overlay:hide-window'),
});
