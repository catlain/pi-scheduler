> 📖 **[pi-atelier 实战指南](https://catlain.github.io/pi-atelier/)** — 从零教会你使用 pi-atelier 扩展生态，包含完整示例和最佳实践。

[English](README.en.md) | 程序中文文档

# pi-scheduler

[源码仓库](https://github.com/catlain/pi-scheduler) | [npm](https://www.npmjs.com/package/pi-ate-scheduler)

Timer and recurring task extension for [pi](https://github.com/earendil-works/pi-coding-agent) — scheduled messages, interval-based prompts, and task automation.

## Why You Need It

Sometimes you need your AI agent to do things on a schedule — remind you to commit every 30 minutes, check build status periodically, or send a notification at a specific time. Without pi-scheduler, you'd have to manually trigger these actions yourself.

pi-scheduler adds **time-based automation** to pi:

- **One-time reminders** — "Remind me in 10 minutes to check the tests"
- **Recurring tasks** — "Every 5 minutes, check if the server is responding"
- **Timed prompts** — Inject messages into the agent's context at scheduled times
- **Task management** — List, cancel, and monitor active timers

## How It Works

```
User/Agent: "Remind me in 10 min to check tests"
        │
        ▼
schedule(action: "create", interval: "10m", prompt: "Check tests")
        │
        ▼
TimerEngine registers timer
        │
        ├── one-shot (recurring=false): fires once after interval
        └── loop (recurring=true): fires every interval
        │
        ▼ when timer fires
Prompt injected into agent context
        │
        ▼
Agent processes the prompt like a user message
```

## Installation

```bash
pi install git:github.com/catlain/pi-scheduler
```

## Commands

| Command | Description |
|---------|-------------|
| `/loop` | Create a recurring task (e.g. `/loop 5m <prompt>`) |
| `/remind` | Create a one-time reminder (e.g. `/remind 45m <message>`) |
| `/tasks` | Manage tasks: open interactive panel, or `/tasks cancel <id>` to cancel |

## Tool: `schedule`

Create, list, and cancel scheduled tasks:

| Action | Description |
|--------|-------------|
| `create` | Create a new scheduled task (one-time or recurring) |
| `list` | List all active tasks |
| `cancel` | Cancel a task by ID |

### Parameters

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `action` | string | ✅ | `create`, `list`, or `cancel` |
| `id` | string | for cancel | Task ID to cancel |
| `prompt` | string | for create | Message to inject when timer fires |
| `interval_ms` | number | for create | Interval in milliseconds (legacy, e.g. `60000` = 1 minute). Exactly one of `interval_ms` / `interval` / `at` must be given |
| `interval` | string | for create | Relative duration: positive integer + unit `s\|m\|h\|d` (e.g. `30s`, `10m`, `2h`, `1d`) |
| `at` | string | for create | Specific time in local machine time: `HH:MM` or `YYYY-MM-DD HH:MM`; one-shot only (mutually exclusive with `recurring: true`); a past time errors out (no auto-roll to next day) |
| `recurring` | boolean | for create | `true` = repeating, `false` = one-shot (default) |

## Examples

### One-time reminder
```
schedule(action: "create", prompt: "Check if tests pass", at: "14:30")
// Fires once at 14:30 local time (errors if that time has already passed)
```

### Recurring task
```
schedule(action: "create", prompt: "Commit current changes", interval: "30m", recurring: true)
// Fires every 30 minutes
```

### List active tasks
```
schedule(action: "list")
```

### Cancel a task
```
schedule(action: "cancel", id: "task-abc123")
```

## Use Cases

| Scenario | Config |
|----------|--------|
| **Commit discipline** | Recurring every 30 min: "Commit current changes" |
| **Monitoring** | Recurring every 5 min: "Check server status" |
| **Time-boxing** | One-shot after 60 min: "You've spent over an hour on this task" |
| **Build check** | One-shot after 2 min: "Check if CI build passed" |
| **Periodic review** | Recurring every 20 min: "Review what you've done so far" |

## Best Practices

### ✅ Recommended
- Use human-readable prompts — they're injected directly into the agent's context
- Set reasonable intervals (≥ 1 minute) — too frequent will flood the context
- Use `/tasks` to review active tasks before creating new ones
- Cancel tasks you no longer need to free up context

### ❌ Not Recommended
- Don't set intervals < 30 seconds — the agent can't respond that fast
- Don't create many recurring tasks simultaneously — context pollution
- Don't use for critical scheduling — timers survive restarts only when the session is resumed

## Limitations

| Limitation | Detail |
|------------|--------|
| Persistence | In-memory at runtime; restored on session start from session-log snapshots (custom entries, type scheduler) — the only persistence channel; no cross-session file storage |
| No cron syntax | Time via `interval` / `at` / `interval_ms` only, no cron expressions |
| Context injection | Prompt occupies context space when it fires |
| No deduplication | Creating identical tasks results in duplicates |

## Architecture

```
pi-scheduler/
├── index.ts          # Entry: register schedule tool + slash commands
├── timer-engine.ts   # Timer engine: create/cancel/fire/restore
├── timer-tools.ts    # schedule tool shell: desc + schema + execute dispatch / list (active) / cancel
├── timer-create.ts   # schedule create action: time-param validation chain + engine creation (extracted from timer-tools.ts)
├── parser.ts         # Interval-token regex parsing for /loop & /remind ("5m" → ms)
├── duration.ts       # Duration / time parsing & formatting (single source)
├── types.ts          # Timer type definitions
├── tasks-panel.ts    # /tasks interactive panel
├── ui-helpers.ts     # UI updates and loop.md loading
├── tests/            # Unit tests
└── package.json
```

**Dependencies**:
- `@earendil-works/pi-coding-agent` — ExtensionAPI (peer)

## License

MIT
