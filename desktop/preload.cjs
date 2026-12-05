const { contextBridge, ipcRenderer } = require('electron');
const calls = ['settings','dashboard','companion','tray','connection','offline','rust','alarm','telegram','telegram-test','telegram-link','telegram-open','timers','players',
  'notifications','test-alert','sound-file','alarm-audio','profiles','steam','diagnostics','diagnostic-export','game','map-pins','acknowledge','snooze'];
contextBridge.exposeInMainWorld('trip', Object.fromEntries(calls.map(name =>
  [name, (...args) => ipcRenderer.invoke(`trip:${name}`, ...args)])));









