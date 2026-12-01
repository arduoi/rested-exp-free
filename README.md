# RXPFree

RXPFree is a small, browser-only page that builds an RXPGuides import string from a BattleTag and locally bundled guide data. The page has no backend, runtime packages, analytics, cookies, or external runtime resources. Remembering a BattleTag is optional, disabled by default, stored only in this browser after generation, and removable with the clear button.

The production bundle in `authorized-guide-data.json` is unchanged. This work does not update or expand guide content.

## Architecture and metadata

- `src/index.html`, `src/styles.css`, and `src/app.js` are the authored application source.
- `src/assets/` contains the two existing instructional screenshots. The build embeds them as `data:` images.
- `scripts/build.mjs` reads an explicit guide-data JSON file and emits one self-contained `dist/index.html` file. There are no runtime or build-time package dependencies.
- `tests/fixtures/synthetic-guide-data.json` contains synthetic test data only; its generated string is not a valid production guide import.
- `dist/` is ignored by Git; `authorized-guide-data.json` is the tracked production build input.
- The footer reads the app version from `package.json`, the build source revision from `GITHUB_SHA` or local Git metadata, the addon version and data-prepared date from the supplied data metadata, and the data revision from `bundle.version`. No runtime API request is made. Local uncommitted builds display a `-dirty` suffix; builds without Git metadata show `unknown`.

The codec retains its existing BattleTag validation and key derivation. Its byte loop was changed only after measurement; tests compare the same synthetic import-string output.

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

## Performance

A same-process Node.js 22.22.3 benchmark used the checked-in authorized bundle (953,140 decoded input bytes) and a synthetic BattleTag. After five warm-ups per version, 11 interleaved full-codec runs had a median of **395.09 ms** before and **257.21 ms** after the change, about **35% faster**. Both versions produced the same 1,270,878-character output. The optimization replaces a per-byte `Uint8Array.from` mapping callback with a direct loop writing into the same-sized output array; it does not claim a memory reduction.

The browser build was also exercised under Chromium via `file://`; a warmed sample showed approximately 219–246 ms of processing time, with the result summary reporting 198 guides and 1,241.09 KiB. No Web Worker was added: a blob worker would require broadening the strict CSP and complicate the self-contained `file://` path, while no compatible worker benchmark justified that complexity.

## Tests and CI

`npm test` uses Node’s built-in test runner and synthetic fixtures for validation, translations, opt-in storage/clearing, unavailable storage, result statistics, and CSP-safe output. CI runs those tests and compares two deterministic synthetic builds.

The Pages workflow also runs tests, builds the production artifact twice and compares the bytes, validates the artifact, and only then deploys it. A concurrency group prevents overlapping Pages deployments. A post-deployment smoke test fetches the actual public URL and verifies the application controls and strict CSP rather than relying on deployment status alone. GitHub Actions remain SHA-pinned. Pages continues to publish the generated `dist/index.html` artifact, not the repository-root `index.html`.

## Security and privacy

The generated page uses CSP hashes for its inline script and stylesheet; it does not permit `unsafe-inline`. Its policy blocks network connections, forms, external scripts/styles, and other resource types; embedded images use `data:` URLs. BattleTags and generated strings are handled in the page and are not transmitted. The BattleTag is not persisted unless the user enables Remember; that opt-in value is stored only in browser local storage and can be cleared explicitly. If storage is unavailable, generation continues without remembering the tag. Clipboard access is attempted only after the user presses Copy; if unavailable, the generated string is shown in a selectable field for manual copying.

A CSP hash is a useful browser-side restriction, not a substitute for reviewing changes to the generated page. The build validates hashes and required restrictive directives before writing the artifact.

## Offline and browser support

The generated HTML is self-contained and can be saved and opened directly. Clipboard and local-storage APIs may be unavailable for `file://` pages or denied by a browser; manual copy remains available and storage failure does not block generation. The UI uses standard HTML, CSS, and JavaScript, with a `100vh` fallback for `100svh` and system light/dark preferences.

Automated tests exercise application logic in Node, not a full browser engine. Chromium was used for a local `file://` smoke test; the repository does not claim a full cross-browser test matrix.

## GitHub Pages

GitHub Pages uses the GitHub Actions publishing source. On pushes to `main`, the Pages workflow runs tests, builds `dist/index.html` from the tracked production bundle, and deploys it. The checked-in root `index.html` is not the Pages artifact.

## Licensing

No software or content licence is assigned here. The absence of a licence does not establish permission to redistribute the guide data or instructional assets. Confirm rights with their respective owners before publishing or relicensing any content.
