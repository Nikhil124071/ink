# Google Chat monitoring: permissions and controls

Nothing here is switched on. It needs a Workspace administrator's explicit authorisation (owner checklist).

## Options evaluated (least privilege first)

| Option | What it can read | Admin effort | Verdict |
| --- | --- | --- | --- |
| A. Staff browser sign-in (today) | Spaces the signed-in person is in, only while the app is open, 1-hour token | none | Cannot monitor in the background. Kept for reading/replying in the app. |
| B. Chat app with app authentication | Messages that mention the app; reading all messages needs admin-approved app scopes | Chat app config + admin approval | Narrow, but full-message read access under app auth is newer and must be confirmed for this Workspace before relying on it. Re-evaluate. |
| C. **Service account → one monitor account (domain-wide delegation, 3 read-only scopes)** | Only spaces the monitor account has been added to | Create one account; grant DWD to one client ID with 3 scopes | **Recommended now.** Mirrors the old ADI "observer" design; every limit is visible to the admin. |
| D. Workspace Events API (push via Pub/Sub) | Same as the subscribing identity | Pub/Sub topic + subscriptions | Later, for real time; C stays as reconciliation. |

## Option C in detail

- **Exact OAuth scopes** (granted in Admin console → Security → API controls → Domain-wide delegation, for the service account's client ID only):
  - `https://www.googleapis.com/auth/chat.messages.readonly` — read messages
  - `https://www.googleapis.com/auth/chat.spaces.readonly` — read space details
  - `https://www.googleapis.com/auth/directory.readonly` — tell staff from clients
  No write, send, create or delete scope is requested. Alerts do not use this account (see "Alerts").
- **Impersonated account:** exactly one, set in `CHAT_MONITOR_EMAIL` (e.g. `adi-monitor@…`). The code signs JWTs only with `sub = CHAT_MONITOR_EMAIL` (`server/chat/googleServiceAuth.ts`); it never impersonates anyone else.
- **Which spaces:** only spaces that account is a member of. The app adds it when a design space is created from Assign; other Chat spaces in the company are not visible to it.
- **What is kept:** message names, times and sender IDs for the SLA. Message text is never stored.
- **Credential security:** the service-account key lives only in the server secret `GOOGLE_SA_KEY` (Vercel encrypted env). Never in the repository, browser, logs or chat. Rotate: create a new key in Google Cloud → update Vercel → delete the old key.
- **Who can trigger it:** only the scheduler, with `Authorization: Bearer <CRON_SECRET>` (constant-time compare). Browsers and staff tokens cannot call `/api/jobs/chat-sync`.
- **Disabling monitoring (any one is enough):** remove `GOOGLE_SA_KEY` or `CHAT_MONITOR_EMAIL` in Vercel; or delete the DWD entry in Admin console; or suspend the monitor account; or remove it from a space to stop that one space.
- **Unauthorised access prevention:** delegation is pinned to one client ID and three read-only scopes; the account sees only spaces it was added to; the job endpoint needs the secret; every run records results per space (`chat_sync`), visible on the System health screen.

## Join tracking and the welcome message (R5)

- **Join tracking** reads space membership (when the client joined) and needs a **fourth read-only scope**,
  `https://www.googleapis.com/auth/chat.memberships.readonly`. It is a separate, optional approval:
  the server requests it only when `CHAT_MEMBERSHIP_SCOPE=true`, which must be set **after** the administrator
  adds the scope to the delegation (requesting an ungranted scope makes Google refuse the whole token).
- **The welcome message is not posted by the system.** Posting as an app would need a write scope or a Chat app
  with message-create permission. Instead, when a client joins, the artist gets an Action Centre item
  ("Welcome message not sent", due within 2 hours); it closes automatically when the first staff message after
  the join is seen. Text to use is in `WELCOME_TEXT` (`server/chat/sync.ts`). Automatic posting stays off until the
  owner approves an app-posting design.
- **Response tracking:** the last client and last staff message times are kept per space (`chat_sync`), times only.

## Alerts (no delegation needed)

Breach alerts go to the studio's **staff-only** Chat space through that space's incoming webhook (`CHAT_WEBHOOKS`) and to the in-app Alerts screen. A webhook can post into one space and do nothing else; clients are never in those spaces. Webhook URLs are server secrets.

## Testing

Only on dedicated test spaces with synthetic messages, after authorisation. Automated tests use a mocked Chat API (`tests/chat-sync.test.ts`).
