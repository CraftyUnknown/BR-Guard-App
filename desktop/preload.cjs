const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  screens: () => ipcRenderer.invoke('screens'),
  capture: (id) => ipcRenderer.invoke('capture', id),
  click: (id, x, y, again) => ipcRenderer.invoke('click', id, x, y, again),
  arm: (on) => ipcRenderer.invoke('arm', on),
  listen: (on) => ipcRenderer.invoke('listen', on),
  overlay: (state) => ipcRenderer.invoke('overlay', state),
  danger: (state) => ipcRenderer.invoke('danger', state),
  update: () => ipcRenderer.invoke('update'),
  installUpdate: () => ipcRenderer.invoke('install-update'),
  onUpdate: (fn) => ipcRenderer.on('update', (event, state) => fn(state)),
  onSignal: (fn) => ipcRenderer.on('signal', () => fn()),
  onStop: (fn) => ipcRenderer.on('stop', () => fn()),
});
