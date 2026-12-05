const get = id => document.getElementById(id);
const labels = {
  LOCAL_API_STARTING: 'Встроенный сервис запускается.',
  LOCAL_DATABASE_UNAVAILABLE: 'Встроенная база данных недоступна.',
  PAIRING_REQUIRED: 'API работает. Нажми «Подключить Rust+» в разделе «Сервер Rust+».',
  CONNECTING: 'Проверяем соединение с Rust+.',
  CONNECTED: 'Rust+ подключён.',
  HANDSHAKE_TIMEOUT: 'Rust+ не принял соединение вовремя. Проверь порт и режим прокси.',
  SOCKET_CLOSED: 'Rust+ недоступен. Идёт повторное подключение.',
  REQUEST_TIMEOUT: 'Rust+ не ответил на запрос. Проверь сервер и порт.',
  REQUEST_REJECTED: 'Сервер отклонил запрос. Проверь данные сопряжения.',
  INVALID_SMART_ALARM: 'Сервер не подтвердил этот Smart Alarm. Проверь ID и привязку.',
  DATABASE_WRITE_FAILED: 'Сигнал не записан. Проверь базу данных.',
  API_UNREACHABLE: 'API недоступен. Проверь адрес и запуск сервиса.',
  API_HTTP_401: 'API отклонил ключ. Проверь TRIP_API_KEY на сервере.',
  INVALID_API_SETTINGS: 'Введи HTTPS-адрес или локальный HTTP и ключ от 32 символов.',
  INVALID_RUST_HOST: 'Введи домен или IPv4 без https:// и порта.',
  INVALID_STEAM_ID: 'SteamID64 должен содержать 17 цифр.',
  INVALID_NUMBER: 'Проверь числовые поля. При первом сопряжении нужен токен игрока.',
  INVALID_TELEGRAM_TOKEN: 'Проверь токен Telegram-бота.',
  INVALID_TELEGRAM_CHAT: 'Укажи числовой ID чата.',
  COMPANION_LOGIN_FAILED: 'Facepunch не завершил вход. Попробуй подключиться ещё раз.',
  COMPANION_LOGIN_TIMEOUT: 'Время входа истекло.',
  COMPANION_LOGIN_CANCELLED: 'Вход отменён.',
  COMPANION_LOGIN_REQUIRED: 'Сначала подключи аккаунт Rust+.',
  COMPANION_SESSION_EXPIRED: 'Сессия Rust+ истекла. Нажми «Подключить Rust+».',
  COMPANION_SYNC_FAILED: 'Не удалось получить список серверов у Facepunch.',
  COMPANION_SYNC_FORMAT: 'Facepunch вернул неподдерживаемый формат списка.',
  COMPANION_SYNC_BUSY: 'Уже проверяем подключение.',
  PROFILE_NOT_FOUND: 'Профиль сервера не найден.',
  TOO_MANY_PROFILES: 'Можно сохранить до 20 серверов.',
  STEAM_INVALID_RESPONSE: 'Steam не подтвердил вход.',
  STEAM_TIMED_OUT: 'Время входа истекло. Попробуй снова.',
  STEAM_CANCELLED: 'Вход отменён.',
  STEAM_BROWSER_UNAVAILABLE: 'Не удалось открыть системный браузер.',
  INVALID_TIMER: 'Проверь название и длительность таймера от 1 минуты до 7 дней.',
  INVALID_LINK_CODE: 'Код недействителен или истёк.',
  TELEGRAM_LINK_REQUIRED: 'Сначала привяжи личный чат или задай ID чата.',
  TELEGRAM_BOT_UNVERIFIED: 'Telegram не подтвердил токен бота. Проверь его в BotFather.',
  TELEGRAM_MANUAL_CHAT: 'Чат уже указан вручную. Для привязки по ссылке очисти это поле.',
  TELEGRAM_NOT_CONFIGURED: 'Сначала сохрани настройки Telegram.',
  TELEGRAM_HTTP_400: 'Telegram отклонил запрос. Проверь ID чата и отправь /start боту.',
  TELEGRAM_HTTP_401: 'Telegram отклонил токен.',
  TELEGRAM_HTTP_403: 'У бота нет доступа к чату.',
  TEST_COOLDOWN: 'Между тестами должно пройти 10 секунд.',
  SECURE_STORAGE_UNAVAILABLE: 'Windows не предоставила защищённое хранилище.',
  INVALID_ALARM_NAME: 'Укажи название сигнализации.',
  REMOTE_MANAGED: 'Эти параметры задаются на удалённом сервере.',
  ONLINE: 'Доступен'
};
const message = code => labels[code] || code || 'Неизвестная ошибка';
const delivery = { pending: 'В очереди', sending: 'Отправляется', sent: 'Отправлено', failed: 'Ошибка' };
const time = value => value ? new Date(value).toLocaleString() : '—';
let settings;
let activeTab = 'overview';

function openTab(tab) {
  activeTab = tab;
  for (const button of document.querySelectorAll('[data-tab]')) {
    if (button.dataset.tab === tab) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  for (const section of document.querySelectorAll('main section')) section.hidden = section.id !== tab;
  if (tab === 'diagnostics') void diagnostics();
  if (tab === 'rust' || tab === 'devices') void window.trip.settings().then(result => {
    if (result.ok && result.result.companion?.syncedAt !== settings?.companion?.syncedAt) renderSettings(result.result);
  });
  if (tab === 'history') void updateDashboard().catch(() => {});
  window.dispatchEvent(new CustomEvent('trip-tab', { detail: tab }));
}

for (const button of document.querySelectorAll('[data-tab], [data-open]')) {
  button.addEventListener('click', () => openTab(button.dataset.tab || button.dataset.open));
}

function setFields(form, data) {
  for (const [name, value] of Object.entries(data)) {
    const input = form.elements.namedItem(name);
    if (!input) continue;
    if (input.type === 'checkbox') input.checked = Boolean(value);
    else input.value = value ?? '';
  }
}

function modeHelp() {
  const remote = get('connection-form').elements.mode.value === 'remote';
  get('remote-fields').hidden = !remote;
  get('mode-help').textContent = remote
    ? 'Укажи адрес и ключ своего сервиса. Приложение проверит их перед сохранением.'
    : 'Сервис и база запускаются вместе с приложением. API-ключ вводить не нужно.';
}

function renderSettings(next) {
  settings = next;
  get('connection-mode').textContent = next.mode === 'remote' ? 'Удалённый сервис' : 'Этот компьютер';
  setFields(get('connection-form'), { mode: next.mode, address: next.remoteAddress, key: '' });
  const profileSelect = get('profile-select');
  profileSelect.replaceChildren(new Option('Новый сервер', ''), ...next.profiles.map(item => new Option(
    `${item.label} · ${item.host}:${item.port}`, item.id)));
  profileSelect.value = next.activeProfile || '';
  profileSelect.disabled = next.mode === 'remote';
  get('profile-new').disabled = next.mode === 'remote';
  get('profile-delete').disabled = next.mode === 'remote' || !next.activeProfile;
  get('steam-id').textContent = next.steam?.steamId || '—';
  get('steam-logout').disabled = !next.steam;
  const ready = Boolean(next.companion);
  const imported = next.profiles.filter(profile => profile.detected).length;
  get('companion-state').textContent = ready
    ? imported ? 'Синхронизировано серверов: ' + imported + '. Выбранный сервер подключается автоматически.'
      : 'Facepunch пока не прислал серверы. Открой свой сервер в официальном Rust+ и нажми «Обновить серверы».'
    : 'Войди в Rust+ через Steam, чтобы загрузить уже привязанные серверы и устройства.';
  get('companion-login').disabled = next.mode === 'remote';
  get('companion-sync').hidden = !ready;
  get('companion-logout').hidden = !ready;
  const devices = get('detected-devices');
  const selected = devices.value;
  devices.replaceChildren(new Option('Выбрать устройство', ''), ...next.detectedDevices.map(device =>
    new Option(device.label + ' · ' + ['', 'Smart Switch', 'Smart Alarm', 'Storage Monitor'][device.type], device.id)));
  if (next.detectedDevices.some(device => device.id === selected)) devices.value = selected;
  get('detected-device-panel').hidden = next.detectedDevices.length === 0;
  const active = next.profiles.find(item => item.id === next.activeProfile);
  setFields(get('rust-form'), {
    ...{ host: '', label: active?.label || '', port: '28082', playerId: next.steam?.steamId || '', alarmId: '', proxy: true }, ...next.rust, playerToken: ''
  });
  get('manual-rust').hidden = Boolean(active?.detected);
  get('rust-form').elements.playerToken.placeholder = next.rust ? 'Сохранён · оставь пустым' : 'Токен сопряжения';
  setFields(get('alarm-form'), next.alarm);
  setFields(get('telegram-form'), { enabled: Boolean(next.telegram), chatId: next.telegram?.chatId, commands: next.telegram?.commands, token: '' });
  get('telegram-form').elements.token.placeholder = next.telegram ? 'Сохранён · оставь пустым' : 'Токен от BotFather';
  setFields(get('notifications-form'), next.windows);
  for (const form of document.querySelectorAll('[data-local]')) {
    for (const input of form.elements) if (input.tagName !== 'OUTPUT') input.disabled = next.mode === 'remote';
    form.querySelector('output').textContent = next.mode === 'remote' ? message('REMOTE_MANAGED') : '';
  }
  get('telegram-link-form').hidden = next.mode === 'local' && (!next.telegram || Boolean(next.telegram.chatId));
  modeHelp();
}

function values(form) {
  const fields = Object.fromEntries(new FormData(form));
  for (const checkbox of form.querySelectorAll('input[type=checkbox]')) fields[checkbox.name] = checkbox.checked;
  return fields;
}

get('connection-form').elements.mode.addEventListener('change', modeHelp);
const success = {
  connection: 'Подключение применено.',
  rust: 'Данные сохранены. Результат проверки Rust+ появится в обзоре.',
  alarm: 'Настройки тревог применены.',
  telegram: 'Параметры сохранены. Нажми «Отправить тестовое сообщение» для проверки.',
  notifications: 'Настройки Windows применены.'
};
for (const form of document.querySelectorAll('form[data-action]')) {
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const fields = values(form);
    const action = form.dataset.action;
    const out = form.querySelector('output');
    const button = form.querySelector('button[type=submit]');
    if (button.disabled) return;
    button.disabled = true;
    out.textContent = 'Применяем…';
    try {
      const outcome = action === 'connection'
        ? await window.trip.connection(fields.mode, fields.address, fields.key)
        : await window.trip[action](fields);
      if (outcome.ok) renderSettings(outcome.result);
      out.dataset.error = String(!outcome.ok);
      out.textContent = outcome.ok ? success[action] : message(outcome.error);
      await updateDashboard();
    } catch {
      out.dataset.error = 'true';
      out.textContent = 'Не удалось применить настройки.';
    } finally {
      button.disabled = form.hasAttribute('data-local') && settings?.mode === 'remote';
    }
  });
}

get('telegram-test').addEventListener('click', async () => {
  const button = get('telegram-test');
  const out = get('telegram-result');
  button.disabled = true;
  out.textContent = 'Отправляем…';
  try {
    const result = await window.trip['telegram-test']();
    out.dataset.error = String(!result.ok);
    out.textContent = result.ok ? 'Telegram принял сообщение.' : message(result.error);
  } catch {
    out.textContent = 'Не удалось выполнить тест.';
  } finally {
    button.disabled = false;
  }
});

function fillAlarms(alarms) {
  get('rows').replaceChildren(...alarms.map(alarm => {
    const row = document.createElement('tr');
    for (const value of [time(alarm.observed_at), alarm.server_name, alarm.device_name,
      delivery[alarm.telegram_status] ?? '—']) row.insertCell().textContent = value;
    const cell = row.insertCell();
    if (alarm.acknowledged_at) cell.textContent = time(alarm.acknowledged_at);
    else {
      const button = document.createElement('button');
      button.textContent = 'Подтвердить';
      button.addEventListener('click', async () => {
        button.disabled = true;
        if (await window.trip.acknowledge(alarm.id)) await updateDashboard();
        else { button.textContent = 'Повторить'; button.disabled = false; }
      });
      cell.append(button);
    }
    return row;
  }));
}

let revision = 0;
async function updateDashboard() {
  const generation = ++revision;
  const response = await window.trip.dashboard();
  if (generation !== revision) return;
  const data = response.result || {};
  const code = response.ok ? data.status : response.error;
  get('status').textContent = message(code);
  get('status').dataset.state = code;
  get('serverName').textContent = data.info?.name ?? '—';
  get('population').textContent = data.info ? `${data.info.players} / ${data.info.maxPlayers}` : '—';
  get('queue').textContent = data.info?.queuedPlayers ?? '—';
  const devices = Object.entries(data.alarmStatus || {});
  const armed = devices.filter(([, state]) => state === 'ARMED' || state === 'ACTIVE').length;
  get('device').textContent = armed ? armed + ' на связи' : data.alarmName || 'Ожидает Smart Alarm';
  get('alarm-readiness').textContent = !response.ok ? message(code)
    : code !== 'CONNECTED' ? 'Ожидаем соединение с Rust+.'
    : !data.monitoringEnabled ? 'Обработка тревог выключена в настройках ниже.'
    : !devices.length ? 'В Rust+ пока нет привязанной сигнализации для этого сервера.'
    : 'На связи: ' + armed + ' из ' + devices.length;
  const statuses = { WAITING: 'Проверяем', UNAVAILABLE: 'Нет доступа или устройство недоступно', ARMED: 'На связи, сигнала нет', ACTIVE: 'Тревога' };
  get('alarm-states').replaceChildren(...devices.map(([id, state]) => {
    const item = document.createElement('li');
    const name = settings?.detectedDevices?.find(device => device.id === id)?.label || data.alarmName || 'Smart Alarm';
    item.textContent = name + ' · ' + statuses[state];
    return item;
  }));
  get('telegram-readiness').textContent = !response.ok ? message(code) : !data.telegramConfigured
    ? 'Нужен токен бота.' : data.telegramLinked ? 'Личный чат привязан. Проверь доставку тестовым сообщением.'
      : 'Бот сохранён. Осталось нажать Start в его чате.';
  get('telegram-status').textContent = data.telegramConfigured === undefined ? '—'
    : data.telegramConfigured ? (data.telegramLinked === false ? 'Ждёт привязку' : 'Настроен') : 'Отключён';
  get('updated').textContent = time(data.checkedAt);
  window.dispatchEvent(new CustomEvent('trip-rust-status', { detail: data.status }));
  const alarms = data.alarms || [];
  get('historyStatus').textContent = !response.ok ? message(code) : alarms.length ? '' : 'Тревог пока нет.';
  if (!get('history').hidden || !alarms.length) fillAlarms(alarms);
}

async function diagnostics() {
  const out = get('diagnostic-status');
  const list = get('diagnostic-details');
  out.textContent = 'Проверяем…';
  try {
    const outcome = await window.trip.diagnostics();
    list.replaceChildren();
    if (!outcome.ok) { out.textContent = message(outcome.error); return; }
    const value = outcome.result;
    for (const [label, detail] of [
      ['Версия', value.version], ['Режим', value.mode === 'local' ? 'На компьютере' : 'VPS'],
      ['Адрес', value.address ?? '—'], ['API / база данных', message(value.api)]
    ]) {
      const dt = document.createElement('dt');
      const dd = document.createElement('dd');
      dt.textContent = label;
      dd.textContent = detail;
      list.append(dt, dd);
    }
    out.textContent = '';
  } catch {
    out.textContent = 'Диагностика недоступна.';
  }
}
get('check-api').addEventListener('click', diagnostics);

async function tick() {
  try { await updateDashboard(); }
  catch { get('status').textContent = 'Связь с Windows-клиентом прервана.'; }
  finally { setTimeout(tick, activeTab === 'history' ? 2500 : 3500); }
}

void window.trip.settings().then(outcome => {
  if (outcome.ok) renderSettings(outcome.result);
  return tick();
});



get('telegram-link-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button');
  const output = form.querySelector('output');
  if (button.disabled) return;
  button.disabled = true;
  try {
    const outcome = await window.trip['telegram-link'](form.elements.code.value.trim());
    output.textContent = outcome.ok ? 'Личный чат привязан.' : message(outcome.error);
    if (outcome.ok) {
      form.elements.code.value = '';
      await updateDashboard();
    }
  } finally {
    button.disabled = false;
  }
});

async function renderTimers() {
  const outcome = await window.trip.timers('list');
  const entries = outcome.result || [];
  get('timer-status').textContent = outcome.ok ? (entries.length ? '' : 'Сохранённых таймеров нет.') : message(outcome.error);
  get('timer-list').replaceChildren(...entries.map(timer => {
    const row = document.createElement('tr');
    row.insertCell().textContent = timer.title;
    row.insertCell().textContent = time(timer.ends_at);
    const cell = row.insertCell();
    if (timer.completed_at) cell.textContent = 'Завершён';
    else {
      const cancel = document.createElement('button');
      cancel.textContent = 'Отменить';
      cancel.addEventListener('click', async () => {
        cancel.disabled = true;
        const result = await window.trip.timers('cancel', timer.id);
        if (result.ok) await renderTimers();
        else { get('timer-status').textContent = message(result.error); cancel.disabled = false; }
      });
      cell.append(cancel);
    }
    return row;
  }));
}
get('timer-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button');
  if (button.disabled) return;
  button.disabled = true;
  try {
    const outcome = await window.trip.timers('start', values(form));
    if (!outcome.ok) get('timer-status').textContent = message(outcome.error);
    else { form.elements.title.value = ''; await renderTimers(); }
  } finally {
    button.disabled = false;
  }
});
get('refresh-timers').addEventListener('click', renderTimers);
window.addEventListener('trip-tab', event => {
  if (event.detail === 'timers') void renderTimers();
});



async function profiles(action, id) {
  const out = get('profile-status');
  const outcome = await window.trip.profiles(action, id);
  out.textContent = outcome.ok ? '' : message(outcome.error);
  if (outcome.ok) { renderSettings(outcome.result); await updateDashboard(); }
}
get('profile-select').addEventListener('change', event => {
  const id = event.currentTarget.value;
  void profiles(id ? 'activate' : 'new', id);
});
get('profile-new').addEventListener('click', () => profiles('new'));
get('profile-delete').addEventListener('click', () => {
  if (settings?.activeProfile && confirm('Удалить сохранённый профиль Rust+ с этого компьютера?')) {
    void profiles('delete', settings.activeProfile);
  }
});
get('rust-official').addEventListener('click', () => window.trip.steam('official'));
for (const action of ['login', 'logout']) {
  get('steam-' + action).addEventListener('click', async event => {
    const button = event.currentTarget;
    const out = get('steam-status');
    button.disabled = true;
    out.textContent = action === 'login' ? 'Заверши подтверждение в браузере Steam.' : '';
    try {
      const result = await window.trip.steam(action);
      if (result.ok) renderSettings(result.result);
      out.textContent = result.ok ? (action === 'login' ? 'SteamID подтверждён.' : 'Выход выполнен.') : message(result.error);
    } finally {
      button.disabled = action === 'logout' && !settings?.steam;
    }
  });
}

const soundStatus = () => get('windows-test-status');
for (const action of ['pick', 'reset']) {
  get(action + '-sound').addEventListener('click', async () => {
    const result = await window.trip['sound-file'](action);
    soundStatus().textContent = result.ok ? (result.result.windows.customSound ? 'Выбран пользовательский WAV.' : 'Стандартный звук.')
      : result.error === 'INVALID_SOUND_FILE' ? 'Выбери файл WAV до 6 МБ.' : message(result.error);
    if (result.ok) renderSettings(result.result);
  });
}
get('test-alert').addEventListener('click', async () => {
  const result = await window.trip['test-alert']();
  soundStatus().textContent = result.ok ? 'Тест отправлен в выбранные каналы Windows.' : message(result.error);
});

get('export-diagnostics').addEventListener('click', async () => {
  const result = await window.trip['diagnostic-export']();
  if (result.ok && result.result) get('diagnostic-status').textContent = 'Отчёт сохранён.';
  else if (!result.ok) get('diagnostic-status').textContent = message(result.error);
});


get('send-to-tray').addEventListener('click', () => window.trip.tray());
for (const action of ['login', 'sync', 'logout']) {
  get('companion-' + action).addEventListener('click', async event => {
    const trigger = event.currentTarget;
    if (trigger.disabled) return;
    trigger.disabled = true;
    const out = get('companion-result');
    out.textContent = action === 'login' ? 'Открылся вход Facepunch. Подтверди доступ в Steam.' : 'Обновляем…';
    try {
      const response = await window.trip.companion(action);
      if (response.ok) renderSettings(response.result);
      out.textContent = response.ok
        ? action === 'logout' ? 'Аккаунт отключён.' : 'Список Facepunch обновлён.'
        : message(response.error);
      await updateDashboard();
    } finally { trigger.disabled = false; }
  });
}



get('raid-sync').addEventListener('click', async event => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const result = await window.trip.companion('sync');
    get('raid-sync-result').textContent = result.ok ? 'Список Rust+ обновлён.' : message(result.error);
    if (result.ok) { renderSettings(result.result); await updateDashboard(); }
  } finally { button.disabled = false; }
});

for (const [id, action] of [['botfather','father'], ['telegram-start-link','link']]) {
  get(id).addEventListener('click', async event => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const result = await window.trip['telegram-open'](action);
      get('telegram-open-result').textContent = !result.ok ? message(result.error)
        : action === 'link' ? 'Нажми Start в чате @' + result.result.username + '.' : 'Открыт BotFather.';
    } finally { button.disabled = false; }
  });
}


const tokenField = get('telegram-form').elements.token;
tokenField.addEventListener('input', () => {
  if (tokenField.value.trim()) get('telegram-form').elements.enabled.checked = true;
});

get('offline-export').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button');
  const field = get('offline-passphrase');
  button.disabled = true;
  try {
    const result = await window.trip.offline('export', field.value);
    const errors = {
      WORKER_TELEGRAM_REQUIRED:'Сначала привяжи Telegram и проверь тестовое сообщение.',
      WORKER_COMPANION_REQUIRED:'Для переноса нужен сервер, подключённый через Facepunch.'
    };
    get('offline-result').textContent = result.ok
      ? result.result ? 'Зашифрованный профиль сохранён. Для работы запусти сервис на своём VPS.' : ''
      : errors[result.error] || message(result.error);
  } finally { field.value = ''; button.disabled = false; }
});
get('offline-ifttt').addEventListener('click', () => window.trip.offline('ifttt'));
