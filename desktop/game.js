const gameLabels = {
  RUST_NOT_CONNECTED: 'Сначала подключи Rust+ в разделе «Сервер Rust+».',
  RUST_CONNECTION_CHANGED: 'Соединение Rust+ изменилось. Повтори запрос.',
  RUST_BUSY: 'Rust+ обрабатывает предыдущие запросы.',
  TEAM_UNAVAILABLE: 'Сервер не предоставил состав команды.',
  MAP_UNAVAILABLE: 'Карта ещё недоступна. Проверь соединение Rust+.',
  MAP_MARKERS_UNAVAILABLE: 'Сервер не предоставил маркеры.',
  INVALID_MAP_IMAGE: 'Сервер прислал неподдерживаемое изображение карты.',
  CHAT_UNAVAILABLE: 'Сервер не предоставил командный чат.',
  CHAT_NOT_CONFIRMED: 'Rust+ не подтвердил отправку.',
  DEVICE_UNAVAILABLE: 'Состояние устройства недоступно.',
  NOT_A_SMART_SWITCH: 'Сервер не подтвердил тип Smart Switch.',
  SWITCH_NOT_CONFIRMED: 'Новое состояние переключателя не подтверждено.',
  ACTION_COOLDOWN: 'Повтори действие через несколько секунд.'
};
const gameError = code => gameLabels[code] || message(code);
let currentDevice;
let gameTab;
let connected = false;

async function loadTeam() {
  const result = await window.trip.game('team');
  get('team-status').textContent = !result.ok ? gameError(result.error)
    : result.result.members.length ? '' : 'Rust+ не сообщил ни об одном участнике.';
  get('team-rows').replaceChildren(...(result.result?.members || []).map(member => {
    const row = document.createElement('tr');
    for (const value of [member.name, member.isOnline ? 'Да' : 'Нет',
      member.isAlive ? 'Жив' : 'Мёртв',
      member.square || '—']) {
      row.insertCell().textContent = value;
    }
    return row;
  }));
}

async function loadChat() {
  const result = await window.trip.game('chat');
  get('chat-status').textContent = !result.ok ? gameError(result.error)
    : result.result.length ? '' : 'Командный чат пуст.';
  const list = get('chat-lines');
  list.replaceChildren(...(result.result || []).map(line => {
    const item = document.createElement('li');
    const timestamp = document.createElement('time');
    timestamp.textContent = time(line.time * 1000);
    const name = document.createElement('strong');
    name.textContent = line.name;
    item.append(timestamp, name, document.createTextNode(' ' + line.message));
    return item;
  }));
  list.scrollTop = list.scrollHeight;
}

get('load-team').addEventListener('click', loadTeam);
get('load-chat').addEventListener('click', loadChat);
get('chat-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const input = form.elements.message;
  const button = form.querySelector('button');
  if (button.disabled) return;
  button.disabled = true;
  try {
    const result = await window.trip.game('send-chat', input.value);
    if (result.ok) {
      input.value = '';
      await loadChat();
    } else get('chat-status').textContent = gameError(result.error);
  } finally {
    button.disabled = false;
  }
});

function showDevice(device) {
  currentDevice = device;
  get('device-detail').hidden = !device;
  if (!device) return;
  get('device-type').textContent = ['','Smart Switch','Smart Alarm','Storage Monitor'][device.type] + ' · ' + device.id;
  get('device-value').textContent = device.type === 3
    ? (device.hasProtection && Number.isFinite(device.protectionExpiry)
      ? 'Защита до ' + time(device.protectionExpiry * 1000) : 'Предметы, которые сообщил Rust+')
    : device.value ? 'Включено' : 'Выключено';
  get('device-items').replaceChildren(...device.items.map(item => {
    const row = document.createElement('li');
    row.textContent = `ID ${item.itemId} × ${item.quantity}${item.itemIsBlueprint ? ' · чертёж' : ''}`;
    return row;
  }));
  const toggle = get('device-switch');
  toggle.hidden = device.type !== 1;
  toggle.textContent = device.value ? 'Выключить' : 'Включить';
}

get('device-form').addEventListener('submit', async event => {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button');
  if (button.disabled) return;
  button.disabled = true;
  get('device-status').textContent = 'Запрашиваем состояние…';
  try {
    const result = await window.trip.game('device', { id: event.currentTarget.elements.id.value });
    get('device-status').textContent = result.ok ? '' : gameError(result.error);
    showDevice(result.result);
  } finally {
    button.disabled = false;
  }
});

get('device-switch').addEventListener('click', async event => {
  if (!currentDevice || event.currentTarget.disabled) return;
  const toggle = event.currentTarget;
  toggle.disabled = true;
  try {
    const result = await window.trip.game('switch', { id: currentDevice.id, value: !currentDevice.value });
    get('device-status').textContent = result.ok ? 'Новое состояние подтверждено сервером.' : gameError(result.error);
    showDevice(result.result);
  } finally {
    toggle.disabled = false;
  }
});

const canvas = get('map-canvas');
const context = canvas.getContext('2d');
const layers = ['grid', 'monuments', 'allies', 'events', 'vending'];
let map;
let mapImage;
let mapVersion = 0;
let pins = [];
let team = [];
let markers = [];
let offset = { x: 0, y: 0 };
let scale = 1;
let drag;
let refreshingMap = false;

function coordinates(point) {
  const { oceanMargin, width, height, mapSize } = map;
  return {
    x: oceanMargin + point.x * (width - 2 * oceanMargin) / mapSize,
    y: height - oceanMargin - point.y * (height - 2 * oceanMargin) / mapSize
  };
}

function draw() {
  if (!map || !mapImage) return;
  const c = context;
  c.clearRect(0, 0, canvas.width, canvas.height);
  c.save();
  c.translate(offset.x, offset.y);
  c.scale(scale, scale);
  c.drawImage(mapImage, 0, 0, map.width, map.height);
  c.restore();
  const layer = name => get('map-' + name).checked;
  const px = point => {
    const local = coordinates(point);
    return { x: local.x * scale + offset.x, y: local.y * scale + offset.y };
  };
  if (layer('grid')) {
    const subdivisions = map.gridCount;
    const corner = px({ x: 0, y: 0 });
    const opposite = px({ x: map.mapSize, y: map.mapSize });
    c.strokeStyle = '#e9e9e95c';
    for (let index = 0; index <= subdivisions; index++) {
      const p = px({ x: index * map.mapSize / subdivisions, y: index * map.mapSize / subdivisions });
      c.beginPath();
      c.moveTo(p.x, corner.y); c.lineTo(p.x, opposite.y);
      c.moveTo(corner.x, p.y); c.lineTo(opposite.x, p.y);
      c.stroke();
    }
  }
  function pin(point, label, color, radius = 4) {
    const { x, y } = px(point);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    c.fillStyle = color;
    c.beginPath(); c.arc(x, y, radius, 0, Math.PI * 2); c.fill();
    if (label) {
      c.font = '13px Segoe UI';
      c.strokeStyle = '#141418';
      c.lineWidth = 3;
      c.strokeText(label.slice(0, 52), x + 7, y - 4, 155);
      c.fillText(label.slice(0, 52), x + 7, y - 4, 155);
    }
  }
  const markerLabels = { 3: 'Магазин', 4: 'Chinook', 5: 'Cargo Ship', 6: 'Ящик', 8: 'Patrol Helicopter' };
  if (layer('monuments')) for (const item of map.monuments) pin(item, item.token, '#eee6d2', 3);
  if (layer('allies')) for (const member of team) if (member.isAlive && member.isOnline) pin(member, member.name, '#81d2b5');
  for (const marker of markers) {
    if (marker.type === 3 ? !layer('vending') : !layer('events')) continue;
    pin(marker, marker.name || markerLabels[marker.type], marker.type === 3 ? '#e6cc79' : '#ff806c');
  }
  for (const mark of pins) pin(mark, mark.name, mark.color, 5);
}

function resetMap() {
  if (!map) return;
  scale = Math.min(canvas.width / map.width, canvas.height / map.height);
  offset = { x: (canvas.width - scale * map.width) / 2, y: (canvas.height - scale * map.height) / 2 };
  draw();
}

function mousePoint(event) {
  const box = canvas.getBoundingClientRect();
  return { x: (event.clientX - box.left) * canvas.width / box.width,
    y: (event.clientY - box.top) * canvas.height / box.height };
}
canvas.addEventListener('wheel', event => {
  if (!map) return;
  event.preventDefault();
  const p = mousePoint(event);
  const minimum = Math.min(canvas.width / map.width, canvas.height / map.height) / 2;
  const next = Math.max(minimum, Math.min(minimum * 32, scale * (event.deltaY < 0 ? 1.14 : 0.875)));
  offset = { x: p.x - (p.x - offset.x) * next / scale, y: p.y - (p.y - offset.y) * next / scale };
  scale = next;
  draw();
}, { passive: false });
canvas.addEventListener('pointerdown', event => {
  if (!map) return;
  drag = { id: event.pointerId, at: mousePoint(event) };
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointermove', event => {
  if (drag?.id !== event.pointerId) return;
  const point = mousePoint(event);
  offset.x += point.x - drag.at.x;
  offset.y += point.y - drag.at.y;
  drag.at = point;
  draw();
});
canvas.addEventListener('lostpointercapture', () => { drag = undefined; });
canvas.addEventListener('dblclick', event => {
  if (!map) return;
  const p = mousePoint(event);
  const { oceanMargin, mapSize, width, height } = map;
  const form = get('pin-form');
  form.elements.x.value = Math.round(((p.x - offset.x) / scale - oceanMargin) * mapSize / (width - 2 * oceanMargin));
  form.elements.y.value = Math.round((height - oceanMargin - (p.y - offset.y) / scale) * mapSize / (height - 2 * oceanMargin));
  form.elements.name.focus();
});
for (const layer of layers) get('map-' + layer).addEventListener('change', draw);
get('map-reset').addEventListener('click', resetMap);

function renderPins() {
  get('pins').replaceChildren(...pins.map((pin, index) => {
    const item = document.createElement('li');
    item.textContent = `${pin.name} · ${pin.x}, ${pin.y}`;
    const button = document.createElement('button');
    button.textContent = 'Удалить';
    button.addEventListener('click', () => savePins(pins.filter((_, i) => i !== index)));
    item.append(button);
    return item;
  }));
  draw();
}

async function savePins(next) {
  if (!map) return false;
  const result = await window.trip['map-pins'](map.key, next);
  if (result.ok) {
    pins = result.result;
    renderPins();
  } else get('map-status').textContent = gameError(result.error);
  return result.ok;
}

get('pin-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const values = Object.fromEntries(new FormData(form));
  const pin = { ...values, x: Number(values.x), y: Number(values.y), name: values.name.trim() };
  if (pin.name && await savePins([...pins, pin])) form.elements.name.value = '';
});

async function liveMapLayers() {
  if (!map || refreshingMap || !connected) return;
  refreshingMap = true;
  const version = mapVersion;
  try {
    const [allies, events] = await Promise.all([window.trip.game('team'), window.trip.game('markers')]);
    if (version !== mapVersion) return;
    team = allies.result?.members || [];
    markers = events.result || [];
    const failures = [allies, events].filter(result => !result.ok);
    get('map-status').textContent = failures.length
      ? failures.map(result => gameError(result.error)).join(' ') : '';
    draw();
  } finally {
    refreshingMap = false;
  }
}

async function loadMap() {
  const button = get('load-map');
  if (button.disabled) return;
  button.disabled = true;
  const version = ++mapVersion;
  get('map-status').textContent = 'Загружаем карту с сервера…';
  try {
    const response = await window.trip.game('map');
    if (!response.ok) {
      get('map-status').textContent = gameError(response.error);
      get('map-controls').hidden = true;
      map = undefined;
      return;
    }
    const { image: encoded, ...metadata } = response.result;
    const image = new Image();
    image.src = 'data:image/jpeg;base64,' + encoded;
    await image.decode();
    if (version !== mapVersion) return;
    mapImage = image;
    map = metadata;
    const saved = await window.trip['map-pins'](map.key);
    pins = saved.result || [];
    team = [];
    markers = [];
    get('map-controls').hidden = false;
    get('map-status').textContent = '';
    resetMap();
    renderPins();
    await liveMapLayers();
  } catch {
    get('map-controls').hidden = true;
    get('map-status').textContent = 'Не удалось декодировать карту Rust+.';
  } finally {
    button.disabled = false;
  }
}

get('load-map').addEventListener('click', loadMap);
window.addEventListener('trip-tab', event => {
  gameTab = event.detail;
  if (gameTab === 'team') void loadTeam();
  if (gameTab === 'chat') void loadChat();
  if (gameTab === 'events') void loadEvents();
  if (gameTab === 'map') void (map ? liveMapLayers() : loadMap());
});
window.addEventListener('trip-rust-status', event => {
  const online = event.detail === 'CONNECTED';
  if (connected && !online) {
    showDevice(null);
    map = undefined;
    mapVersion++;
    get('map-controls').hidden = true;
    get('map-status').textContent = gameLabels.RUST_NOT_CONNECTED;
    get('game-clock').textContent = '—';
  }
  if (!connected && online && gameTab === 'map') void loadMap();
  connected = online;
});
async function clock() {
  if (!connected) return;
  const result = await window.trip.game('time');
  const value = result.result?.time;
  if (!Number.isFinite(value)) { get('game-clock').textContent = '—'; return; }
  const minutes = Math.floor(value * 60);
  get('game-clock').textContent = [Math.floor(minutes / 60), minutes % 60].map(part => String(part).padStart(2, '0')).join(':');
}
setInterval(() => {
  if (!connected) return;
  if (gameTab === 'map') void liveMapLayers();
  if (gameTab === 'team') void loadTeam();
  if (gameTab === 'chat') void loadChat();
  if (gameTab === 'events') void loadEvents();
  if (!gameTab || gameTab === 'overview') void clock();
}, 9000);

async function loadEvents() {
  const [response, health] = await Promise.all([window.trip.game('events'), window.trip.game('events-status')]);
  const statusLine = (label, item) => !item ? label + ': жду первый опрос'
    : label + ': ' + (item.ok ? item.count + ' объектов' : 'ошибка чтения') + ' · ' + time(item.at);
  get('events-source').textContent = [
    statusLine('Маркеры Rust+', health.result?.markers), statusLine('Команда Rust+', health.result?.team)
  ].join(' / ');
  const events = response.result || [];
  const names = {
    MARKER_APPEARED: 'Маркер появился', MARKER_DISAPPEARED: 'Маркер исчез',
    TEAM_MEMBER_OBSERVED: 'Участник появился в составе', TEAM_MEMBER_REMOVED: 'Участник исчез из состава',
    TEAM_MEMBER_ONLINE: 'Вошёл в игру', TEAM_MEMBER_OFFLINE: 'Вышел из игры',
    TEAM_MEMBER_ALIVE: 'Жив', TEAM_MEMBER_DEAD: 'Мёртв'
  };
  get('events-status').textContent = !response.ok ? gameError(response.error)
    : events.length ? '' : 'Изменений после первого наблюдения пока нет.';
  get('events-rows').replaceChildren(...events.map(event => {
    const row = document.createElement('tr');
    for (const value of [time(event.observed_at), names[event.event_type] || event.event_type,
      event.detail.name, event.source === 'TEAM' ? 'Команда Rust+' : 'Маркеры Rust+']) row.insertCell().textContent = value;
    return row;
  }));
}
get('load-events').addEventListener('click', loadEvents);
window.addEventListener('trip-tab', event => {
  if (event.detail === 'events') void loadEvents();
});

const presence = {
  ONLINE: 'Замечен онлайн', OFFLINE: 'Подтверждён офлайн', UNKNOWN: 'Нет подтверждения',
  STALE: 'Наблюдение устарело', SOURCE_UNAVAILABLE: 'Источник недоступен'
};
let tracked = [];
function renderPlayers() {
  const filter = get('player-filter').value.toLowerCase();
  get('player-rows').replaceChildren(...tracked.filter(player =>
    [player.alias, player.observed_name, player.group_name, player.steam_id]
      .some(field => field && field.toLowerCase().includes(filter))).map(player => {
    const row = document.createElement('tr');
    const name = player.alias || player.observed_name || player.steam_id;
    const rust = player.rustPresence;
    const online = rust ? (rust.status === 'ONLINE' ? 'Онлайн в Rust' : 'Офлайн в Rust') :
      (presence[player.status] || player.status) + (player.game ? ' · ' + player.game : '');
    for (const value of [name, player.group_name || '—', online, time(rust?.observedAt ?? player.observed_at)]) {
      row.insertCell().textContent = value;
    }
    const cell = row.insertCell();
    if (player.avatar) {
      const avatar = document.createElement('img');
      avatar.className = 'tracked-avatar';
      avatar.alt = '';
      avatar.src = player.avatar;
      row.cells[0].prepend(avatar);
    }
    const history = document.createElement('button');
    history.textContent = 'История';
    history.addEventListener('click', async () => {
      const [response, log] = await Promise.all([window.trip.players('observations', player.id), window.trip.players('log', player.id)]);
      const stats = log.result?.stats;
      const labels = { JOIN:'Вход', LEAVE:'Выход', KILL:'Убийство', DEATH:'Смерть', RESPAWN:'Возрождение', ACTIVITY:'Действие' };
      get('player-combat-stats').textContent = stats?.records
        ? 'По импортированным логам · Убийства: ' + stats.kills + ' · Смерти: ' + stats.deaths +
          ' · К/Д: ' + (stats.deaths ? (stats.kills / stats.deaths).toFixed(2) : 'без смертей') +
          ' · Последний вход: ' + time(stats.last_join) + ' · Последний выход: ' + time(stats.last_leave)
        : 'Для входов, выходов и К/Д импортируй журнал Rust-сервера.';
      const observations = (log.result?.teamEvents || []).map(event => ({
        ...event, server_name:'Наблюдение Rust+', player_name:event.name,
        detail: ({ TEAM_MEMBER_ONLINE:'Замечен в игре', TEAM_MEMBER_OFFLINE:'Замечен офлайн',
          TEAM_MEMBER_DEAD:'Замечена смерть', TEAM_MEMBER_ALIVE:'Замечен живым',
          TEAM_MEMBER_OBSERVED:'Замечен в команде', TEAM_MEMBER_REMOVED:'Больше не в составе' })[event.event_type]
      }));
      const timeline = [...(log.result?.events || []), ...observations].sort((a,b) => new Date(b.at)-new Date(a.at));
      get('player-combat-events').replaceChildren(...timeline.map(event => {
        const item = document.createElement('li');
        item.textContent = [time(event.at),event.server_name,labels[event.kind],event.player_name,event.weapon,event.detail].filter(Boolean).join(' · ');
        return item;
      }));
      get('player-history').hidden = false;
      get('player-history-title').textContent = name + (player.note ? ' · ' + player.note : '');
      const items = response.result || [];
      const names = [...new Set(items.map(item => item.observed_name).filter(Boolean))];
      get('player-name-history').textContent = names.length ? 'Зафиксированные ники: ' + names.join(' · ') : '';
      const list = get('player-observations');
      list.replaceChildren();
      if (!items.length) {
        list.textContent = response.ok ? 'Наблюдений пока нет.' : gameError(response.error);
      } else {
        const days = new Map();
        for (const item of items) {
          const day = new Date(item.observed_at).toLocaleDateString();
          if (!days.has(day)) days.set(day, []);
          days.get(day).push(item);
        }
        for (const [day, observations] of days) {
          const heading = document.createElement('h3');
          heading.textContent = day;
          const lines = document.createElement('ul');
          for (const item of observations) {
            const element = document.createElement('li');
            element.textContent = new Date(item.observed_at).toLocaleTimeString() + ' · ' +
              presence[item.status] + (item.game ? ' · ' + item.game : '');
            lines.append(element);
          }
          list.append(heading, lines);
        }
      }
    });
    const remove = document.createElement('button');
    remove.textContent = 'Удалить';
    remove.addEventListener('click', async () => {
      if (!confirm('Удалить трекер и его историю?')) return;
      const response = await window.trip.players('delete', player.id);
      if (response.ok) {
        get('player-history').hidden = true;
        await loadPlayers();
      } else get('players-status').textContent = gameError(response.error);
    });
    cell.append(history, remove);
    return row;
  }));
}
async function loadPlayers() {
  const [response, exits] = await Promise.all([window.trip.players('list'), window.trip.players('exits')]);
  const exitLabels = { STEAM:'Вышел из Steam', RUST_TEAM:'Офлайн в команде Rust+', SERVER_LOG:'Вышел с Rust-сервера' };
  get('player-exits-status').textContent = !exits.ok ? 'Журнал выходов недоступен.' :
    exits.result.length ? '' : 'Подтверждённых выходов пока нет.';
  get('player-exits').replaceChildren(...(exits.result || []).slice(0,25).map(event => {
    const item = document.createElement('li');
    item.textContent = time(event.at) + ' · ' + event.name + ' · ' + exitLabels[event.source];
    return item;
  }));
  tracked = response.result || [];
  get('players-status').textContent = !response.ok ? gameError(response.error)
    : tracked.length ? '' : 'Добавь SteamID64 игрока.';
  renderPlayers();
}
get('player-filter').addEventListener('input', renderPlayers);
get('load-players').addEventListener('click', loadPlayers);
get('player-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button');
  if (button.disabled) return;
  button.disabled = true;
  try {
    const response = await window.trip.players('add', Object.fromEntries(new FormData(form)));
    if (response.ok) { form.reset(); await loadPlayers(); }
    else get('players-status').textContent = gameError(response.error);
  } finally { button.disabled = false; }
});
window.addEventListener('trip-tab', event => {
  if (event.detail === 'players') void loadPlayers();
});


get('detected-devices').addEventListener('change', event => {
  const id = event.currentTarget.value;
  if (id) {
    const form = get('device-form');
    form.elements.id.value = id;
    form.requestSubmit();
  }
});




get('import-player-log').addEventListener('click', async event => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const response = await window.trip.players('import-log');
    if (response.ok && response.result) get('players-status').textContent =
      'Добавлено записей: ' + response.result.inserted + ' из ' + response.result.total + '.';
    else if (!response.ok) get('players-status').textContent = response.error === 'INVALID_PLAYER_LOG'
      ? 'Ожидается JSONL из серверного плагина Triple Arm.' : gameError(response.error);
  } finally { button.disabled = false; }
});




