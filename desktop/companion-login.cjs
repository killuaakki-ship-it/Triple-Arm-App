const { BrowserWindow, session } = require('electron');
const { randomUUID } = require('node:crypto');

function connectCompanion(parent, adapter) {
  const isolated = session.fromPartition('rustplus-login-' + randomUUID());
  isolated.setPermissionRequestHandler((_contents, _permission, allow) => allow(false));
  const login = new BrowserWindow({
    parent, modal: true, width: 920, height: 680, title: 'Triple Arm · Вход в Rust+',
    autoHideMenuBar: true, webPreferences: { session: isolated, sandbox: true, contextIsolation: true, nodeIntegration: false }
  });
  login.removeMenu();
  login.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  const allowed = new Set([
    'https://companion-rust.facepunch.com', 'https://steamcommunity.com',
    'https://login.steampowered.com', 'https://store.steampowered.com', 'https://app.playrust.com'
  ]);
  return new Promise((resolve, reject) => {
    let done = false;
    const limit = setTimeout(() => finish(new Error('COMPANION_LOGIN_TIMEOUT')), 7 * 60 * 1000);
    const finish = (error, value) => {
      if (done) return;
      done = true;
      clearTimeout(limit);
      if (!login.isDestroyed()) login.destroy();
      void isolated.clearStorageData().catch(() => {});
      if (error) reject(error);
      else resolve(value);
    };
    function navigate(event, next) {
      const url = typeof next === 'string' ? next : event.url ?? next?.url;
      if (typeof url !== 'string') return;
      let target;
      try { target = new URL(url); } catch { event.preventDefault(); return; }
      if (!allowed.has(target.origin)) { event.preventDefault(); return; }
      const code = adapter.callbackCode(url);
      if (!code || done) return;
      event.preventDefault();
      finish(null, code);
    }
    login.webContents.on('will-redirect', navigate);
    login.webContents.on('will-navigate', navigate);
    login.webContents.on('did-navigate-in-page', navigate);
    login.on('closed', () => finish(new Error('COMPANION_LOGIN_CANCELLED')));
    login.loadURL(adapter.loginUrl()).catch(() => finish(new Error('COMPANION_LOGIN_FAILED')));
  });
}

module.exports = { connectCompanion };
