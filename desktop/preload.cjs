const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  screens: () => ipcRenderer.invoke('screens'),
  capture: (id) => ipcRenderer.invoke('capture', id),
  click: (id, x, y) => ipcRenderer.invoke('click', id, x, y),
  arm: (on) => ipcRenderer.invoke('arm', on),
  listen: (on) => ipcRenderer.invoke('listen', on),
  overlay: (state) => ipcRenderer.invoke('overlay', state),
  onSignal: (fn) => ipcRenderer.on('signal', () => fn()),
  onStop: (fn) => ipcRenderer.on('stop', () => fn()),
});
