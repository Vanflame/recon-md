<div align="center">

# Recon MD

**See what a site is actually doing — then get a spec to rebuild it.**

Chrome extension + companion dashboard that captures a page's traffic,
security posture and design system, then exports agent-ready markdown:
**RECON.md** (traffic & security audit) and **DESIGN.md** (a measured
recreation spec — palette, type, motion, scroll scenes).

[![Latest release](https://img.shields.io/github/v/release/Vanflame/recon-md)](https://github.com/Vanflame/recon-md/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![Dashboard](https://img.shields.io/badge/dashboard-recon.vanflame.dev-5AB1F7)](https://recon.vanflame.dev)

</div>

<p align="center">
  <a href="https://recon.vanflame.dev"><img src="docs/images/overview-card.webp" alt="Recon MD overview page: See what a site is actually doing" width="720"></a>
</p>

## What it captures

| Surface | What you get |
| --- | --- |
| **Traffic** | Every request with headers, bodies and start times — filtered, searchable, exportable |
| **Security audit** | CSP/HSTS/CORS gaps, leaked secrets, JWT issues, weak headers — scored 0–100 |
| **Design system** | Palette, typography, radii, shadows, motion, CSS variables — all measured, not guessed |
| **Pixel coverage** | True color share decoded from scroll-frame pixels (text, gradients, canvas included) |
| **Scroll states** | 12 viewport frames down the page — day-to-night and sticky-scene transitions are documented |
| **Motion** | `@keyframes` bodies *and* WAAPI/JS-driven animations via `document.getAnimations()` |
| **Exports** | RECON.md, DESIGN.md, full-page screenshot, faithful image-PDF |

## Screenshots

Every image below is a real capture of [vanflame.github.io](https://vanflame.github.io) made with the extension — nothing mocked up.

<table>
  <tr>
    <td width="50%"><a href="docs/images/01-overview.webp"><img src="docs/images/01-overview.webp" alt="Overview tab: security score, request, host and finding counts, top findings"></a><br><sub><b>Overview</b> — security score, counts and the top findings</sub></td>
    <td width="50%"><a href="docs/images/02-audit.webp"><img src="docs/images/02-audit.webp" alt="Audit tab: ranked findings with a suggested fix for each"></a><br><sub><b>Audit</b> — ranked findings, each with a fix</sub></td>
  </tr>
  <tr>
    <td width="50%"><a href="docs/images/03-network.webp"><img src="docs/images/03-network.webp" alt="Network tab: every captured request with method, path, host, type and status"></a><br><sub><b>Network</b> — every request, filterable by URL, method or status</sub></td>
    <td width="50%"><a href="docs/images/06-shot-design.webp"><img src="docs/images/06-shot-design.webp" alt="Shot page design sidebar: color coverage donut and measured palette"></a><br><sub><b>Design</b> — pixel color coverage and the measured palette</sub></td>
  </tr>
  <tr>
    <td width="50%"><a href="docs/images/04-shot-screenshot.webp"><img src="docs/images/04-shot-screenshot.webp" alt="Shot page: full-page screenshot with the page structure sidebar"></a><br><sub><b>Shot</b> — full-page screenshot and page structure</sub></td>
    <td width="50%"><a href="docs/images/05-shot-frames.webp"><img src="docs/images/05-shot-frames.webp" alt="Shot page frames tab: a frame at each scroll position"></a><br><sub><b>Frames</b> — a viewport frame at every scroll position</sub></td>
  </tr>
</table>

### Scroll frames

Twelve viewport frames down the page document how sections change as you scroll. Six of them:

<img src="docs/images/07-scroll-frames.webp" alt="Six scroll frames of vanflame.github.io at scrollY 0, 1728, 3456, 5184, 6912 and 8640" width="720">

### Popup

<img src="docs/images/popup.webp" alt="Recon MD popup: score, findings and recent requests while capturing" width="300">

## Why open source

The extension asks for `chrome.debugger` — a powerful permission. Instead of
trusting a zip, you can read every line of what runs in your browser. All
capture logic is here: nothing phones home except what it POSTs to the
dashboard you configured (`recon_dashboard` in `manifest.json`).

## Install

1. Download `recon-md-extension.zip` from [Releases](https://github.com/Vanflame/recon-md/releases/latest)
2. Unzip somewhere permanent
3. `chrome://extensions` → **Developer mode** → **Load unpacked** → pick the folder

Full guide: https://recon.vanflame.dev/install

## Build from source

```bash
cd extension
npm install
npm run build   # bundles src/popup.tsx -> popup.js (esbuild)
```

Then load `extension/` unpacked as above.

## Project layout

```
extension/
  manifest.json     MV3 manifest — recon_dashboard sets the endpoint
  background.js     capture engine: debugger traffic, shots, frames, design eval
  panel.*           DevTools panel
  src/popup.tsx     popup UI source (esbuild -> popup.js)
docs/images/        screenshots used in this README
```

## What works where

**Works fully standalone (no backend):** traffic capture, security audit,
findings, the DevTools panel, and **RECON.md export** — the report is built
locally in the service worker, no server involved.

**Uses the dashboard endpoint** (`recon_dashboard` in `manifest.json`):
the shot preview page, DESIGN.md + design sidebar, scroll frames, PDF export
and PageSpeed audits. By default that's the hosted dashboard at
https://recon.vanflame.dev — free to use while in early access. To run your
own backend, implement `POST /api/ingest` + the `GET /api/*` routes and
point `recon_dashboard` at it; ingest failures are swallowed so the
extension never breaks if the endpoint is down.

The hosted dashboard source (Next.js + Postgres) is not part of this repo.

## License

MIT — see [LICENSE](LICENSE).
