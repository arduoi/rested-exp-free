import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {
  FINDINGS,
  classifyRelease,
  compareVersions,
  describeApiFailure,
  extractGuideRevision,
  hasIssueMarker,
  issueBody,
  inspectSourceChanges,
  isStableRelease,
  issueMarker,
  issueSearchQuery,
  processIssue,
  parseVersion,
  releaseMetadata,
  releasesAfterBaseline
} from '../scripts/upstream-monitor.mjs';

const workflow = readFileSync(new URL('../.github/workflows/upstream-monitor.yml', import.meta.url), 'utf8');
const monitorSource = readFileSync(new URL('../scripts/upstream-monitor.mjs', import.meta.url), 'utf8');
const metadata = {version: 'v4.11.40', interfaces: [{flavor: 'classic', interface: 11509}], guideRevision: null};
const release = {tag_name: 'v4.11.41', body: 'Minor addon updates.', published_at: '2026-12-02T00:00:00Z'};

function comparison(files = []) {
  return {files, commits: [], complete: true, url: 'https://github.com/RestedXP/RXPGuides/compare/v4.11.40...v4.11.41'};
}

test('stable release selection ignores drafts, prereleases and malformed tags', () => {
  assert.deepEqual(parseVersion('v4.11.41'), [4, 11, 41]);
  assert.equal(parseVersion('v4.11.41-rc1'), null);
  assert.equal(compareVersions('v4.11.9', 'v4.11.10'), -1);
  const releases = [
    {tag_name: 'v4.11.42', prerelease: true, draft: false},
    {tag_name: 'v4.11.41', prerelease: false, draft: false},
    {tag_name: 'v4.11.40', prerelease: false, draft: false},
    {tag_name: 'v4.11.43', prerelease: false, draft: true},
    {tag_name: 'nightly', prerelease: false, draft: false}
  ];
  assert.equal(isStableRelease(releases[0]), false);
  assert.deepEqual(releasesAfterBaseline(releases, 'v4.11.40').map(item => item.tag_name), ['v4.11.41']);
  assert.deepEqual(releasesAfterBaseline([releases[2]], 'v4.11.40'), []);
});

test('release metadata compares supported game interfaces and looks for an independent guide revision', () => {
  const current = releaseMetadata({releases: [{
    version: 'v4.11.40',
    metadata: [{flavor: 'forever', interface: 16001}, {flavor: 'classic', interface: 11509}]
  }]}, 'v4.11.40');
  assert.deepEqual(current.interfaces, [
    {flavor: 'classic', interface: 11509}, {flavor: 'forever', interface: 16001}
  ]);
  assert.equal(current.guideRevision, null);
  assert.equal(extractGuideRevision({releases: [{metadata: {guide_revision: 40001}}]}), '40001');
});

test('importer/parser source changes require verification, never automatic compatibility claims', () => {
  assert.equal(classifyRelease({
    release, comparison: comparison([{filename: 'UI/V2/GuideImporter.lua'}]),
    previousMetadata: metadata, nextMetadata: metadata, testResult: 'success'
  }), FINDINGS.COMPATIBILITY);
  assert.equal(classifyRelease({
    release: {...release, body: '- Allowed multiple step requirements'},
    comparison: comparison([{filename: 'GuideWindow.lua'}]),
    previousMetadata: metadata, nextMetadata: metadata, testResult: 'success'
  }), FINDINGS.COMPATIBILITY);
});

test('public source patches are inspected for parser-specific signatures', () => {
  const inspection = inspectSourceChanges(comparison([
    {filename: 'GuideWindow.lua', patch: '@@ -1 +1 @@\n-step.requires\n+step.requires:gmatch("([^;]+)")'},
    {filename: 'UI/V2/GuideImporter.lua', patch: '@@ -1 +1 @@\n+ImportString handler'}
  ]));
  assert.deepEqual(inspection.files.map(file => file.path), ['GuideWindow.lua', 'UI/V2/GuideImporter.lua']);
  assert.match(inspection.signals.join(' '), /step-requirement parsing/);
  assert.match(inspection.signals.join(' '), /import-string handling/);
});

test('guide-file and public revision changes are classified separately from addon compatibility', () => {
  assert.equal(classifyRelease({
    release: {...release, body: '- Update Classic starter guides'},
    comparison: comparison([{filename: 'Guides/Classic/Starter.lua', patch: '+interface = "game UI text"'}]),
    previousMetadata: metadata, nextMetadata: metadata
  }), FINDINGS.GUIDE_CONTENT);
  assert.equal(classifyRelease({
    release, comparison: comparison([]), previousMetadata: metadata,
    nextMetadata: {...metadata, guideRevision: '40001'}
  }), FINDINGS.GUIDE_CONTENT);
});

test('unrelated updates remain quiet; incomplete comparisons are not called compatible', () => {
  assert.equal(classifyRelease({
    release: {...release, body: '- Minor menu polish'},
    comparison: comparison([{filename: 'UI/Menu.lua'}]),
    previousMetadata: metadata, nextMetadata: metadata, testResult: 'success'
  }), FINDINGS.NONE);
  assert.equal(classifyRelease({
    release, comparison: {...comparison([]), complete: false},
    previousMetadata: metadata, nextMetadata: metadata, testResult: 'success'
  }), FINDINGS.INSUFFICIENT);
  assert.equal(classifyRelease({
    release, comparison: comparison([]), previousMetadata: metadata,
    nextMetadata: metadata, testResult: 'failure'
  }), FINDINGS.INSUFFICIENT);
});

test('confirmed regression classification requires the manually maintained confirmation flag', () => {
  assert.equal(classifyRelease({
    release, comparison: comparison([]), previousMetadata: metadata,
    nextMetadata: metadata, manuallyConfirmed: true
  }), FINDINGS.REGRESSION);
});

test('issue marker deduplication is stable per release and ignores pull requests', () => {
  const marker = issueMarker('v4.11.41');
  assert.equal(marker, '<!-- rxpfree-upstream-release:v4.11.41 -->');
  assert.equal(issueSearchQuery('arduoi/rested-exp-free', 'v4.11.41'), 'repo:arduoi/rested-exp-free is:issue is:open "RXPGuides v4.11.41"');
  assert.equal(issueSearchQuery('arduoi/rested-exp-free', 'v4.11.41', 'closed'), 'repo:arduoi/rested-exp-free is:issue is:closed "RXPGuides v4.11.41"');
  assert.equal(hasIssueMarker([{body: marker}], marker), true);
  assert.equal(hasIssueMarker([{pull_request: {}, body: marker}], marker), false);
  assert.equal(issueMarker('v4.11.41', '40001'), marker);
});

test('duplicate issue check uses one authenticated search and never posts a second issue', async () => {
  const marker = issueMarker('v4.11.41');
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push({url: String(url), options});
    const items = requests.length === 2 ? [{title: 'RXPGuides v4.11.41 review', state: 'closed', body: marker}] : [];
    return new Response(JSON.stringify({items}), {
      status: 200,
      headers: {'content-type': 'application/json', 'x-ratelimit-limit': '5000', 'x-ratelimit-remaining': '4999', 'x-ratelimit-resource': 'search'}
    });
  };
  try {
    const outcome = await processIssue({
      repository: 'arduoi/rested-exp-free', token: 'fixture-token', dryRun: false, marker,
      release: {tag_name: 'v4.11.41'}, body: 'not posted', classification: FINDINGS.COMPATIBILITY
    });
    assert.equal(outcome, 'duplicate');
    assert.equal(requests.length, 2);
    assert.match(requests[0].url, /\/search\/issues\?q=.*is%3Aopen/);
    assert.match(requests[1].url, /\/search\/issues\?q=.*is%3Aclosed/);
    assert.equal(requests[0].options.headers.Authorization, 'Bearer fixture-token');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('API failures distinguish exhausted quotas from permission errors and retain response diagnostics', () => {
  const rateLimitError = describeApiFailure({status: 403}, {
    resource: 'core', limit: '60', remaining: '0', reset: '1796159663', retryAfter: null, requestId: 'rate-test'
  }, 'API rate limit exceeded');
  assert.ok(rateLimitError.message.includes('403 (rate limited'));
  assert.match(rateLimitError.message, /resource=core, limit=60, remaining=0/);
  assert.match(rateLimitError.message, /request=rate-test/);

  const permissionError = describeApiFailure({status: 403}, {
    resource: 'core', limit: '5000', remaining: '4990', reset: '1796159663', retryAfter: null, requestId: 'permission-test'
  }, 'Resource not accessible by integration');
  assert.ok(permissionError.message.includes('authentication/permission failure'));
});

test('upstream guide path activity is not presented as evidence that the bundled data is stale', () => {
  const body = issueBody({
    repository: 'RestedXP/RXPGuides', marker: issueMarker('v4.11.41'), baselineTag: 'v4.11.40',
    previousTag: 'v4.11.40', release: {...release, html_url: 'https://github.com/RestedXP/RXPGuides/releases/tag/v4.11.41'},
    comparison: comparison([{filename: 'Guides/Classic/Starter.lua', status: 'modified', size: 123}]),
    classification: FINDINGS.GUIDE_CONTENT, testResult: 'success', previousMetadata: metadata, nextMetadata: metadata
  });
  assert.match(body, /Upstream guide-file paths changed:\*\* 1 \(path metadata only; this does not establish bundled-guide freshness\)/);
  assert.match(body, /does not establish that RXPFree’s bundled guides are outdated/);
  assert.match(body, /No guide files or archives were fetched/);
});

test('scheduled/manual workflow has only read-content and issue-write permissions', () => {
  assert.match(workflow, /schedule:\s*\n\s*- cron: '17 8 \* \* \*'/);
  assert.match(workflow, /workflow_dispatch:/);
  assert.doesNotMatch(workflow, /^\s*push:/m);
  assert.match(workflow, /contents: read/);
  assert.match(workflow, /issues: write/);
  assert.doesNotMatch(workflow, /contents: write|deploy-pages|id-token: write/);
  assert.match(workflow, /GITHUB_TOKEN:\s*\$\{\{\s*secrets\.GITHUB_TOKEN\s*\}\}/);
  assert.match(monitorSource, /async function getJson\(url, token = process\.env\.GITHUB_TOKEN \|\| null\)/);
});
