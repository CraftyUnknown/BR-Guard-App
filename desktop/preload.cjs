const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  screens: () => ipcRenderer.invoke('screens'),
  capture: (id) => ipcRenderer.invoke('capture', id),
  click: (id, x, y) => ipcRenderer.invoke('click', id, x, y),
  arm: (on) => ipcRenderer.invoke('arm', on),
  onStop: (fn) => ipcRenderer.on('stop', () => fn()),
});
