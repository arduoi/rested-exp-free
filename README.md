# RXPFree

RXPFree is a small, browser-only page that builds an RXPGuides import string from a BattleTag and locally bundled guide data. The page has no backend, runtime packages, analytics, cookies, or external runtime resources.

The production bundle in `authorized-guide-data.json` is the unchanged guide payload from the last working public release. This restoration does not update or expand guide content.

## Architecture

- `src/index.html`, `src/styles.css`, and `src/app.js` are the authored application source.
- `src/assets/` contains the two existing instructional screenshots. The build embeds them as `data:` images.
- `scripts/build.mjs` reads an explicit guide-data JSON file and emits one self-contained `dist/index.html` file. There are no runtime or build-time package dependencies.
- `tests/fixtures/synthetic-guide-data.json` contains synthetic test data only; its generated string is not a valid production guide import.
- `dist/` is ignored by Git; `authorized-guide-data.json` is the tracked production build input.

The codec is intentionally unchanged; its existing BattleTag validation and key derivation are not revised here.

## Local development

Requires Node.js 22 or later. No `npm install` is required.

```sh
npm test
```

Build a clearly synthetic artifact for local smoke testing:

```sh
node scripts/build.mjs \
  --data tests/fixtures/synthetic-guide-data.json \
  --out dist/synthetic-test.html
```

The synthetic fixture is for build and UI tests only; do not import its output into the game. The example below shows the production input shape, not guide content; `authorized-guide-data.json` contains the unchanged bundle from the last working public release:

```json
{
  "bundle": { "count": 0, "version": 0, "blocks": [] },
  "meta": {
    "built": "2026-01-01T00:00:00.000Z",
    "addon": { "version": "example", "released": null, "installed": "2026-01-01T00:00:00.000Z" }
  }
}
```

Run the production build with:

```sh
npm run build
```

The builder validates the supplied data but neither fetches nor generates guide content.

## Performance baseline

The existing synchronous codec was measured in Chromium against the previously published page before refactoring. Six runs took 372.9, 401.5, 412.5, 423.1, 559.5, and 604.7 ms; the median is **417.8 ms** (the midpoint of 412.5 and 423.1 ms). The codec has not been optimized, and no same-payload after measurement is reported. The production bundle is used to build the page, not for benchmarks; the small synthetic CI fixture is not comparable to the full bundle. No Web Worker is introduced.

## Tests and CI

`npm test` uses Node’s built-in test runner. CI runs those tests and performs two fixture builds, compares their bytes, and validates the generated CSP hashes. The fixture artifact is temporary and is not deployed or committed.

## Security and privacy

The generated page uses CSP hashes for its inline script and stylesheet; it does not permit `unsafe-inline`. Its policy blocks network connections, forms, external scripts/styles, and other resource types; embedded images use `data:` URLs. BattleTags and generated strings are handled in the page and are not stored or transmitted. Clipboard access is attempted only after the user presses Copy; if unavailable, the generated string is shown in a selectable field for manual copying.

A CSP hash is a useful browser-side restriction, not a substitute for reviewing changes to the generated page. The build validates hashes and required restrictive directives before writing the artifact.

## Offline and browser support

The generated HTML is self-contained and can be saved and opened directly. Clipboard APIs may be unavailable for `file://` pages or denied by a browser; the manual selection fallback remains available. The UI uses standard HTML, CSS, and JavaScript, with a `100vh` fallback for `100svh` and system light/dark preferences.

Automated tests exercise application logic in Node, not a full browser engine. Chromium, Firefox, and Safari compatibility should be verified on the intended release artifact; this repository does not claim cross-browser test results from the Node suite.

## GitHub Pages

GitHub Pages uses the GitHub Actions publishing source. On pushes to `main`, the Pages workflow runs the tests, builds `dist/index.html` from the tracked production bundle, uploads the artifact, and deploys it. The publication-hold file at the repository root is not the Pages artifact.

## Licensing

No software or content licence is assigned here. The absence of a licence does not establish permission to redistribute the guide data or instructional assets. Confirm rights with their respective owners before publishing or relicensing any content.
