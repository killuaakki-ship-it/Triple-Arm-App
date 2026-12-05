# Матрица функций

Аудит опирается на TripUtility 3.3.0 из локального снимка 13 ноября, RustClanBot 6ab888f, открытый upstream rustplusplus, схему rustplus.js, страницу функций RustCopilot и документацию Facepunch и Telegram. Страница подписки RustCopilot недоступна при проверке. RustClanBot является форком rustplusplus. Дополнительный репозиторий из ТЗ пока отсутствует.

| Функция | Источник и API | Интерфейс / сервис | Доступ и ограничения | Приёмочный тест | Статус |
|---|---|---|---|---|---|
| Dashboard, Diagnostics | Rust+ GetInfo/GetTime, состояние сервиса | Dashboard / Rust+ worker и API | Успешное сопряжение, доступный порт | Сверить игроков с игрой | Реализовано частично, GetInfo |
| Steam и pairing | Steam OpenID, Rust+ Companion | Account, Server Management / auth, vault | SteamID из OpenID не выдаёт playerToken, отдельный подтверждённый pairing | Привязать собственный сервер и отклонить истёкший токен | Частично. Steam OpenID и ручной ввод, автоматический pairing отсутствует |
| Live Map, Team | Rust+ GetMap/GetMapMarkers/GetTeamInfo | Карта, слои, команда / Rust+ worker | Только выданные сервером данные, тепловому слою нужен отдельный источник | Сверить координаты и доступность слоёв | Частично. Карта, несколько слоёв, метки и команда, без heatmap и всех расширенных слоёв |
| Player Tracker | BattleMetrics и доступные публичные данные Steam | Наблюдения и группы / tracker | Лимиты и приватность, неизвестный статус сохраняется | Отключить источник и проверить STALE | Частично. BattleMetrics ID, группы, заметки, история наблюдений. Источник вернул 403 при проверке |
| Smart Switch, группы, Storage Monitor | Rust+ GetEntityInfo/SetEntityValue, entityChanged | Smart Devices / Rust+ worker | Привязка устройств и право управления | Подтвердить фактическое переключение, получить upkeep | Частично. Чтение и подтверждение ручного переключения, без групп и расписаний |
| Smart Alarm, Raid Alarm | Rust+ entityChanged и GetEntityInfo | Raid Alarm / worker, event processor | Парный Alarm, события могут пропускаться в разрыве связи | Сработать реальным датчиком, проверить повтор | Один датчик на активный сервер, broadcast плюс опрос. Сквозной тест с тестовым сервером |
| Notification History, desktop alert | PostgreSQL, Electron notification и BrowserWindow | History, overlay / notification service | Windows-клиент нужен для местного звука и окна | Сверить запись, показ и подтверждение | История, подтверждение, системный toast, окно, WAV, громкость, тихие часы и ручной тест |
| Telegram | Bot API sendMessage/getUpdates или webhook | Telegram / delivery worker, account linking | Согласие получателя, чат бота и серверный токен | Привязка и сообщение при закрытом ПК | Частично. Код /start, ручной ID, команды чтения и отправка, интеграционный тест с имитацией |
| Voice, Call Chain | MTProto phone.requestCall и отдельная пользовательская сессия | Telegram / call service | Telegram Bot API не поддерживает личный звонок, нужна подтверждённая реализация протокола и согласие | Проверить звонок, отказ, эскалацию и fallback | Не поддерживается текущим приложением |
| Server Events | Rust+ markers/team/vending, опрос | Events / нормализатор | Исчезновение маркера само по себе не доказывает причину | Сверить события, проверить отсутствие ложной классификации | Частично. Изменения наблюдаемых маркеров и участников команды сохраняются; причину исчезновения маркера не определяем |
| Team Chat | Rust+ GetTeamChat/SendTeamMessage, Telegram Bot API | Chat / bridge | Доступ к командному чату и настройки маршрутизации | Передать сообщения в обе стороны без цикла | Частично. Чат Rust+ ↔ Windows, мост Telegram отсутствует |
| Timers, Automation | Системное время, данные Rust+ | Timers, редактор правил / durable jobs | Расписания и защита от циклов | Перезапустить worker и проверить таймер | Таймеры реализованы. Редактор автоматизаций отсутствует |
| CCTV | Rust+ camera subscribe, серверные права | CCTV / media adapter | Поддержка сервера и доступ к камере | Подписаться на свою камеру и отписаться | План |
| Genetics | Версионированные правила игры, ручной ввод | Genetics / расчёт | Требуется проверенный источник формул | Сравнить с известными комбинациями | План |
| Decay, Recycler, Items, Crafting, Research, Upkeep | Версионированные справочные данные игры | Справочник и калькуляторы / datasets | Лицензия датасета и соответствие версии игры | Сверить результаты с текущей игрой | План |
| Settings, License, Admin | PostgreSQL, отдельный контур продукта | Settings, Account, Admin / identity и RBAC | Проверка владельца и аудит администратора | Cross-tenant access и активация | Локальные настройки реализованы; лицензирование и панель администратора отсутствуют |
| Windows installer, tray, updates | Electron и Windows | Установщик / build pipeline | Подпись и проверка Windows 10/11 | Чистая установка, перезапуск и удаление | NSIS x64 без подписи, автозапуск и tray. Автообновление отсутствует |
| VPS | Rust+ worker, PostgreSQL, Telegram | Diagnostics / независимое серверное развёртывание | Хост работает постоянно, Rust+ порт доступен с VPS | Реальный Alarm при выключенном ПК | Compose для запуска с PostgreSQL. Проверка на живом VPS не выполнена |

## Источники

- [RustCopilot](https://rustcopilot.app/)
- [RustClanBot](https://github.com/LucasMoreschi/RustClanBot/tree/6ab888f677782807a089394fb2cf997529a90b35)
- [rustplusplus](https://github.com/alexemanuelol/rustplusplus)
- [rustplus.js и схема протокола](https://github.com/liamcottle/rustplus.js)
- [Facepunch Rust+](https://rust.facepunch.com/companion)
- [Telegram Bot API](https://core.telegram.org/bots/api)
- [Telegram MTProto Calls](https://core.telegram.org/api/calls)
- [phone.requestCall](https://core.telegram.org/method/phone.requestCall)


## Обновление 0.2.0

В таблице выше сохранён исходный аудит с планом проверок. Актуальные статусы по этапам приведены в IMPLEMENTATION_STATUS.md. Текущие экранные разделы: обзор, Rust+, карта, трекер игроков, команда, Smart Devices, события, чат, сигнализация, таймеры, журнал, Telegram, уведомления Windows, подключение, аккаунт Steam и диагностика. Встроенный API запускается без Rust+ credentials. Подтверждённый SteamID не заменяет сопряжение Rust+.



## Triple Arm 0.3.0

Активный трекер использует SteamID64 и публичный профиль Steam. История BattleMetrics не используется. Основная настройка Rust+ импортирует список серверов и устройств из синхронизации аккаунта Facepunch и применяет актуальный шлюз. Ключи в локальном режиме вводить не требуется. Живой вход и список конкретного аккаунта пока не проверены.
