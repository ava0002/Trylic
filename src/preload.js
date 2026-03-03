const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('overlayApi', {
  onStateUpdate: (handler) => {
    const wrapped = (_, payload) => handler(payload);
    ipcRenderer.on('state:update', wrapped);
    return () => ipcRenderer.removeListener('state:update', wrapped);
  },
  setMode: (mode) => ipcRenderer.invoke('overlay:set-mode', mode),
  updateZoom: (delta) => ipcRenderer.invoke('overlay:update-zoom', delta),
  toggleClickThrough: () => ipcRenderer.invoke('overlay:toggle-click-through'),
  hideOverlay: () => ipcRenderer.invoke('overlay:hide-window'),
  setClientId: (clientId) => ipcRenderer.invoke('overlay:set-client-id', clientId),
  openSpotifyDashboard: () => ipcRenderer.invoke('overlay:open-spotify-dashboard'),
});
