# ARROWOW Analytics Dashboard

Live multi-platform analytics dashboard powered by a public Google Sheet. No backend, no API keys, no build step — just three files and a logo.

## Files

```
arrowow-dashboard/
├── index.html           ← Page structure
├── styles.css           ← Custom styling, animations, design tokens
├── script.js            ← Data fetch, parser, rendering logic
├── arrowow-logo.png     ← Brand mark (used in header + favicon)
└── README.md            ← This file
```

## Deploy to GitHub Pages

1. Create a new public GitHub repo (e.g. `arrowow-dashboard`)
2. Drop all four files into the repo root and commit
3. **Settings → Pages → Source: `main` branch, `/ (root)` folder → Save**
4. Wait ~30 seconds. Your dashboard is live at `https://<username>.github.io/<repo>/`

To update the data, just edit your Google Sheet — the dashboard pulls live every page load. To update visuals or logic, push a new commit and GitHub Pages redeploys in ~30s.

## Configure your sheet

The default sheet ID is **`1GsRwXXvWMVikwKFQGEb35XbmNesprPJyp5SyTAVWtn0`**, which is your live ARROWOW sheet. To point at a different sheet, click **Settings** in the dashboard and paste a new sheet ID. Settings save in your browser's local storage.

**Critical:** the sheet must be shared as **"Anyone with the link can view"**:
File → Share → General access → Anyone with the link → Viewer.

## Sheet structure

Each persona has four side-by-side platform blocks (Instagram, TikTok, Facebook, YouTube). The parser auto-detects this layout — **adding new persona blocks below the existing ones will appear in the dashboard automatically with no code changes.**

A block looks like:
```
<Persona Name>  <Platform>
Month  | Followers | Views/Impressions | Engagement | Notes
February | 11      | 821               | 672        |
March    | 12      | 949               | 54         |
...
Overall  | …       | …                 | …          |
```

The parser:
- **Auto-detects new personas** by scanning for headers shaped like `<Name> <Platform>` (e.g. "Ava Sinclair Instagram", "Kane Voss YouTube")
- **Skips summary rows** (`Overall`, `Character Total`) — these are recomputed client-side from monthly data
- **Skips the rightmost summary block** (Month/Total/Total/Total) for the same reason
- **Handles 0 vs blank** correctly: an explicit `0` is real data, but a truly empty row means "no data this month"

To add a brand-new platform later (say, Twitter/X), edit `PLATFORM_PATTERNS` in `script.js` — there's a comment marking the spot.

## Features

### Overview page

- **Combined metrics tiles** — total views, followers, engagement across all personas
- **Month-over-Month deltas** under each metric (▲ green / ▼ pink)
- **Period selector** — Overall + every month with data
- **Sort dropdown** — Views, Followers, Engagement, Growth %, Name
- **Persona cards** — one per persona, with platform pills, growth chip, three core metrics, "View full details" link
- Personas with no data for the selected period appear faded (still on screen, not removed)
- **Pagination** — 6 cards per page

### Persona detail page

Click any persona card or its "View full details →" link to drill in:
- Hero with avatar, name, platform badges (color-coded per network)
- Three headline tiles: all-time totals + latest month + MoM delta
- **Sparkline trend chart** — monthly views with current month highlighted in green
- **Sortable monthly breakdown table** — click any column header to sort by Month / Views / Followers / Engagement
- All-time per-platform breakdown grid

Use the "Back to overview" button or click the logo to return.

### Other touches

- Live "Synced" indicator with green pulse
- Cyan-on-dark theme with subtle emerald growth accents
- Cursor-following hover glow on cards
- Skeleton loaders during fetch
- Settings modal with sheet ID + optional tab name (saved to localStorage)
- Refresh button for instant re-fetch

## Optional: Persona avatars

If you want avatar images instead of initials, create a tab named **`Personas`** in your Google Sheet with two columns:

| Persona       | Avatar URL                            |
|---------------|---------------------------------------|
| Miranda Kiera | https://example.com/miranda.jpg       |
| Chloe Mitchell| https://example.com/chloe.jpg         |

Names must match the persona names in your data exactly. The dashboard fetches this automatically.

## Troubleshooting

**"Sheet returned an HTML page, not CSV"**
The sheet isn't publicly readable. Share → General access → Anyone with the link → Viewer.

**"You are opening this dashboard from a local file (file://)"**
Browsers block external requests from local files. Either deploy to GitHub Pages, or run a local server: `python3 -m http.server 8080` in this folder, then visit `http://localhost:8080`.

**Dashboard shows fewer personas than expected**
Each persona block must have a header in the format `<Persona Name> <Platform>` and the row directly underneath must start with the word `Month`. The parser also requires at least one platform keyword (Instagram, TikTok, Facebook, YouTube) in the header.

**Add `?debug=1` to the URL** to see a live debug log showing exactly what the parser is doing — useful when adding new personas or new sheet layouts.

## Tech

Vanilla JS · Tailwind (CDN) · Manrope + IBM Plex font stack · Google Sheets gviz/tq endpoint · No build step, no dependencies, no backend.
