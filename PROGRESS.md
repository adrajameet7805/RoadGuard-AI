# RoadGuard AI — Phase 10+ Progress Tracker

## Rules
- **Additive only:** Do not break or rewrite working Phases 1–9 features; keep existing behaviour unchanged when new flags are OFF.
- **Flags OFF by default:** Every new Phase 10+ capability starts disabled by default and is gated behind explicit feature flags.
- **Additive migrations with up/down:** Database changes are versioned additive SQL migrations with explicit `up` and `down` paths (never dropping/deleting user rows in `up`, and keeping `down` separate from `app/db/migrate.py`'s forward `*.sql` discovery).
- **Free & open-source:** Zero paid APIs, zero proprietary SDKs, zero cloud billing.
- **CPU-only runtime:** Everything must run on a standard laptop CPU with no GPU requirement.
- **Honest labels & fallbacks:** Any uncalibrated, disabled, or unmeasurable metric returns `null` in the API and `"Not available"` (+ reason) in the UI; demo/simulated outputs stay visibly labelled.
- **Secrets in env vars only:** New secrets (Discord webhooks/tokens, Telegram tokens, etc.) are read from environment variables only and never returned to the browser or committed to git.
- **Stop and ask on any conflict:** Before coding any part, inspect hook points (Step 0), surface ambiguities/conflicts, and wait for `"go"`.

## 9-Part Roadmap

| Part | Phase | Scope | Dependencies | Status | Git Tag | Date |
|---|---|---|---|---|---|---|
| P1 | Ph10 | Inspect + feature flags | — | DONE | `p1-baseline-bench` | 2026-12-22 |
| P2 | Ph12 | Probable cause + near-miss | — | DONE | `p2-cause-near-miss` | 2026-12-22 |
| P3 | Ph14 | DBSCAN clustering | — | DONE | `p3-dbscan-hotspots` | 2026-12-22 |
| P4 | Ph15 | Discord + Telegram alerts | — | DONE | `p4-discord-alerts` | 2026-12-22 |
| P5 | Ph11 | Dual-detector | — | DONE | `p5-dual-detector` | 2026-12-22 |
| P6 | Ph13 | Speed calibration | — | DONE | `p6-speed-calibration` | 2026-12-22 |
| P7 | Ph11b | Training pipeline | P5 | DONE | `p7-training-pipeline` | 2026-12-22 |
| P8 | Ph16 | ANPR + privacy | P2 | DONE | `p8-anpr-privacy` | 2026-12-22 |
| P9 | Ph17+18 | Docs, `evaluate.py`, Vercel deploy | All (P1–P8) | DONE | `p9-docs-eval-deploy` | 2026-12-22 |
| P10 | Authentication | Login, Argon2id/JWT auth, RBAC, `/login` & `/users` UI | All (P1–P9) | DONE | `p10-auth-login` | 2026-12-23 |
| P11 | Two-way bot | Isolated two-way Telegram bot (`getUpdates`, watcher, reports, `/telegram-bot` UI) | — | DONE | `p11-telegram-bot` | 2026-12-27 |
| P12 | Sidebar & pages | Grouped sidebar, Ctrl+K auth fix, `ops_api`, Review Queue, Near-Misses, Hotspots, Cameras, Alerts Center, System Health, Audit Log, Evaluation, Privacy, 404 | — | DONE | `p12-sidebar-pages` | 2026-12-27 |
| P13 | Tier 2 UX polish | Design tokens, Tier 1 UI primitives, Overview / Incidents & Detail / Settings / Live Monitoring polish | P12 | DONE | `p13-ux-polish` | 2026-12-27 |

## Sidebar, Pages & Tier 2 UX Polish verification (2026-12-27)
- Frontend: `npm run typecheck` (`0` errors), `npm test -- --run` (`36` files, `427` tests passed), `npm run build` (client + SSR prerender `15,258` chars), `dist/` secret scan clean.
- Backend: `pytest tests/test_ops_api.py tests/test_auth.py -q` (`10 passed`); full `pytest -q` with flags OFF (`189 passed, 1 failed` on pre-existing `tests/test_api_phase2.py::test_webcam_stream_detects_a_crash_and_requires_a_location` where `clip_url` stayed `None` — `ws_jobs.py`/`evidence.py` were untouched since `pre-sidebar`); `scripts/benchmark.py` (`85.48 ms` flags OFF / `102.66 ms` inspect ON).
- Live Chromium visual render & automated `axe-core` / Lighthouse audit: `NOT VERIFIED` (no headless Chrome DevTools / `axe-core` dependency installed); WCAG AA contrast >= 4.5:1 verified programmatically across both themes via `tokens.test.ts` + `primitives.test.tsx`.

## Telegram verification (2026-12-22)
- Secret scan: repo & full `git log --all -p` clean (token present only in gitignored `backend/.env`).
- Added helper scripts `scripts/telegram_find_chat_id.py` and `scripts/send_telegram_test.py` and updated `.env.example` placeholders.
- Operator action required: `/revoke` exposed token in `@BotFather` for `@roadguard_aalerts_bot`, paste new token into `backend/.env`, message the bot, run `telegram_find_chat_id.py`, then `send_telegram_test.py`.
