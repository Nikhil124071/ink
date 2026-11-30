# Aliens Intelligence — ADI & ARI prototype

React + TypeScript + Vite build of the "Aliens Intelligence — ADI & ARI Prototype V2" design.
All data is sample data; Zoho, Google Chat and calendars are simulated.

```bash
npm install
npm run dev
```

## Screens

| Route         | Screen                                   |
| ------------- | ---------------------------------------- |
| `/`           | Index of all screens                     |
| `/artist`     | Artist — My work today (5 tabs, update sheet) |
| `/chat`       | Client chat space (approve / request changes demo) |
| `/studio`     | Studio Manager — live studio, assign, alerts |
| `/leadership` | Leadership command centre (Design Ops, Revenue, NPS) |
| `/ces`        | CES — new design request                 |
| `/clients`    | Client intelligence — happiness & risk   |
| `/aftercare`  | Aftercare & healing check-ins            |

Phone screens render in a 390×844 frame on desktop and full-screen on a phone.

## Structure

- `src/styles/global.css` — design tokens (colours, radii) and shared component classes
- `src/components/ui.tsx` — `PhoneScreen`, `AppHeader`, `Card`, `Button`, `Tag`, `Chip`, `Stat`, `BottomNav`, `Segmented`, …
- `src/components/icons.tsx` — stroke icons and design thumbnails
- `src/screens/*` — one file per screen

## Hosting on Vercel (with the AI server)

The `api/` folder holds Vercel serverless functions. Import the repo at https://vercel.com/new
(framework: Vite, settings come from `vercel.json`) and add one environment variable:

| Name | Value |
| ---- | ----- |
| `ANTHROPIC_API_KEY` | key from https://console.anthropic.com/settings/keys |

Then add the Vercel address (e.g. `https://ink-xyz.vercel.app`) to the Google OAuth client's
**Authorised JavaScript origins**. Every push to `main` redeploys automatically.

### AI reply drafts (`POST /api/assist`)

In a real Google Chat space the app asks the server for the client's mood and three reply drafts.
The server checks the caller's Google token was issued to this app (an Internal app, so only
Workspace staff), reads the last 30 messages with that token, and asks Claude (`claude-opus-5-5`,
low effort, structured JSON output, server-side refusal fallback on). Drafts containing blanks such
as `[time]` go into the message box for editing instead of being sent directly.

## Hosting (GitHub Pages)

Static copy (no AI server, so AI buttons are hidden) at **https://nikhil124071.github.io/ink/**. To publish a new version:

```bash
npm run deploy
```

The Google client ID is read from `.env.production`. This builds with the `/ink/` base path and force-pushes `dist/` to the `gh-pages` branch.

## Real Google Chat

Without `VITE_GOOGLE_CLIENT_ID` every screen uses sample data. With it, staff can sign in with Google and:

- **Artist → Chats** lists their real Google Chat spaces (`/chat/<space id>`),
- read a space (refreshes every 8 s) and send messages as themselves,
- **Studio Manager → Assign** creates a real space for the job and invites the client by email.

All calls run in the browser with the signed-in user's own access token; there is no server.

One-time Google Cloud setup (needs a Google Workspace account):

1. Create or pick a project at https://console.cloud.google.com.
2. **APIs & Services → Library**: enable **Google Chat API**.
3. **Google Chat API → Configuration**: fill in an app name, avatar URL and description (the Chat API requires a configured Chat app, even for user sign-in). Interactive features can stay off.
4. **Google Auth Platform → Branding / Audience**: user type **Internal** (only your Workspace users can sign in, no Google review needed).
5. **Data access** (optional for Internal apps): scopes `chat.spaces.readonly`, `chat.spaces.create`, `chat.messages`, `openid`, `email`.
6. **Clients → Create client → Web application**. Authorised JavaScript origins:
   `https://nikhil124071.github.io` and `http://localhost:5173`.
7. Put the client ID in `.env.production` (already set) and `.env.local` for local dev.

Inviting clients with personal Gmail addresses needs external chat allowed by your Workspace admin
(Admin console → Apps → Google Workspace → Google Chat → External chat settings).
