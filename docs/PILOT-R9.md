# R9 — controlled operational pilot (prepared, not started)

Nothing in this plan runs until the owner authorises it in writing. It turns on real data for **one studio**,
for a limited time, with a way back at every step. The old ADI keeps running alongside until the pilot is accepted.

## Preconditions (all must be true)

1. Hosted staging and production exist (Supabase + Vercel), all migrations applied, the full test suite passes
   against staging, and the security suite passes against the deployed staging URL.
2. A backup and a test restore have been done on the hosted database (recovery time recorded).
3. The repository is private. Secrets are only in Vercel/Supabase settings.
4. The pilot studio's staff are registered with the right roles; test personas are off in production.
5. The owner has decided each of the switches below (each one is independent).

## Switches (owner decides each; default off)

| Switch | Setting | Effect | Way back |
| --- | --- | --- | --- |
| Real records for the pilot studio | create the studio with `data_source = live` | Designs, appointments and actions for that studio are live | Archive the studio's records; the old ADI is untouched |
| Chat monitoring | `GOOGLE_SA_KEY`, `CHAT_MONITOR_EMAIL` + admin delegation (3 read-only scopes) | Reply SLA and escalations run in the background | Remove the delegation entry |
| Join tracking | `CHAT_MEMBERSHIP_SCOPE=true` after the admin adds the 4th read-only scope | Welcome actions when a client joins | Set it back to empty |
| Calendar writes to a real calendar | `CALENDAR_MODE=google`, `CALENDAR_WRITE_APPROVED=true` | Bookings appear on the studio/artist calendars | Set approval off; reconcile removes nothing by itself |
| Staff alerts to Chat | `CHAT_WEBHOOKS` for the pilot studio's staff-only space | Breach alerts post to that space | Remove the webhook |
| AI on real chats | `AI_REAL_DATA_APPROVED=true` + keys | Mood and drafts from a model (guarded) | Set it back; rules answer |
| Scheduled reports | approve recipients in `report_recipients` | Daily/weekly/monthly reports in-app | Remove approval |
| Live Zoho | not part of the pilot | — | — |

## Pilot run (4 weeks)

- **Week 0:** import the pilot studio roster (artists, weekly offs, levels) and validate skills with evidence.
- **Weeks 1–2:** new design requests for the pilot studio go through V2; the old ADI is still used in parallel.
  Daily: compare the Action Centre against what the Studio Manager sees; log every mismatch.
- **Weeks 3–4:** V2 is the working tool for the pilot studio; the old ADI is read-only for that studio.
- **Measures:** reply SLA compliance, on-time design delivery, first-draft approval, actions closed on time,
  data errors found, staff feedback (artist, Studio Manager, CES) from short task-based sessions.

## Acceptance (owner signs)

The pilot is accepted when, for two consecutive weeks: no data-loss or permission incident, no unexplained
mismatch with the old ADI, and the measures above are at least as good as before. Only then is the next studio
added, and only after acceptance of all studios is the old ADI retired.
