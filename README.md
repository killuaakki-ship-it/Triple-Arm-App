# Triple Arm — Rust+ desktop companion

Open-source Windows companion for Rust+ written in TypeScript and Electron. Triple Arm connects to your Rust server through the official Facepunch Rust+ sign-in and puts the server overview, live map, team, smart devices, raid alarms and Telegram alerts in one desktop interface with a crimson-neon theme.

Triple Arm does not inject code into the game or read other applications' files. It only uses data that Rust+ already shares with your Steam account.

![Server overview](docs/screenshots/overview.png)

| Raid protection | Windows settings |
| --- | --- |
| ![Raid protection](docs/screenshots/raid-protection.png) | ![Windows settings](docs/screenshots/windows-settings.png) |

![Raid alert window](docs/screenshots/raid-alert.png)

*Screenshots use sample server data.*

## Features

- Server overview: name, population, in-game time, queue, raid protection and Telegram status.
- Live Rust+ map with grid, monuments, team, events, vending machines and custom pins.
- Team list, team chat and server event log.
- Smart Devices: switches, alarms and storage monitors synced from Rust+.
- Raid protection: Smart Alarm monitoring, a full-screen RAID ALERT window, Windows notifications, custom sound and quiet hours.
- Telegram bot alerts and commands for a linked chat.
- Steam player tracker with name history and observations.
- Timers, alarm history and diagnostics export.
- Runs in the system tray; optional autostart with Windows.
- Optional always-on server mode (Docker / VPS) for alerts while your PC is off.

## Requirements

- Windows 10 or Windows 11, x64.
- Node.js 22+ and npm.
- Docker (optional, for the server / VPS mode).

## Build

```powershell
npm ci
npm run lint
npm test
npm run installer
```

The installer is created at `release/Triple Arm Setup <version>.exe`. `npm run portable` produces an unpacked build in `release/win-unpacked`. Run the desktop app from source with `npm run desktop`.

## Server mode

Copy `.env.example` to `.env` (or `.env.offline.example` for the offline worker), fill every empty value with your own generated secrets and start it:

```powershell
docker compose up -d
```

Keep `TRIP_VAULT_KEY` outside `.env`. See `docs/` for the architecture and the offline worker guide.

## Security

- Local secrets are stored with Electron `safeStorage`; server-side secrets are sealed with AES-GCM using a key kept outside the database.
- Logs contain error codes and identifiers, never tokens or raw network packets.
- Never commit populated `.env` files, databases, Rust+ tokens or Telegram bot tokens.

## License

[MIT](LICENSE)
