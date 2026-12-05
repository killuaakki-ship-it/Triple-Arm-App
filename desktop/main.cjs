const { randomBytes } = require('node:crypto');
const { app, BrowserWindow, ipcMain, safeStorage, Notification, Tray, Menu, nativeImage, shell, screen, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { existsSync } = require('node:fs');
const { connectCompanion } = require('./companion-login.cjs');

const appId = 'com.triputility.rustcopilot';
const currentDataPath = app.getPath('userData');
if (app.isPackaged && !existsSync(path.join(currentDataPath, 'settings.dat'))) {
  const previous = ['Trip Rust Copilot','trip-rust-copilot'].map(name =>
    path.join(app.getPath('appData'), name)).find(dir => existsSync(path.join(dir, 'settings.dat')));
  if (previous) app.setPath('userData', previous);
}
app.setName('Triple Arm');
Menu.setApplicationMenu(null);
const entry = path.join(__dirname, 'index.html');
const soundPath = () => path.join(app.getPath('userData'), 'custom-alarm.wav');
const configPath = () => path.join(app.getPath('userData'), 'settings.dat');
const defaults = () => ({
  mode: 'local',
  service: { alarm: { name: 'Основная база', enabled: true, cooldown: 30 } },
  windows: { toast: true, overlay: true, sound: true, volume: 60, tray: false, autostart: false, customSound: false,
    quiet: false, quietStart: '23:00', quietEnd: '07:00', display: 'cursor' }
});
let state = defaults();
let local;
let localError;
let localKey;
let modules;
let main;
let alarmView;
let tray;
let quitting = false;
let muteUntil = 0;
let steamRequest;
let syncing = false;
let lastSeen = null;
let seenPlayerExits;
let transition = Promise.resolve();
const lock = app.requestSingleInstanceLock();
if (!lock) app.quit();
app.on('second-instance', () => main?.show());

function secureWindow(options) {
  const window = new BrowserWindow({
    ...options,
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true,
      nodeIntegration: false, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required'
    }
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.webContents.session.setPermissionRequestHandler((_contents, _permission, reply) => reply(false));
  return window;
}

function requireSource(event, allowOverlay = false) {
  const trusted = event.sender === main?.webContents || (allowOverlay && event.sender === alarmView?.webContents);
  if (!trusted || event.senderFrame !== event.sender.mainFrame) throw new Error('IPC_ACCESS_DENIED');
}

function validateRemote(base, key) {
  if (typeof base !== 'string' || typeof key !== 'string' || !/^[!-~]{32,512}$/.test(key)) {
    throw new Error('INVALID_API_SETTINGS');
  }
  let url;
  try { url = new URL(base.trim()); }
  catch { throw new Error('INVALID_API_SETTINGS'); }
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) ||
      url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new Error('INVALID_API_SETTINGS');
  }
  return { base: url.origin, key };
}

function endpoint() {
  if (state.mode === 'remote') return state.remote;
  return local && { base: `http://127.0.0.1:${local.port}`, key: localKey };
}

async function request(connection, route, method = 'GET', payload) {
  if (!connection) throw new Error(localError || 'LOCAL_API_STARTING');
  let response;
  try {
    response = await fetch(connection.base + route, {
      method, body: payload === undefined ? undefined : JSON.stringify(payload),
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${connection.key}` },
      signal: AbortSignal.timeout(route === '/rustplus/map' ? 42000 : 10000), redirect: 'error'
    });
  } catch {
    throw new Error('API_UNREACHABLE');
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    if (response.status === 401) throw new Error('API_HTTP_401');
    const code = data?.error;
    if (typeof code === 'string' && /^[A-Z_0-9]+$/.test(code)) throw new Error(code);
    throw new Error(`API_HTTP_${response.status}`);
  }
  return data;
}

function publicState() {
  const { rust, telegram, alarm } = state.service;
  return {
    mode: state.mode, remoteAddress: state.remote?.base || '',
    rust: rust && { host: rust.host, port: rust.port, playerId: rust.playerId, alarmId: rust.alarmId, proxy: rust.proxy },
    telegram: telegram && { chatId: telegram.chatId, commands: telegram.commands },
    alarm, windows: state.windows,
    localPort: local?.port ?? null,
    companion: state.companion ? { steamId: state.companion.steamId, syncedAt: state.companion.syncedAt } : null,
    detectedDevices: state.profiles?.find(profile => profile.id === state.activeProfile)?.devices ?? [],
    steam: state.steam,
    profiles: (state.profiles || []).map(({ id, label, rust }) => ({ id, label, host: rust.host, port: rust.port, detected: Boolean(rust.serverId) })),
    activeProfile: state.activeProfile
  };
}

async function persist(next) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('SECURE_STORAGE_UNAVAILABLE');
  await fs.mkdir(path.dirname(configPath()), { recursive: true });
  await fs.writeFile(configPath() + '.tmp', safeStorage.encryptString(JSON.stringify(next)));
  await fs.rename(configPath() + '.tmp', configPath());
}

async function update(change) {
  const task = transition.then(async () => {
    const next = await change(state);
    await persist(next);
    const reset = next.mode !== state.mode || next.remote !== state.remote ||
      next.service.rust !== state.service.rust;
    const previousService = state.service;
    state = next;
    if (reset) { lastSeen = null; seenPlayerExits = undefined; }
    if (next.service !== previousService && local) {
      await local.apply(next.mode === 'local' ? next.service : { alarm: next.service.alarm });
    } else if (reset && local) {
      await local.apply(next.mode === 'local' ? next.service : { alarm: next.service.alarm });
    }
    return publicState();
  });
  transition = task.catch(() => {});
  return task;
}

function chooseResult(operation) {
  return async (event, ...args) => {
    requireSource(event);
    try { return { ok: true, result: await operation(...args) }; }
    catch (error) {
      const message = error.message;
      return { ok: false, error: typeof message === 'string' && /^[A-Z_0-9]+$/.test(message) ? message : 'UNEXPECTED_ERROR' };
    }
  };
}

function inQuietHours(prefs, now = new Date()) {
  if (!prefs.quiet || prefs.quietStart === prefs.quietEnd) return false;
  const minute = now.getHours() * 60 + now.getMinutes();
  const parse = time => time.split(':').reduce((hours, part) => hours * 60 + Number(part), 0);
  const start = parse(prefs.quietStart);
  const end = parse(prefs.quietEnd);
  return start < end ? minute >= start && minute < end : minute >= start || minute < end;
}

function notify(alarm, test = false) {
  if (!test && inQuietHours(state.windows)) return;
  if (state.windows.toast && Notification.isSupported()) new Notification({
    title: test ? 'Тест RAID ALERT' : 'RAID ALERT', body: `${alarm.device_name} · ${alarm.server_name}`
  }).show();
  const sound = state.windows.sound && state.windows.volume > 0 && (test || Date.now() >= muteUntil);
  if (!state.windows.overlay && !sound) return;
  if (!alarmView || alarmView.isDestroyed()) {
    alarmView = secureWindow({ width: 465, height: 325, frame: false, show: false,
      alwaysOnTop: true, resizable: false, backgroundColor: '#111114' });
  }
  const display = state.windows.display === 'primary' ? screen.getPrimaryDisplay()
    : screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const work = display.workArea;
  alarmView.setPosition(Math.round(work.x + Math.max(0, (work.width - 465) / 2)),
    Math.round(work.y + Math.max(0, (work.height - 325) / 2)));
  const url = new URL('alert.html', pathToFileURL(entry));
  url.search = new URLSearchParams({
    id: alarm.id, server: alarm.server_name, device: alarm.device_name, at: alarm.observed_at,
    volume: String(sound ? state.windows.volume : 0), test: String(test), custom: String(state.windows.customSound)
  }).toString();
  void alarmView.loadURL(url.href).then(() => {
    if (state.windows.overlay) alarmView.showInactive();
    else setTimeout(() => { if (!alarmView?.isDestroyed()) alarmView?.close(); }, 5500);
  }).catch(() => {});
}

async function dashboard() {
  const route = endpoint();
  const data = await request(route, '/dashboard');
  const current = endpoint();
  if (current?.base !== route.base || current?.key !== route.key) throw new Error('CONNECTION_CHANGED');
  const exits = data.playerExits || [];
  if (seenPlayerExits && state.windows.toast && Notification.isSupported() && !inQuietHours(state.windows)) {
    const labels = { STEAM:'вышел из Steam', RUST_TEAM:'стал офлайн в команде Rust+', SERVER_LOG:'вышел с Rust-сервера' };
    for (const event of exits.filter(item => !seenPlayerExits.has(item.key) &&
      Date.now() - Date.parse(item.at) <= 3 * 60 * 1000).slice(0,5).reverse()) {
      new Notification({ title:'Трекер игроков', body:event.name + ' · ' + labels[event.source] }).show();
    }
  }
  seenPlayerExits = new Set(exits.map(event => event.key));
  const latest = data.alarms?.[0];
  if (lastSeen !== null && latest && BigInt(latest.id) > lastSeen && !latest.acknowledged_at) notify(latest);
  if (lastSeen === null || (latest && BigInt(latest.id) > lastSeen)) lastSeen = BigInt(latest?.id ?? 0);
  return data;
}

function setupTray() {
  if (tray) return;
  tray = new Tray(nativeImage.createFromPath(path.join(__dirname, 'icon.png')));
  tray.setToolTip('Triple Arm');
  tray.on('click', () => main.show());
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Открыть', click: () => main.show() },
    { label: 'Выход', click: () => app.quit() }
  ]));
}

if (lock) app.whenReady().then(async () => {
  app.setAppUserModelId(appId);
  try {
    const data = await fs.readFile(configPath());
    const disk = JSON.parse(safeStorage.decryptString(data));
    state = { ...defaults(), ...disk, windows: { ...defaults().windows, ...disk.windows } };
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('SECURE_SETTINGS_UNAVAILABLE');
  }
  const [service, db, validation] = await Promise.all([
    import('../dist/server/service.js'), import('../dist/server/database.js'), import('../dist/server/settings.js')
  ]);
  modules = validation;
  localKey = randomBytes(32).toString('hex');
  void service.startService({
    db: db.embedded(path.join(app.getPath('userData'), 'postgres')),
    host: '127.0.0.1', port: 0, key: localKey
  }, state.mode === 'local' ? state.service : { alarm: state.service.alarm }).then(async started => {
    local = started;
    // Apply changes saved while PostgreSQL was starting.
    await local.apply(state.mode === 'local' ? state.service : { alarm: state.service.alarm });
    if (quitting) await local.close();
  }).catch(() => { localError = 'LOCAL_DATABASE_UNAVAILABLE'; });

  ipcMain.handle('trip:settings', chooseResult(publicState));
  ipcMain.handle('trip:dashboard', chooseResult(dashboard));
  ipcMain.handle('trip:connection', chooseResult((mode, address, key) => update(async previous => {
    if (mode === 'local') return { ...previous, mode };
    if (mode !== 'remote') throw new Error('INVALID_API_SETTINGS');
    const remote = validateRemote(address, key || (address?.trim() === previous.remote?.base ? previous.remote?.key : undefined));
    await request(remote, '/dashboard');
    return { ...previous, mode, remote };
  })));
  ipcMain.handle('trip:offline', chooseResult(async (action, passphrase) => {
    if (action === 'ifttt') {
      await shell.openExternal('https://ifttt.com/applets/Bj56bARc-send-a-telegram-alert-when-a-rust-smart-alarm-triggers');
      return true;
    }
    if (action !== 'export' || state.mode !== 'local') throw new Error('INVALID_REQUEST');
    const service = state.service;
    const recipient = await local?.deliveryRecipient();
    if (!recipient) throw new Error('WORKER_TELEGRAM_REQUIRED');
    const { exportWorker } = await import('../dist/server/worker-profile.js');
    const contents = exportWorker({
      ...service, telegram: { token:recipient.token, chatId:recipient.chatId, commands:false }
    }, passphrase);
    const selected = await dialog.showSaveDialog(main, {
      title:'Экспорт профиля для постоянно работающего сервера', defaultPath:'triple-arm-worker.taw',
      filters:[{name:'Зашифрованный профиль Triple Arm',extensions:['taw']}]
    });
    if (selected.canceled || !selected.filePath) return false;
    await fs.writeFile(selected.filePath, contents + '\n', {encoding:'utf8'});
    return true;
  }));
  ipcMain.handle('trip:rust', chooseResult(fields => update(previous => {
    if (previous.mode !== 'local') throw new Error('REMOTE_MANAGED');
    const rust = modules.parseRust({ ...fields, playerToken: fields.playerToken || previous.service.rust?.playerToken });
    const label = modules.text(fields.label || rust.host, 80);
    const saved = previous.profiles?.find(item => item.id === previous.activeProfile);
    const id = saved?.rust.serverId ? randomBytes(12).toString('hex') : previous.activeProfile || randomBytes(12).toString('hex');
    const previousProfiles = previous.profiles || [];
    if (previousProfiles.length >= 20 && !previousProfiles.some(item => item.id === id)) {
      throw new Error('TOO_MANY_PROFILES');
    }
    const profiles = [...previousProfiles.filter(item => item.id !== id), { id, label, rust }];
    return { ...previous, activeProfile: id, profiles, service: { ...previous.service, rust } };
  })));
  ipcMain.handle('trip:tray', chooseResult(() => { main.hide(); return true; }));
  async function companionAccount(action) {
    if (syncing) throw new Error('COMPANION_SYNC_BUSY');
    if (state.mode !== 'local') throw new Error('REMOTE_MANAGED');
    if (action === 'logout') return update(previous => {
      const profiles = previous.profiles?.filter(profile => !profile.rust.serverId);
      const active = profiles?.find(profile => profile.id === previous.activeProfile);
      return { ...previous, profiles, companion: undefined, activeProfile: active?.id,
        service: { ...previous.service, rust: active?.rust } };
    });
    syncing = true;
    try {
      const adapter = await import('../dist/server/companion.js');
      const session = action === 'login' ? await adapter.exchange(await connectCompanion(main, adapter))
        : action === 'sync' || action === 'auto' ? state.companion : undefined;
      if (!session) throw new Error('COMPANION_LOGIN_REQUIRED');
      const result = await adapter.syncCompanion(session);
      const existing = state.profiles?.filter(profile => profile.rust.serverId) ?? [];
      if (action === 'auto' && JSON.stringify(result.profiles) === JSON.stringify(existing)) return publicState();
      return await update(previous => {
        const manual = (previous.profiles ?? []).filter(profile => !profile.rust.serverId);
        const matched = result.profiles.find(profile => profile.id === previous.activeProfile)
          ?? (action !== 'login' ? manual.find(profile => profile.id === previous.activeProfile) : undefined)
          ?? result.profiles.find(profile => profile.id === result.active) ?? result.profiles[0];
        const detectedAlarm = matched?.devices?.find(device => device.id === matched.rust.alarmId);
        return {
          ...previous, companion: { token: session.token, steamId: session.steamId, syncedAt: new Date().toISOString() },
          profiles: [...result.profiles, ...manual], activeProfile: matched?.id,
          service: { ...previous.service, rust: matched?.rust,
            alarm: detectedAlarm && (matched.id !== previous.activeProfile || !previous.service.rust?.alarmId)
              ? { ...previous.service.alarm, name: detectedAlarm.label } : previous.service.alarm }
        };
      });
    } finally { syncing = false; }
  }
  ipcMain.handle('trip:companion', chooseResult(companionAccount));
  function refreshCompanion() {
    if (state.mode === 'local' && state.companion && !syncing && !quitting) {
      void companionAccount('auto').catch(() => {});
    }
  }
  ipcMain.handle('trip:profiles', chooseResult((action, id) => update(previous => {
    if (previous.mode !== 'local') throw new Error('REMOTE_MANAGED');
    if (action === 'new') return { ...previous, activeProfile: undefined, service: { ...previous.service, rust: undefined } };
    const profile = previous.profiles?.find(item => item.id === id);
    if (!profile) throw new Error('PROFILE_NOT_FOUND');
    if (action === 'activate') {
      return { ...previous, activeProfile: id, service: { ...previous.service, rust: profile.rust } };
    }
    if (action === 'delete') {
      const profiles = previous.profiles.filter(item => item.id !== id);
      return previous.activeProfile === id
        ? { ...previous, profiles, activeProfile: undefined, service: { ...previous.service, rust: undefined } }
        : { ...previous, profiles };
    }
    throw new Error('INVALID_REQUEST');
  })));
  ipcMain.handle('trip:steam', chooseResult(async action => {
    if (action === 'logout') {
      steamRequest?.abort();
      return update(previous => ({ ...previous, steam: undefined }));
    }
    if (action === 'official') { await shell.openExternal('https://app.playrust.com/'); return publicState(); }
    if (action !== 'login') throw new Error('INVALID_REQUEST');
    if (steamRequest) throw new Error('STEAM_IN_PROGRESS');
    steamRequest = new AbortController();
    try {
      const { beginSteam } = await import('../dist/server/steam.js');
      const steamId = await beginSteam(url => shell.openExternal(url), steamRequest.signal);
      return await update(previous => ({ ...previous, steam: { steamId, verifiedAt: new Date().toISOString() } }));
    } finally {
      steamRequest = undefined;
    }
  }));
  ipcMain.handle('trip:alarm', chooseResult(fields => update(previous => {
    if (previous.mode !== 'local') throw new Error('REMOTE_MANAGED');
    const alarm = { name: modules.text(fields.name, 80), enabled: fields.enabled === true,
      cooldown: modules.whole(fields.cooldown, 0, 3600) };
    if (!alarm.name) throw new Error('INVALID_ALARM_NAME');
    return { ...previous, service: { ...previous.service, alarm } };
  })));
  ipcMain.handle('trip:telegram', chooseResult(fields => update(async previous => {
    if (previous.mode !== 'local') throw new Error('REMOTE_MANAGED');
    const telegram = fields.enabled ? modules.parseTelegram({
      ...fields, token: fields.token || previous.service.telegram?.token
    }) : undefined;
    if (telegram && telegram.token !== previous.service.telegram?.token) {
      const { telegramIdentity } = await import('../dist/server/telegram.js');
      await telegramIdentity(telegram.token);
    }
    return { ...previous, service: { ...previous.service, telegram } };
  })));
  ipcMain.handle('trip:telegram-open', chooseResult(async action => {
    if (action === 'father') {
      await shell.openExternal('https://t.me/BotFather');
      return true;
    }
    if (action !== 'link') throw new Error('INVALID_REQUEST');
    const result = await request(endpoint(), '/telegram/link/start', 'POST');
    const link = new URL(result.url);
    if (link.origin !== 'https://t.me' || !/^\/[A-Za-z0-9_]{5,32}$/.test(link.pathname) ||
        !/^triple_[A-Za-z0-9_-]{24}$/.test(link.searchParams.get('start') ?? '')) throw new Error('INVALID_REQUEST');
    await shell.openExternal(link.href);
    return { username: result.username };
  }));
  ipcMain.handle('trip:telegram-link', chooseResult(code => request(endpoint(), '/telegram/link', 'POST', { code })));
  ipcMain.handle('trip:players', chooseResult(async (action, input) => {
    if (action === 'list') return request(endpoint(), '/players');
    if (action === 'exits') return request(endpoint(), '/players/exits');
    if (action === 'import-log') {
      const selected = await dialog.showOpenDialog(main, {
        title:'Импорт журнала сервера Rust', properties:['openFile'], filters:[{name:'Triple Arm JSONL',extensions:['jsonl']}]
      });
      if (selected.canceled) return null;
      const file = selected.filePaths[0];
      if ((await fs.stat(file)).size > 1024 * 1024) throw new Error('PLAYER_LOG_TOO_LARGE');
      let rows;
      try { rows = (await fs.readFile(file, 'utf8')).split(/\r?\n/).filter(line => line.trim()).map(line => JSON.parse(line)); }
      catch { throw new Error('INVALID_PLAYER_LOG'); }
      return request(endpoint(), '/players/log', 'POST', { rows });
    }
    if (action === 'add') return request(endpoint(), '/players', 'POST', {
      steam: modules.text(input?.steam, 17), alias: modules.text(input?.alias, 80),
      group: modules.text(input?.group, 80), note: modules.text(input?.note, 250)
    });
    if (typeof input === 'string' && /^\d{1,18}$/.test(input)) {
      if (action === 'log') return request(endpoint(), '/players/' + input + '/log');
      if (action === 'observations') return request(endpoint(), '/players/' + input);
      if (action === 'delete') return request(endpoint(), '/players/' + input, 'DELETE');
    }
    throw new Error('INVALID_TRACKER');
  }));
  ipcMain.handle('trip:timers', chooseResult((action, data) => {
    if (action === 'list') return request(endpoint(), '/timers');
    if (action === 'start') return request(endpoint(), '/timers', 'POST', {
      title: modules.text(data?.title, 80), minutes: modules.whole(data?.minutes, 1, 10080)
    });
    if (action === 'cancel' && /^\d{1,18}$/.test(data)) return request(endpoint(), '/timers/' + data, 'DELETE');
    throw new Error('INVALID_TIMER');
  }));
  ipcMain.handle('trip:telegram-test', chooseResult(() => request(endpoint(), '/telegram/test', 'POST')));
  ipcMain.handle('trip:notifications', chooseResult(async fields => {
    const windows = {
      toast: fields.toast === true, overlay: fields.overlay === true, sound: fields.sound === true,
      volume: modules.whole(fields.volume, 0, 100), tray: fields.tray === true, autostart: fields.autostart === true,
      customSound: state.windows.customSound, quiet: fields.quiet === true,
      quietStart: fields.quietStart || '23:00', quietEnd: fields.quietEnd || '07:00',
      display: fields.display === 'primary' ? 'primary' : 'cursor'
    };
    const clock = /^([01]\d|2[0-3]):[0-5]\d$/;
    if (!clock.test(windows.quietStart) || !clock.test(windows.quietEnd)) throw new Error('INVALID_QUIET_HOURS');
    const result = await update(previous => ({ ...previous, windows }));
    setupTray();
    if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: windows.autostart });
    return result;
  }));
  ipcMain.handle('trip:test-alert', chooseResult(() => {
    notify({ id: 'test', server_name: 'Тестовое уведомление', device_name: 'Проверка Windows', observed_at: new Date().toISOString() }, true);
    return true;
  }));
  ipcMain.handle('trip:sound-file', chooseResult(async action => {
    if (action === 'reset') return update(previous => ({
      ...previous, windows: { ...previous.windows, customSound: false }
    }));
    const selected = await dialog.showOpenDialog(main, {
      title: 'Звук тревоги', properties: ['openFile'], filters: [{ name: 'WAV', extensions: ['wav'] }]
    });
    if (selected.canceled) return publicState();
    const chosen = selected.filePaths[0];
    const stat = await fs.stat(chosen);
    if (!stat.isFile() || stat.size < 44 || stat.size > 6 * 1024 * 1024) throw new Error('INVALID_SOUND_FILE');
    const bytes = await fs.readFile(chosen);
    if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WAVE') {
      throw new Error('INVALID_SOUND_FILE');
    }
    await fs.writeFile(soundPath() + '.tmp', bytes);
    await fs.rename(soundPath() + '.tmp', soundPath());
    return update(previous => ({ ...previous, windows: { ...previous.windows, customSound: true } }));
  }));
  ipcMain.handle('trip:alarm-audio', async event => {
    requireSource(event, true);
    if (event.sender !== alarmView?.webContents || !state.windows.customSound) return null;
    try { return await fs.readFile(soundPath()); }
    catch { return null; }
  });
  ipcMain.handle('trip:game', chooseResult(async (action, payload) => {
    if (action === 'events-status') return request(endpoint(), '/events/status');
    if (action === 'events') return request(endpoint(), '/events');
    if (['team', 'time', 'markers', 'map', 'chat'].includes(action)) {
      return request(endpoint(), '/rustplus/' + action);
    }
    if (action === 'send-chat') return request(endpoint(), '/rustplus/chat', 'POST', { message: payload });
    if (action === 'device' || action === 'switch') {
      const id = modules.rustEntityId(payload?.id);
      if (action === 'switch' && typeof payload?.value !== 'boolean') throw new Error('INVALID_SWITCH_VALUE');
      return request(endpoint(), '/rustplus/devices/' + id, action === 'switch' ? 'POST' : 'GET',
        action === 'switch' ? { value: payload.value } : undefined);
    }
    throw new Error('INVALID_REQUEST');
  }));
  ipcMain.handle('trip:map-pins', chooseResult(async (key, pins) => {
    if (typeof key !== 'string' || key.length > 256) throw new Error('INVALID_REQUEST');
    const safeKey = 'map:' + key;
    if (pins === undefined) return state.mapPins?.[safeKey] ?? [];
    if (!Array.isArray(pins) || pins.length > 100) throw new Error('INVALID_REQUEST');
    const values = pins.map(pin => {
      if (!Number.isFinite(pin.x) || !Number.isFinite(pin.y) || !['#ff806c', '#e6cc79', '#81d2b5'].includes(pin.color)) {
        throw new Error('INVALID_REQUEST');
      }
      return { x: pin.x, y: pin.y, name: modules.text(pin.name, 48), color: pin.color };
    });
    await update(previous => {
      const mapPins = { ...previous.mapPins, [safeKey]: values };
      for (const obsolete of Object.keys(mapPins).slice(0, -20)) delete mapPins[obsolete];
      return { ...previous, mapPins };
    });
    return values;
  }));
  async function diagnostics() {
    const connection = endpoint();
    let api;
    try { await request(connection, '/health'); api = 'ONLINE'; }
    catch (error) { api = error.message; }
    return { mode: state.mode, api, address: connection?.base, version: app.getVersion(), platform: process.platform };
  }
  ipcMain.handle('trip:diagnostics', chooseResult(diagnostics));
  ipcMain.handle('trip:diagnostic-export', chooseResult(async () => {
    const info = await diagnostics();
    const result = await dialog.showSaveDialog(main, {
      title: 'Экспорт диагностики', defaultPath: 'Trip-Rust-Copilot-diagnostics.json',
      filters: [{ name: 'JSON', extensions: ['json'] }]
    });
    if (result.canceled || !result.filePath) return false;
    await fs.writeFile(result.filePath, JSON.stringify({
      version: info.version, platform: info.platform, mode: info.mode, api: info.api, generatedAt: new Date().toISOString()
    }, null, 2), 'utf8');
    return true;
  }));
  ipcMain.handle('trip:acknowledge', async (event, id) => {
    requireSource(event, true);
    if (typeof id !== 'string' || !/^\d{1,18}$/.test(id)) return false;
    try { await request(endpoint(), `/alarms/${id}/ack`, 'POST'); return true; }
    catch { return false; }
  });
  ipcMain.handle('trip:snooze', (event) => {
    requireSource(event, true);
    muteUntil = Date.now() + 10 * 60 * 1000;
  });

  main = secureWindow({ width: 1140, height: 810, minWidth: 750, minHeight: 590, frame: false, backgroundColor: '#111114' });
  main.on('close', event => {
    if (!quitting) { event.preventDefault(); main.hide(); }
  });
  setupTray();
  await main.loadFile(entry);
  refreshCompanion();
  setInterval(refreshCompanion, 40000).unref();
}).catch(() => {
  console.error('DESKTOP_STARTUP_FAILED');
  app.exit(1);
});

app.on('before-quit', event => {
  if (quitting) return;
  quitting = true;
  steamRequest?.abort();
  if (!local) return;
  event.preventDefault();
  void local.close().finally(() => app.quit());
});
app.on('window-all-closed', () => app.quit());


















