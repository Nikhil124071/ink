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
