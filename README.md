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

## Hosting (GitHub Pages)

Live at **https://nikhil124071.github.io/ink/**. To publish a new version:

```bash
VITE_GOOGLE_CLIENT_ID=<client id> VITE_WORKSPACE_DOMAIN=<your domain> npm run deploy
```

This builds with the `/ink/` base path and force-pushes `dist/` to the `gh-pages` branch.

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
5. **Data access**: add the scopes `chat.spaces.readonly`, `chat.spaces.create`, `chat.messages` and `openid`.
6. **Clients → Create client → Web application**. Authorised JavaScript origins:
   `https://nikhil124071.github.io` and `http://localhost:5173`.
7. Copy the client ID into `.env.local` (see `.env.example`) for local dev, and pass it to `npm run deploy`.

Inviting clients with personal Gmail addresses needs external chat allowed by your Workspace admin
(Admin console → Apps → Google Workspace → Google Chat → External chat settings).
