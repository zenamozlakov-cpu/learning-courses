'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  const listener = (_event, value) => callback(value);
  ipcRenderer.on(channel, listener);
  return () => { ipcRenderer.removeListener(channel, listener); };
}

contextBridge.exposeInMainWorld('api', {
  ready: () => ipcRenderer.send('window:ready'),
  loadCourses: () => ipcRenderer.invoke('courses:load'),
  refreshCourses: () => ipcRenderer.invoke('courses:refresh'),
  chooseFolder: () => ipcRenderer.invoke('folder:choose'),
  openExternal: url => ipcRenderer.invoke('link:open', url),
  copyText: text => ipcRenderer.invoke('clipboard:copy', text),
  getState: () => ipcRenderer.invoke('state:get'),
  patchState: patch => ipcRenderer.invoke('state:patch', patch),
  exportNotes: () => ipcRenderer.invoke('notes:export'),
  exportProgress: format => ipcRenderer.invoke('progress:export', format),
  importProgress: () => ipcRenderer.invoke('progress:import'),
  listBackups: () => ipcRenderer.invoke('state:backups'),
  previewRollback: index => ipcRenderer.invoke('state:rollback-preview', index),
  rollbackState: index => ipcRenderer.invoke('state:rollback', index),
  loadLinkReport: () => ipcRenderer.invoke('reports:links'),
  onCoursesChanged: callback => subscribe('courses:changed', callback),
  onPinChanged: callback => subscribe('window:pinChanged', callback),
  window: {
    minimize: () => ipcRenderer.send('window:minimize'),
    togglePin: () => ipcRenderer.invoke('window:togglePin'),
    close: () => ipcRenderer.send('window:close'),
  },
});
