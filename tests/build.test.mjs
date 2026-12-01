import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { buildHtml, validateCompatibilityMetadata, validateData, verifyArtifact } from '../scripts/build.mjs';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/synthetic-guide-data.json', import.meta.url), 'utf8'));
const buildScript = new URL('../scripts/build.mjs', import.meta.url);

test('synthetic fixture builds reproducibly as a self-contained, hash-protected HTML file', () => {
  const first = buildHtml(fixture);
  const second = buildHtml(fixture);
  assert.equal(first, second);
  assert.equal(verifyArtifact(first), true);
  assert.match(first, /script-src 'sha256-[A-Za-z0-9+/]+=*'/);
  assert.match(first, /style-src 'sha256-[A-Za-z0-9+/]+=*'/);
  assert.doesNotMatch(first, /unsafe-inline|unsafe-eval/);
  assert.match(first, /data:image\/webp;base64,/);
  assert.match(first, /rel="icon" type="image\/svg\+xml" href="data:image\/svg\+xml;base64,/);
  assert.match(first, /rel="canonical" href="https:\/\/arduoi\.github\.io\/rested-exp-free\//);
  assert.match(first, /property="og:image" content="https:\/\/arduoi\.github\.io\/rested-exp-free\/og-image\.png"/);
  assert.doesNotMatch(first, /<script\s+[^>]*src=|<link\s+[^>]*rel="stylesheet"[^>]*href=/i);
});

test('build metadata includes the selected app version and source revision at build time', () => {
  const html = buildHtml(fixture, {version: '0.2.0', revision: '0123456789ab'});
  assert.equal(verifyArtifact(html), true);
  assert.match(html, /"build":\{"version":"0\.2\.0","revision":"0123456789ab"\}/);
  assert.match(html, /id="application"/);
  assert.match(html, /id="build"/);
  assert.match(html, /id="data-revision"/);
  assert.match(html, /id="built"/);
  assert.throws(() => buildHtml(fixture, {version: 'latest', revision: '0123456789ab'}), /valid application version/);
  assert.throws(() => buildHtml(fixture, {version: '0.2.0', revision: 'not-a-revision'}), /valid source revision/);
});

test('build embeds the manual compatibility version and preserves an unknown verification date', () => {
  const html = buildHtml(fixture, {version: '0.2.0', revision: '0123456789ab'});
  assert.match(html, /"compatibility":\{"lastManuallyVerifiedCompatibleVersion":"4\.11\.40","lastManualVerificationDate":null\}/);
  assert.match(html, /id="verified-compatible-version"/);
  assert.match(html, /id="compatibility-verification-date"/);
  assert.deepEqual(validateCompatibilityMetadata({
    lastManuallyVerifiedCompatibleVersion: 'v4.11.40', lastManualVerificationDate: null
  }), {lastManuallyVerifiedCompatibleVersion: '4.11.40', lastManualVerificationDate: null});
  assert.throws(() => validateCompatibilityMetadata({
    lastManuallyVerifiedCompatibleVersion: 'unknown', lastManualVerificationDate: null
  }), /verified RXPGuides version/);
  assert.throws(() => validateCompatibilityMetadata({
    lastManuallyVerifiedCompatibleVersion: '4.11.40', lastManualVerificationDate: '2026-02-31'
  }), /valid YYYY-MM-DD date/);
});

test('metadata is safely escaped inside the inline script block', () => {
  const hostile = structuredClone(fixture);
  hostile.meta.addon.version = '</script><img src=x onerror=alert(1)>';
  const html = buildHtml(hostile);
  assert.equal(verifyArtifact(html), true);
  assert.doesNotMatch(html, /<script><img|<img src=x onerror/);
  assert.ok(html.includes('\\u003c/script'));
});

test('CSP verification rejects a stale script hash', () => {
  const html = buildHtml(fixture).replace(/script-src 'sha256-[^']+'/, "script-src 'sha256-AAAA'");
  assert.throws(() => verifyArtifact(html), /script-src/);
});

test('build input validation rejects malformed or missing guide data', () => {
  assert.throws(() => validateData({}), /bundle object/);
  assert.throws(() => validateData({ ...fixture, bundle: { ...fixture.bundle, blocks: [{ checksum: 1, data: 'not base64!' }] } }), /must be base64/);
  const result = spawnSync(process.execPath, [buildScript.pathname, '--out', join(tmpdir(), 'rxpfree-missing-data.html')], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /No guide data is included/);
});
