const {contextBridge, ipcRenderer} = require('electron');
contextBridge.exposeInMainWorld('settings', {
  update: callback => ipcRenderer.on('settings:items', (_, items, zoom) => callback(items, zoom)),
  fit: height => ipcRenderer.send('settings:fit', height),
  choose: (index, child) => ipcRenderer.send('settings:choose', index, child),
});
