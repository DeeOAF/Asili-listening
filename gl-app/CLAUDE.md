# GL App (LR27 pilot)

Offline-first PWA for Group Leaders. Source of truth: the build spec (requirement IDs FR1 to FR9, NFR1 to NFR8;
cite them in commits and tests). Defaults for TO CONFIRM items: DECISIONS.md. How to run: README.md.

## Rules that must hold
- No dependencies and no build step. ES modules served as files. `npm test` = `node --test test/*.test.js`.
- All content is fictional or placeholder. Never add real-looking farmer data, agronomy, test questions, advice or yield factors.
- Every user-visible string goes through `app.t()` with keys in both `i18n/sw.json` and `i18n/en.json` (test/i18n.test.js enforces parity and that keys used in src/ui exist). Kiswahili is the default.
- Anything TO CONFIRM is a named constant in `config/app-config.json`, a flag in `config/flags.json`, or a config file, and is listed in DECISIONS.md.
- External systems only through the section 7 interfaces (`src/services/interfaces.js`); mocks in `src/services/mocks.js`; contract tests in `test/contracts.test.js`.
- Scoping is enforced in `src/services/backend.js` (API layer), never only in the UI. Every GL op resolves the GL from the session token.
- GL actions are events in the outbox (`app.enqueue(type, payload)`), each with an idempotency key; the server dedupes by `${glId}:${key}`. Event types are handled in `Backend.processEvent`.
- Never log PINs, tokens, codes, names, phone numbers or free text: use `createLogger` (redacts by field name) and log ids only.
- Local data is AES-GCM encrypted (`SecureStore`); the device key is wrapped by the PIN. Deactivation wipes.
- Advice only from approved content with its version; no answer or low confidence means only "Send to TA". `ai_advice_enabled` stays off by default.
- Voice transcripts go into editable fields and are never auto-sent; voice must never block a task.
- Look and feel: follow the tupande-design skill (poster bands + notebook sheets, Georama + Source Sans 3, 48px targets).
- When adding a file under src/, add it to SHELL in `sw.js` (test/shell.test.js checks this).
