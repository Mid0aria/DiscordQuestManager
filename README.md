# Quest Manager

A Vencord plugin that finds, enrolls in and completes Discord Quests, then keeps track of the rewards.

## Features

- Completes video, desktop game, stream and activity quests
- Scans for new quests in the background and enrolls automatically
- Pauses on its own while you're in voice, playing, outside set hours or not idle
- Backs off on Discord rate limits and fails quests whose progress stalls
- Stores claimed codes and orbs with copy, mark-as-used and JSON export
- Optional ExpressVPN scan for region-locked quests
- Dashboard modal, floating overlay and in-app updater

Game and stream quests need the desktop app.

## Installation

Requires a local [Vencord](https://github.com/Vendicated/Vencord) development setup.

```bash
git clone https://github.com/Mid0aria/DiscordQuestManager.git src/userplugins/QuestManager
pnpm build
```

Restart Discord and enable QuestManager. The dashboard opens from the header icon next to Inbox.

## Settings

Everything is configurable in the plugin settings or the dashboard's Settings tab.

### Queue and scanning

| Setting | Default | |
|---|---|---|
| `autoStart` | off | Start processing when Discord opens |
| `autoScanNewQuests` | on | Check for new quests in the background |
| `scanIntervalHours` | 4 | |
| `initialScanDelaySec` | 20 | Delay before the first scan |
| `autoEnrollNewQuests` | on | |
| `autoStartOnNewQuests` | on | Start the worker after a scan enrolls something |
| `enrollThrottleSec` | 3 | Gap between enrollments |
| `questSortOrder` | video first | Or activity first, expiring soonest |
| `autoRequeueFailed` | on | Retry a failed quest up to 2 times |
| `delayBetweenQuests` | 5 s | |

### Tasks

| Setting | Default | |
|---|---|---|
| `enableVideoQuests` | on | |
| `enableActivityQuests` | on | Game, stream and activity quests |
| `videoPingIntervalSec` | 10 s | Seconds between video progress pings; videos play in real time |
| `activityInterval` | 20 s | Activity heartbeat interval |
| `stallTimeoutMin` | 5 | Fail a quest with no progress for this long |
| `randomizeProgress` | on | Small jitter in timings |

### Pausing

| Setting | Default | |
|---|---|---|
| `pauseWhileInVoice` | off | |
| `pauseOnGameConflict` | on | A real game or stream is running |
| `runOnlyWhenIdle` | off | |
| `runOnlyWhenOnline` | off | Pause while invisible or offline |
| `enableScheduler` | off | Run only between `scheduleStartHour` (10) and `scheduleEndHour` (23) |

### Rewards and notifications

| Setting | Default | |
|---|---|---|
| `autoClaimRewards` | off | |
| `notifyOnNew` | on | |
| `logLevel` | completions only | Which notifications also pop up as toasts; all of them are listed in the Activity tab |
| `enableExpiryWarnings` | on | `expiryWarningHours` before expiry (24) |
| `playCompletionSound` | on | `soundTheme` and `soundVolume` |

### Interface

| Setting | Default | |
|---|---|---|
| `showOverlay` | on | `overlayStyle`, `overlayOpacity`, `overlayAutoHide` |
| `autoCheckUpdates` | on | Check for plugin updates on startup |
| `debugMode` | off | Debug tab and developer bridge |

## ExpressVPN scan

Uses the local MCP server built into the ExpressVPN desktop app.

1. In ExpressVPN, open Add-ons and turn on the MCP server.
2. Copy the URL it shows, e.g. `http://127.0.0.1:20090/mcp?token=...`.
3. In Quest Manager, turn on `enableVpnScanner` and paste the URL into `vpnMcpUrl`.
4. Pick countries with **Regions** in the dashboard header.

`vpnCooldownSec` (10), `vpnConnectTimeoutSec` (25) and `vpnDisconnectAfterScan` (on) tune the switch between regions. Only loopback MCP URLs are accepted. See the [ExpressVPN MCP guide](https://www.expressvpn.com/support/mcp-server/).

## Developer bridge

With `debugMode` on, the plugin serves a local HTTP API on `127.0.0.1:47821` (`devBridgePort`). Copy the token from Debug → Dev Bridge.

```bash
curl -H "Authorization: Bearer $TOKEN" http://127.0.0.1:47821/state
```

| Method | Path |
|---|---|
| GET | `/state`, `/quests`, `/quests/:id`, `/logs?since=<id>`, `/settings`, `/history`, `/theme?vars=<names>` |
| POST | `/actions/scan`, `/actions/run`, `/actions/pause`, `/actions/resume`, `/actions/skip`, `/actions/enroll/:id` |

Browser requests are rejected and the server stops when Debug Mode is turned off.

## Disclaimer

Automating quests or spoofing game activity may violate Discord's Terms of Service. Use at your own risk.
