# Performance and scale (R8)

Measured on 2026-11-30 with `npm run load:test` (script: `scripts/load-test.ts`; raw numbers: `docs/performance-run.json`).

**How it was measured.** The real API router ran in-process against a real PostgreSQL 16 server in the development
container, using the directive's scale: 14 simulated studios, 140 artists, 600 active designs and
450 appointments. In-process means **no network or TLS time**: a deployed server adds the round
trip from the client to Vercel and from Vercel to Supabase (typically tens of milliseconds each). These are
development-hardware numbers, not production guarantees; they must be re-run on the hosted staging environment.

## Simultaneous users

24 distinct users (8 roles) each opened 14 main screens 3 times at once: **1008 requests, 0 errors
(0%), 126 requests/second**, 8.0 s wall time.

| Endpoint | p50 ms | p95 ms | max ms |
| --- | ---: | ---: | ---: |
| `/api/me` | 28 | 82 | 124 |
| `/api/designs?limit=100` | 42 | 84 | 123 |
| `/api/actions` | 46 | 188 | 354 |
| `/api/summary` | 67 | 212 | 458 |
| `/api/artists?days=7` | 109 | 177 | 241 |
| `/api/capacity?days=7` | 146 | 294 | 481 |
| `/api/revenue/command?group=studio` | 176 | 470 | 626 |
| `/api/revenue/recovery/queue` | 371 | 1067 | 1167 |
| `/api/targets/capacity` | 169 | 359 | 802 |
| `/api/executive` | 270 | 836 | 904 |
| `/api/reports/daily` | 217 | 563 | 684 |
| `/api/search?q=Sim` | 80 | 358 | 551 |
| `/api/notifications` | 53 | 184 | 265 |
| `/api/skills/coverage` | 64 | 201 | 294 |

## Races and bursts

| Scenario | Result |
| --- | --- |
| Concurrent assignment (same design, 7 managers at once) | {'200': 1, '409': 6} in 23 ms: exactly one wins |
| Concurrent reservations (50 attempts for 5 free slots) | {'201': 5, '409': 45} in 99 ms: no double booking |
| Chat monitoring, 300 registered spaces × 40 messages (mocked Chat API) | first run 1064 ms, incremental run 962 ms, 0 failures |
| Notification burst: 2,000 alerts queued, then delivered | queued in 384 ms; delivered in 1962 ms in one run, 0 left |
| Action Centre refresh (843 actions) | first 646 ms, repeat 400 ms (idempotent: 0 duplicates) |
| Revenue: command centre by studio / by month, 3-year history, monthly report | 131 / 181 / 186 / 209 ms |
| AI provider down for 50 simultaneous requests | all 50 answered by the rules fallback in 66 ms total |
| Memory (Node process) | 132 MB at start, 254 MB at the end |

Database interruptions are covered by the R3 outage test (`tests/postgres.test.ts`): requests fail with a clear
503 and recover when the database returns.

## Bottlenecks found and fixed

1. **Alert delivery** sent at most 100 alerts per scheduled run, so a burst of 2,000 would have taken 20 runs
   (about 100 minutes at a 5-minute schedule). It now delivers in batches until the queue is empty or 20 s pass.
   Real Google Chat webhooks are slower than the mock and rate-limited per space, so a large burst may still span runs.
2. **Load test identity**: an earlier run reused one account per role, which tripped the per-user rate limit
   (4.8% "errors" were the limiter working). The test now uses one account per simulated user.

## Known limits to re-check on staging

- The slowest screens are the recovery queue (p95 ≈ 1067 ms) and the executive overview
  (p95 ≈ 836 ms) under 24 simultaneous users; both compute from every design in scope. Fine at this
  scale; at several thousand active designs they should move to cached daily snapshots.
- The `api/` folder has 56 small entry files (each forwards to the one router). Vercel plans limit functions per
  deployment; the current limit for the chosen plan must be checked at deploy time (it could not be verified from this
  environment). If it is lower, the entry files are merged into one catch-all function before the first deployment.
