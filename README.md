# RXPFree

A privacy-first, offline-capable utility for preparing an RXPGuides import string from your BattleTag. The guide data and application run entirely in your browser; no backend, analytics, tracking, CDN or runtime packages are used.

[Open RXPFree](https://arduoi.github.io/rested-exp-free/)

![RXPFree on desktop](docs/screenshots/desktop.png)

![RXPFree on mobile](docs/screenshots/mobile.png)

## Use it

1. Enter a full BattleTag, such as `Player#12345`.
2. Select **Generate guide string**, then copy the result.
3. In game, open RXPGuides → **Import guide** and paste the string.

The installation steps are collapsible, and the page includes a concise FAQ and troubleshooting section. Copying uses the browser clipboard when available and offers a manual selection fallback otherwise.

## Features

- **Private by design:** BattleTags and generated strings are never sent to a server. Remembering a BattleTag is optional, off by default, stored locally only after generation, and clearable.
- **Theme and language controls:** System, Light and Dark themes; English, Romanian and German interface. First visit follows your OS theme and browser language when supported; explicit choices are remembered locally.
- **Works offline:** Save the self-contained HTML page and use it directly, including with `file://`. Storage, clipboard and native sharing may be restricted by a browser; the generator remains usable.
- **Clear result metadata:** application version, build source, addon version, data revision, output size and processing duration.
- **Help links:** discreet GitHub links for reporting a problem or suggesting a feature.

## Development

Requires Node.js 22 or later. No `npm install` is needed.

```sh
npm test
npm run build
```

The production build requires the tracked authorized input `authorized-guide-data.json`; it validates and embeds that data without changing it. The generated `dist/index.html` is self-contained and protected by the existing hash-based CSP. CI compares repeated builds before the Pages deployment.

The synthetic fixture in `tests/fixtures/` is for testing only; its output is not a valid guide import.

## Privacy and rights

The page has no analytics, telemetry, cookies or external runtime resources. Explicit theme/language preferences and the opt-in BattleTag use browser local storage; if storage is unavailable, the page still works for the current visit. The content licence and redistribution rights for guide data and instructional assets have not been established here; this project does not expand or relicense that content.

See [CHANGELOG.md](CHANGELOG.md) for the current update.
