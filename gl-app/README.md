# GL App (LR27 pilot)

An offline-first mobile web app (PWA) for Group Leaders, for smartphones and tablets. Built from
*GL App: Build Specification v0.1* (9 December 2026). Kiswahili by default, English on one tap.
Every external system runs on **mock adapters** with **fictional fixtures**: nothing here is real
farmer data, real agronomy or real yield factors.

Defaults for every TO CONFIRM item are in [`DECISIONS.md`](DECISIONS.md).

## Run it

Needs Node 20 or later. No `npm install`: there are no dependencies.

**With the mock server** (API over HTTP, health endpoint, state kept in `data/state.json`):

```bash
cd gl-app
```

```bash
ADMIN_KEY=choose-a-local-key node server.js
```

Open http://localhost:8080. On a phone on the same Wi-Fi, open `http://<your-computer-ip>:8080`.
Note: voice input, the camera, GPS and the service worker need HTTPS or `localhost`; on a phone over plain
HTTP the app still works but falls back to typing.

**Static, no server** (the mock backend runs inside the browser, saved in localStorage): serve the folder
with any static server, for example `python3 -m http.server 8080`, or deploy the repo to Vercel, which serves
it at `/gl-app/`. The app detects that there is no `/api` and switches to in-browser mocks.

### Try it (fictional accounts)

| GL | Phone | PIN | Activation code (first login on a device) |
|---|---|---|---|
| Neema Mfano (Region North, TA 1) | 0700000001 | 1234 | 111111 |
| Baraka Mfano (Region North, TA 1) | 0700000002 | 2345 | 222222 |
| Zawadi Mfano (Region South, TA 2) | 0700000003 | 3456 | 333333 |

Codes are one-time. Issue a new one with `node admin.js issue-code gl-001` or on the demo controls page.

**Demo controls** (link under the login form, or `#/demo`) stand in for the admin tool and the TA side:
simulate no network, unlock or reset PINs, deactivate a GL (their phone wipes on its next sync), switch
feature flags (turn on `ai_advice_enabled` to see Msaidizi), reply to reports as the TA, add a priority, read
the MEL completion measure and download the MEL export. With `server.js` it asks for the `ADMIN_KEY`.

## Admin CLI

```bash
ADMIN_KEY=choose-a-local-key node admin.js list
```

Commands: `list`, `register`, `deactivate`, `reactivate`, `unlock`, `reset-pin`, `issue-code`, `flag`,
`flags`, `audit`, `mel`, `export`. Run `node admin.js` for help.

## Tests

```bash
npm test
```

Runs the acceptance tests with Node's built-in runner (`test/*.test.js`): auth and lockout, API-layer
scoping, sync and idempotency, priorities and completions, reports and replies, the advice flag and the
"no approved answer" path, yield, training, i18n parity, log redaction, and contract tests for every
section 7 interface. CI runs them on every push (`.github/workflows/gl-app.yml`).

Browser smoke test on a phone and a tablet viewport (needs Playwright, not a dependency of this project):

```bash
node e2e/smoke.mjs http://localhost:8080/
```

## What is where

| Path | What |
|---|---|
| `index.html`, `styles.css`, `sw.js`, `manifest.webmanifest` | App shell, Tupande styling, offline cache, install |
| `src/app.js` | Boot, mode detection, router, sync wiring, inactivity lock |
| `src/ui/screens/` | Login, lock, consent, Welcome and priorities, Group members, Yield, Ask Msaidizi, Trainings, Reports, Settings, Demo controls |
| `src/core/` | Pure logic shared by browser and tests: crypto, session, encrypted store, sync queue, rules, measure, yield, training, i18n, logging |
| `src/services/interfaces.js` | The section 7 interfaces (contracts) |
| `src/services/mocks.js` | Mock adapters for WorkplanService, GroupDataService, TaQueueService, LearningService, AdviceService, GlRegistry |
| `src/services/speech.js` | SpeechService (browser and mock) and the optional audio keeper |
| `src/services/backend.js` | The app's backend on mocks: auth, scoping, event intake, audit, MEL |
| `config/` | Every tunable default and rule (flags, status rules, evidence per task type, yield factors) |
| `fixtures/` | Fictional register, members, weekly plans, placeholder content and advice |
| `i18n/` | `sw.json` and `en.json` |

## Replacing a mock with a real system

Write an adapter with the same methods as the mock (see `src/services/interfaces.js`), add it to
`ADAPTERS` in `test/contracts.test.js` so it runs the same contract tests, and pass it to `Backend` through
`opts.adapters`. Keep `WorkplanService` thin: the workplanning engine owner and API are not confirmed.

## Recovery steps (NFR8)

- **GL forgot PIN or is locked out:** `node admin.js unlock <glId>` or `reset-pin <glId> <newPin>`.
- **New or replaced phone:** `node admin.js issue-code <glId>`; the GL signs in with phone, PIN and code.
- **Lost or stolen phone:** `node admin.js deactivate <glId>`. The phone loses access and wipes local data at its
  next sync. Then `reactivate` to issue a code for the new phone. Unsent items on the lost phone are lost.
- **Items stuck as rejected:** Settings shows them with the reason; they can be cleared there.
- **Server state:** `data/state.json` is written atomically. Stop the server and delete it to start from fixtures.
- **Health:** `GET /api/health` returns `{"ok":true,"data":{"status":"ok"}}`. Logs are JSON lines on stdout with
  PINs, tokens, codes, names, phone numbers and free text redacted.

## Not built (by scope or because it is undecided)

Repayment and enrolment modules, the TA workplanning tool, procurement, incentives, basic-phone fallback,
practice effects on yield (AC-Y7), TLS and production hosting, real speech-to-text provider evaluation.
