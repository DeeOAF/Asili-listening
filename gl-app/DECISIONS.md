# GL App: decisions and defaults

Every **TO CONFIRM** item from the build spec, what was built as the default, and where it lives.
Change a default by editing the named constant or file. Nothing here is final until the owner signs it off.

This file sits in `gl-app/` rather than at the repo root: this repo holds other prototypes as well
(Farm Planner, Work Planning).

## 1. Platform and tech stack (Needs owner decision)

The owner asked for "a mobile responsive (tablet and smartphone) application". Two options were weighed:

| | A. Offline-first PWA, no framework (built) | B. Native Android (Kotlin or React Native/Expo) |
|---|---|---|
| Install | Open a link, "Add to home screen". No Play Store, no MDM needed | Play Store or sideloaded APK; needs device management for updates |
| Runs on | Any Android phone or tablet with Chrome; iPad/iPhone too | Android only (RN could add iOS) |
| Offline | Service worker shell + IndexedDB + own sync queue (all built) | SQLite + WorkManager background sync: stronger in the background |
| Background sync | Only while the app is open (or Chrome's Background Sync where available) | True background sync while closed |
| Voice | Web Speech API: works in Chrome on Android, needs network, Kiswahili quality varies | Same cloud engines, or an on-device model, through the same `SpeechService` interface |
| Data use | App files about 250 KB, cached once | APK 5 to 20 MB per install and update |
| Build and change | No build step, no dependencies, same stack as the Farm Planner and Work Planning prototypes | Build toolchain, signing, store review |
| Encrypted storage | WebCrypto AES-GCM, key wrapped by the PIN (built) | Android Keystore: stronger, hardware-backed |

**Built: option A.** It meets the request for phones and tablets, works on a low-end Android profile, and
keeps everything in plain files that can be read and changed. All logic sits behind the section 7
interfaces and in `src/core/`, so moving to option B later means rewriting the screens, not the logic.
**Revisit** if the device survey (due 31 December) shows phones without a current Chrome, or if
background sync while the app is closed turns out to matter.

## 2. Target device
Default: Android smartphone, low-end profile (360 × 760 viewport tested), plus tablets (820 × 1180 tested;
side rail from 1024 px). Touch targets at least 48 px. No feature needs high-end hardware.
Survey results due 31 December. Basic-phone (USSD/SMS) fallback is **not built**.

## 3. PIN, lockout, session, activation (AC1.3, AC1.5, AC1.8)
| Constant (`config/app-config.json`) | Default | Notes |
|---|---|---|
| `MAX_PIN_ATTEMPTS` | 5 | Server counts per phone number, for registered and unregistered numbers alike, so locking does not reveal who is registered. The offline PIN prompt also locks after 5 and then wipes local data and requires an online login |
| `SESSION_TIMEOUT_MINUTES` | 15 | App-level inactivity timeout, then PIN prompt. Chosen over relying on the device lock |
| `SERVER_TOKEN_TTL_HOURS` | 168 | Token refreshed silently whenever the GL unlocks while online |
| `ACTIVATION_MECHANISM` | `one_time_code` | 6-digit code issued by admin (CLI `issue-code`, or demo controls). Activation needs phone + PIN + code |
| `PIN_HASH_ITERATIONS` | 100000 | PBKDF2-SHA256, salted |
| `LOCAL_KEY_ITERATIONS` | 60000 | PIN-derived key that wraps the device data key (lower for low-end phones) |
Reset owner: admin resets PINs and unlocks. **To confirm**: whether TAs may also reset.

## 4. AI recommendation options (FR7)
Default: both **Send to TA for review** and **Proceed and share with the farmer** are offered when there is an
approved answer; every case is stored and visible to the TA either way. With no approved answer or confidence
below `ADVICE_MIN_CONFIDENCE` (0.75, placeholder), only "Send to TA" is offered, and the server refuses
"share" for such a case. Flag `ai_advice_enabled` is **off**. The accuracy gate is operational, not code.
"Share with the farmer" opens an SMS draft to the farmer if one was chosen; it never sends by itself.

## 5. Evidence to mark a task done (AC8.4)
`config/task-types.json`, per task type: `none | photo | note | photo_or_note`. Default `none`. The fixture
sets `demo_plot_photo: photo` and `training_session: photo_or_note` to show the rule working.
Evidence only gates `done`; `partly_done` and `not_done` never need it. Checked on the phone and the server.

## 6. Priorities shown per week (AC2.5)
`PRIORITIES_PER_WEEK: null` shows all returned.

## 7. Logging calls and SMS (AC4.4)
Flag `log_contact_attempts: true`. Logs member, kind (`call`/`sms`) and time only. No content, no recording,
no call duration (the app cannot see whether the call connected).

## 8. Yield estimate (AC-Y1..Y7)
- Factors: `config/yield-factors.json`, **fictional**, labelled in the file and on screen. Lookup order:
  region + variety, region default, variety, crop default. Range width `rangePct` per crop.
- Units per crop in the same file (`bag_90kg`, `kg`, `kg_dried`).
- Chilli: `harvests: 3`, `harvestShares: [0.4, 0.35, 0.25]` (fictional split).
- Who records actuals: `YIELD_ACTUALS_RECORDED_BY: gl`; the TA can correct (`ta.correctYield`); both kept.
- Estimates are stored as snapshots when the GL saves inputs, for later accuracy analysis.
- Indicators due 18 December. AC-Y7 (practice effects) not built, as specified.

## 9. Tests and unlocks (AC9.3, AC9.4)
`TEST_PASS_MARK: 0.7`, `TEST_MAX_ATTEMPTS: null` (unlimited), every attempt recorded.
`unlock_rules: {}` means no gating. Example to gate Msaidizi: `{"msaidizi": {"requiresPassed": ["maize"]}}`.

## 10. Photo approval (AC9.6)
Stored and visible to the TA with status `submitted`. No approval workflow. Not counted as verified activity
until confirmed.

## 11. Hosting, data feeds, support
Mock only. `server.js` is a local mock (no TLS). The static build can be served by Vercel at `/gl-app/` and then
runs the mock backend inside the browser. **No production deploy until written Technology sign-off.**

## Other defaults introduced while building

| Item | Default | Where |
|---|---|---|
| Partly-done credit in the completion measure | 0.5 | `PARTLY_DONE_CREDIT` |
| Completion target shown to MEL | 70% | `COMPLETION_TARGET` |
| Photo compression | 1600 px long edge, JPEG 0.7 | `PHOTO_MAX_EDGE_PX`, `PHOTO_JPEG_QUALITY` |
| Kept voice audio (AC5.4) | kept, Opus at 16 kbps, max 60 s and 600 KB | `keep_voice_audio`, `AUDIO_MAX_SECONDS`, `AUDIO_MAX_BYTES` |
| Read Msaidizi replies aloud (AC5.6) | off | flag `msaidizi_read_aloud` |
| Visits per season | 3 | `VISITS_PER_SEASON` |
| Season progress used by status rules | 0.67 (fixed placeholder) | `seasonProgress()` in `src/app.js`; needs the season calendar |
| Member status rules (AC4.5) | placeholder: needs a visit if no visit in 30 days or repaid < 30%; watch if behind on visits or repaid < 60% | `config/status-rules.json` |
| Sync retry | 2 s base, doubling, max 5 min, with jitter; periodic sync every 2 min while open | `SYNC_RETRY_*`, `SYNC_INTERVAL_MS` |
| Delta sync | each section is sent only if changed since the last pull (same-millisecond changes are resent rather than missed) | `sync.pull` in `src/services/backend.js` |
| Consent | required before any farmer data is stored; photos on by default, location off by default; can be changed in Settings | consent screen |
| Report photos | up to 3 per report | `reports.js` |
| Kiswahili copy | written for this build; **needs review by a native speaker** before GLs see it | `i18n/sw.json` |
| Prototype layout | `docs/prototype/` was not provided, so screens follow section 5 of the spec and the Tupande brand skill. **Please share the November prototype** so the layout can be matched | |
| Admin interface | CLI (`admin.js`) against `server.js`, plus a demo-controls page that also stands in for the TA side | `admin.js`, `#/demo` |
| Demo controls | on (`demo_controls: true`); turn off before any GL uses the app | `config/flags.json` |
