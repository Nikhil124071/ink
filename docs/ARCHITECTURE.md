# Architecture

```
Browser (React, V2 design)                Vercel (server)                         Data
──────────────────────────                ───────────────                         ────
screens ── /api/* (Bearer Google token) ─▶ server/router.ts ─ endpoint():         PostgreSQL (Supabase)
                                            · verify token was issued to this app   31+ tables, RLS studio isolation
                                            · users table → role, studios           migrations in db/migrations
                                            · rate limit, audit_log
                                            · permissions (src/core/permissions)
screens ── Google Chat / Calendar ───────▶  (direct, with the person's own token)   Google Chat, Calendar, People
LiveChat ── /api/assist ────────────────▶  server/ai/gateway.ts ── Gemini │ Anthropic │ rules
scheduler ─ /api/jobs/chat-sync ────────▶  server/chat/sync.ts ── service account acting as the monitor account
```

## Principles

- **Rules decide, AI advises.** Deadlines, SLA, permissions, capacity and allocation are deterministic code in `src/core/` (unit-tested). AI only interprets chats and drafts text.
- **The server enforces permissions.** Every endpoint calls the matrix in `src/core/permissions.ts`; the database adds row-level security as a second wall. Screens only hide what a role cannot use.
- **Simulated never looks live.** Every operational row has `data_source` (`live` / `simulated` / `test`); screens show a "Sample / Simulated" label wherever such data appears.
- **Sources of truth.** Zoho CRM: money and bookings (not connected yet). Google Chat: message text (never copied into our database). Aliens Intelligence database: designs, stages, assignments, SLA, escalations, audit.

## Environments

| | Development | Preview | Production |
| --- | --- | --- | --- |
| Where | `npm run dev` on a laptop | Vercel preview per branch | Vercel production (`main`) |
| Database | in-memory PGlite, seeded with simulated data | separate Supabase project (or branch) | production Supabase project |
| Sign-in | test personas or Google | Google (personas only if `VITE_ALLOW_DEV_USERS`) | Google only; persona header ignored |
| AI | rules unless keys set | test keys, `AI_REAL_DATA_APPROVED=false` | per owner approval |

## Design registry API

| Method & path | Who | What |
| --- | --- | --- |
| `GET /api/me` | any registered user | role, studios, allowed actions |
| `GET /api/designs?mine&unassigned&stage&studio` | view | list within the caller's scope; money fields only with `view_financials` |
| `POST /api/designs` | create (CES, SM, ...) | new request; `requestKey` makes retries safe |
| `GET /api/designs/:id` | view | record + stage and assignment history |
| `PATCH /api/designs/:id` `{stage, reason}` | edit (artist: own only) | allowed transitions only |
| `DELETE /api/designs/:id` `{reason}` | assign | archive (never hard delete) |
| `GET /api/designs/:id/recommendations` | assign | ranked artists with reasons |
| `POST /api/designs/:id/assign` `{artistId, reason?}` | assign | reason required when not the top pick |
| `PUT /api/designs/:id/chat` `{space}` | assign | link the Google Chat space |
| `GET /api/summary` | view | dashboard counts within scope |
| `GET /api/jobs/chat-sync` | scheduler (`CRON_SECRET`) | monitor registered spaces |

Another studio's records answer **404**, not 403, so IDs cannot be probed.

## Google Chat monitoring

A staff member's browser token lasts one hour and only exists while they have the app open, so it cannot run background monitoring. The server instead uses:

1. A dedicated Workspace account (e.g. `adi-monitor@…`), added to every design space when the space is created (the old ADI did the same with its observer accounts).
2. A Google Cloud service account with **domain-wide delegation** limited to `chat.messages.readonly`, `chat.spaces.readonly`, `directory.readonly`, acting only as that account.
3. `/api/jobs/chat-sync` every few minutes: least-recently-synced spaces first, `createTime > checkpoint` filter, pagination, duplicate-safe checkpoints, one escalation + notification per breach (`dedupe_key`), errors recorded per space and retried next run. No message text is stored.

Later option for real-time: Google Workspace Events API subscriptions to message events through Pub/Sub, keeping the scheduled sync as reconciliation.

## AI gateway

`server/ai/gateway.ts`: providers in `AI_PROVIDERS` order, 25 s timeout, one retry on 429/5xx, schema validation, usage and cost in `ai_usage`, daily spend cap, and the deterministic rules engine as the final answer. Real client chats go to a provider only when `AI_REAL_DATA_APPROVED=true`.

Estimated cost per "Suggest a reply" (≈2,000 input + ≈600 output tokens, including thinking):

| Model | USD / call | 1,800 calls a day (600 designs × 3) |
| --- | --- | --- |
| Claude Opus 5.5 (low effort) | ≈ $0.020 | ≈ $36 / day |
| Claude Sonnet 5.5 | ≈ $0.010 | ≈ $18 / day |
| Claude Haiku 5.5 | ≈ $0.0005 | ≈ $1 / day |
| Gemini 2.5 Flash (approximate price) | ≈ $0.002 | ≈ $4 / day |
| Built-in rules | $0 | $0 |

Results are cached per space and latest message, so re-opening a chat does not pay twice. Quality on real chats must be compared before choosing; the model is a setting, not code.
