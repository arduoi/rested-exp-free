import {appendFileSync, readFileSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const API = 'https://api.github.com';
const CONFIG_PATH = resolve(ROOT, '.github/upstream-monitor.json');
const TREE_SNAPSHOT_CACHE = new Map();
const RAW_SOURCE_CACHE = new Map();
let LAST_API_RATE_LIMIT = null;

export const FINDINGS = Object.freeze({
  NONE: 'No relevant changes detected',
  COMPATIBILITY: 'Potential compatibility change requiring verification',
  GUIDE_CONTENT: 'Guide content update detected',
  REGRESSION: 'Confirmed compatibility regression',
  INSUFFICIENT: 'Insufficient information to determine compatibility'
});

export function parseVersion(tag) {
  const match = typeof tag === 'string' && /^v?(\d+)\.(\d+)\.(\d+)$/.exec(tag);
  return match ? match.slice(1).map(Number) : null;
}

export function compareVersions(left, right) {
  const a = parseVersion(left);
  const b = parseVersion(right);
  if (!a || !b) throw new Error(`Expected stable semantic versions: ${left}, ${right}`);
  for (let index = 0; index < 3; index++) {
    if (a[index] !== b[index]) return a[index] < b[index] ? -1 : 1;
  }
  return 0;
}

export function isStableRelease(release) {
  return Boolean(release && !release.draft && !release.prerelease && parseVersion(release.tag_name));
}

export function releasesAfterBaseline(releases, baseline) {
  return releases.filter(release => isStableRelease(release) && compareVersions(release.tag_name, baseline) > 0)
    .sort((a, b) => compareVersions(a.tag_name, b.tag_name));
}

export function extractGuideRevision(value, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 5) return null;
  for (const [key, nested] of Object.entries(value)) {
    if (/^(?:guide|content|data)[_-]?revision$/i.test(key) && (typeof nested === 'string' || typeof nested === 'number')) {
      return String(nested);
    }
  }
  for (const nested of Object.values(value)) {
    const revision = extractGuideRevision(nested, depth + 1);
    if (revision !== null) return revision;
  }
  return null;
}

export function releaseMetadata(releaseJson, tag) {
  if (!releaseJson || typeof releaseJson !== 'object' || Array.isArray(releaseJson)) return null;
  const candidates = Array.isArray(releaseJson.releases) ? releaseJson.releases : [releaseJson];
  const version = tag.startsWith('v') ? tag : `v${tag}`;
  const record = candidates.find(item => item?.version === version);
  if (!record || typeof record.version !== 'string' || !Array.isArray(record.metadata)) return null;
  const interfaces = record.metadata
    .filter(item => item && typeof item.flavor === 'string' && Number.isInteger(item.interface))
    .map(item => ({flavor: item.flavor, interface: item.interface}))
    .sort((a, b) => a.flavor.localeCompare(b.flavor) || a.interface - b.interface);
  return {version: record.version, interfaces, guideRevision: extractGuideRevision(releaseJson)};
}

function sameInterfaces(previous, next) {
  return JSON.stringify(previous?.interfaces ?? null) === JSON.stringify(next?.interfaces ?? null);
}

function isGuideContentPath(path) {
  return /^(?:Guides|guides|GuideData|guide-data)\//i.test(path) ||
    /^lang\/Guides-[^/]+\//i.test(path) ||
    /(?:^|\/)GuideList-[^/]+\.xml$/i.test(path) ||
    /(?:^|\/)(?:starter|leveling|dungeon)[-_ ]?guides?\//i.test(path);
}

function isCompatibilityPath(path) {
  if (isGuideContentPath(path)) return false;
  const name = path.split('/').at(-1);
  return /^RXPGuides(?:_[A-Za-z0-9]+)?\.toc$/i.test(name) ||
    /^(?:GuideImporter|GuideWindow|GuideParser|Import|ImportString|Parser|Communications|functions)\.lua$/i.test(name);
}

const COMPATIBILITY_NOTES = /\b(?:import(?:er| string| format)?|parser|parsing|decode|decompress(?:ion)?|compress(?:ion)?|seriali[sz](?:er|ation)?|checksum|base64|spliced string|step requirements?|guide formats?|escape character substitution|supported flavors?|interface versions?)\b/i;
const GUIDE_NOTES = /\b(?:starter guides?|dungeon guide(?:s)?|guide (?:updates?|data)|waypoints?|leveling routes?|quest steps?|classic starter guides?)\b/i;
const SOURCE_DIFF_SIGNALS = [
  [/ImportString|ProcessImportBox|ImportSplicedString/i, 'import-string handling'],
  [/step\.requires|multiple step requirements/i, 'step-requirement parsing'],
  [/gsub|escape character|substitution/i, 'string escaping/substitution'],
  [/flavor|interface/i, 'supported client metadata'],
  [/seriali[sz]|checksum|base64|decompress|compress/i, 'serialization or data parsing']
];

export function inspectSourceChanges(comparison) {
  if (!Array.isArray(comparison?.files)) return {files: [], signals: []};
  const files = comparison.files.filter(file => isCompatibilityPath(file.filename))
    .map(file => ({path: file.filename}));
  const signals = [...(comparison.sourceSignals ?? [])];
  for (const file of comparison.files) {
    const path = file.filename;
    const patch = typeof file.patch === 'string' ? file.patch : '';
    const codePath = isCompatibilityPath(path);
    const matches = codePath ? SOURCE_DIFF_SIGNALS.filter(([pattern]) => pattern.test(patch)).map(([, label]) => label) : [];
    for (const signal of matches) signals.push(`${path}: ${signal}`);
  }
  return {files, signals: [...new Set(signals)]};
}

export function classifyRelease({release, comparison, previousMetadata, nextMetadata, testResult = 'success', manuallyConfirmed = false}) {
  if (manuallyConfirmed) return FINDINGS.REGRESSION;
  if (!release || !comparison || !Array.isArray(comparison.files)) return FINDINGS.INSUFFICIENT;
  const paths = comparison.files.map(file => file.filename).filter(name => typeof name === 'string');
  if (comparison.complete === false) return FINDINGS.INSUFFICIENT;
  const inspected = inspectSourceChanges(comparison);
  const interfaceChanged = previousMetadata && nextMetadata && !sameInterfaces(previousMetadata, nextMetadata);
  const guideRevisionChanged = previousMetadata && nextMetadata && nextMetadata.guideRevision !== null &&
    nextMetadata.guideRevision !== previousMetadata.guideRevision;
  const compatibilityChanged = interfaceChanged || inspected.files.length > 0 || inspected.signals.length > 0 ||
    paths.some(isCompatibilityPath) || COMPATIBILITY_NOTES.test(release.body ?? '');
  if (compatibilityChanged) return FINDINGS.COMPATIBILITY;
  if (guideRevisionChanged || paths.some(isGuideContentPath) || GUIDE_NOTES.test(release.body ?? '')) {
    return FINDINGS.GUIDE_CONTENT;
  }
  if (!previousMetadata || !nextMetadata || !release.body?.trim() || testResult !== 'success') {
    return FINDINGS.INSUFFICIENT;
  }
  return FINDINGS.NONE;
}

export function issueMarker(tag) {
  return `<!-- rxpfree-upstream-release:${tag} -->`;
}

export function issueSearchQuery(repository, tag, state = 'open') {
  if (!['open', 'closed'].includes(state)) throw new Error('Issue search state must be open or closed');
  return `repo:${repository} is:issue is:${state} "RXPGuides ${tag}"`;
}

export function hasIssueMarker(issues, marker) {
  return issues.some(issue => !issue.pull_request && typeof issue.body === 'string' && issue.body.includes(marker));
}

export function loadMonitorConfig(path = CONFIG_PATH) {
  const config = JSON.parse(readFileSync(path, 'utf8'));
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('Upstream monitor configuration must be an object');
  if (typeof config.upstreamRepository !== 'string' || !/^[^/]+\/[^/]+$/.test(config.upstreamRepository)) {
    throw new Error('upstreamRepository must be OWNER/REPO');
  }
  if (!parseVersion(config.lastReviewedRelease)) throw new Error('lastReviewedRelease must be a stable version tag');
  if (typeof config.lastManuallyVerifiedCompatibleVersion !== 'string' || !parseVersion(config.lastManuallyVerifiedCompatibleVersion)) {
    throw new Error('lastManuallyVerifiedCompatibleVersion must be a stable version');
  }
  if (config.lastManualVerificationDate !== null &&
      (typeof config.lastManualVerificationDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(config.lastManualVerificationDate))) {
    throw new Error('lastManualVerificationDate must be a date or null');
  }
  if (!Array.isArray(config.manuallyConfirmedRegressions)) throw new Error('manuallyConfirmedRegressions must be an array');
  return config;
}

function cachedPromise(cache, key, loader, maxEntries) {
  if (cache.has(key)) {
    const cached = cache.get(key);
    cache.delete(key);
    cache.set(key, cached);
    return cached;
  }
  const pending = Promise.resolve().then(loader);
  cache.set(key, pending);
  while (cache.size > maxEntries) cache.delete(cache.keys().next().value);
  return pending.catch(error => {
    if (cache.get(key) === pending) cache.delete(key);
    throw error;
  });
}

function rateDetails(response) {
  const headers = response.headers;
  return {
    limit: headers.get('x-ratelimit-limit'),
    remaining: headers.get('x-ratelimit-remaining'),
    reset: headers.get('x-ratelimit-reset'),
    resource: headers.get('x-ratelimit-resource'),
    retryAfter: headers.get('retry-after'),
    requestId: headers.get('x-github-request-id')
  };
}

function readableReset(epoch) {
  const milliseconds = Number(epoch) * 1000;
  return Number.isFinite(milliseconds) && milliseconds > 0 ? new Date(milliseconds).toISOString() : 'unknown';
}

export function describeApiFailure(response, details, message) {
  const rateLimited = response.status === 429 || details.remaining === '0' ||
    (response.status === 403 && /rate limit|secondary rate|abuse detection/i.test(message));
  const state = rateLimited ? 'rate limited' : 'authentication/permission failure or other API rejection';
  return new Error(`GitHub API ${response.status} (${state}; resource=${details.resource ?? 'unknown'}, limit=${details.limit ?? 'unknown'}, remaining=${details.remaining ?? 'unknown'}, reset=${readableReset(details.reset)}, retry-after=${details.retryAfter ?? 'none'}, request=${details.requestId ?? 'unknown'}): ${message}`);
}

async function getJson(url, token = process.env.GITHUB_TOKEN || null) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'RXPFree-upstream-monitor',
    'X-GitHub-Api-Version': '2022-11-28'
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  let retried = false;
  while (true) {
    const response = await fetch(url, {headers, signal: AbortSignal.timeout(20000)});
    const details = rateDetails(response);
    if (details.limit !== null) LAST_API_RATE_LIMIT = details;
    const body = await response.text();
    let data;
    try { data = body ? JSON.parse(body) : null; }
    catch { data = {message: body.slice(0, 300)}; }
    if (response.ok) return data;
    const message = typeof data?.message === 'string' ? data.message : `HTTP ${response.status}`;
    const rateLimited = response.status === 429 || details.remaining === '0' ||
      (response.status === 403 && /rate limit|secondary rate|abuse detection/i.test(message));
    const retrySeconds = Number(details.retryAfter);
    if (rateLimited && !retried && Number.isFinite(retrySeconds) && retrySeconds > 0 && retrySeconds <= 5) {
      await new Promise(resolveDelay => setTimeout(resolveDelay, retrySeconds * 1000));
      retried = true;
      continue;
    }
    throw describeApiFailure(response, details, message);
  }
}

function apiRateSummary(authenticated) {
  if (!LAST_API_RATE_LIMIT) return `GitHub API auth=${authenticated ? 'GITHUB_TOKEN' : 'none'}; rate headers unavailable`;
  const {resource, limit, remaining, reset} = LAST_API_RATE_LIMIT;
  return `GitHub API auth=${authenticated ? 'GITHUB_TOKEN' : 'none'}; ${resource ?? 'unknown'} quota ${remaining ?? '?'}/${limit ?? '?'}, resets ${readableReset(reset)}`;
}

async function fetchStableReleases(repository) {
  const releases = [];
  for (let page = 1; page <= 20; page++) {
    const url = `${API}/repos/${repository}/releases?per_page=100&page=${page}`;
    const batch = await getJson(url);
    if (!Array.isArray(batch)) throw new Error('Upstream releases response was not a list');
    releases.push(...batch);
    if (batch.length < 100) break;
  }
  return releases.filter(isStableRelease).sort((a, b) => compareVersions(b.tag_name, a.tag_name));
}

async function fetchReleaseByTag(repository, tag) {
  return getJson(`${API}/repos/${repository}/releases/tags/${encodeURIComponent(tag)}`);
}

async function fetchReleaseMetadata(release) {
  const asset = release.assets?.find(item => item.name === 'release.json');
  if (!asset?.browser_download_url) return null;
  const url = new URL(asset.browser_download_url);
  if (url.hostname !== 'github.com' || !url.pathname.startsWith('/RestedXP/RXPGuides/releases/download/')) {
    throw new Error('Release metadata URL was outside the official upstream release assets');
  }
  const response = await fetch(url, {
    headers: {'User-Agent': 'RXPFree-upstream-monitor'},
    signal: AbortSignal.timeout(20000)
  });
  if (!response.ok) throw new Error(`Could not read release.json for ${release.tag_name}: HTTP ${response.status}`);
  return releaseMetadata(await response.json(), release.tag_name);
}

async function resolveTagCommit(repository, tag) {
  let object = (await getJson(`${API}/repos/${repository}/git/ref/tags/${encodeURIComponent(tag)}`)).object;
  for (let depth = 0; depth < 5; depth++) {
    if (object?.type === 'commit' && typeof object.sha === 'string') return object.sha;
    if (object?.type !== 'tag' || typeof object.sha !== 'string') break;
    object = (await getJson(`${API}/repos/${repository}/git/tags/${object.sha}`)).object;
  }
  throw new Error(`Could not resolve upstream tag ${tag} to a commit`);
}

async function fetchTreeSnapshot(repository, tag) {
  const key = `${repository}@${tag}`;
  return cachedPromise(TREE_SNAPSHOT_CACHE, key, async () => {
    const commitSha = await resolveTagCommit(repository, tag);
    const commit = await getJson(`${API}/repos/${repository}/git/commits/${commitSha}`);
    if (!commit.tree?.sha) throw new Error(`Upstream commit tree was missing for ${tag}`);
    const tree = await getJson(`${API}/repos/${repository}/git/trees/${commit.tree.sha}?recursive=1`);
    if (!Array.isArray(tree.tree)) throw new Error(`Upstream tree response was invalid for ${tag}`);
    return {
      complete: tree.truncated !== true,
      files: tree.tree.filter(item => item.type === 'blob').map(item => ({
        filename: item.path, sha: item.sha, size: item.size ?? 0
      }))
    };
  }, 6);
}

function diffTrees(previous, next) {
  if (!previous?.complete || !next?.complete) return {files: [], complete: false};
  const before = new Map(previous.files.map(file => [file.filename, file]));
  const after = new Map(next.files.map(file => [file.filename, file]));
  const paths = new Set([...before.keys(), ...after.keys()]);
  const files = [];
  for (const filename of paths) {
    const oldFile = before.get(filename);
    const newFile = after.get(filename);
    if (oldFile?.sha === newFile?.sha) continue;
    files.push({
      filename,
      status: !oldFile ? 'added' : !newFile ? 'removed' : 'modified',
      size: Math.max(oldFile?.size ?? 0, newFile?.size ?? 0)
    });
  }
  return {files, complete: true};
}

function markedSourceLines(text) {
  const marked = new Map();
  for (const line of text.split(/\r?\n/)) {
    for (const [pattern, label] of SOURCE_DIFF_SIGNALS) {
      if (pattern.test(line)) {
        if (!marked.has(label)) marked.set(label, new Set());
        marked.get(label).add(line.trim().replace(/\s+/g, ' '));
      }
    }
  }
  return marked;
}

function sourceSignalDelta(path, beforeText, afterText) {
  const before = markedSourceLines(beforeText);
  const after = markedSourceLines(afterText);
  const changes = [];
  for (const label of new Set([...before.keys(), ...after.keys()])) {
    const oldLines = before.get(label) ?? new Set();
    const newLines = after.get(label) ?? new Set();
    if ([...oldLines].some(line => !newLines.has(line)) || [...newLines].some(line => !oldLines.has(line))) {
      changes.push(`${path}: ${label} changed`);
    }
  }
  if (!changes.length) changes.push(`${path}: watched import/parser markers unchanged; other source changed`);
  return changes;
}

async function fetchRawSource(repository, tag, path, size) {
  if (size > 300000) return null;
  const encodedPath = path.split('/').map(encodeURIComponent).join('/');
  const url = `https://raw.githubusercontent.com/${repository}/${encodeURIComponent(tag)}/${encodedPath}`;
  return cachedPromise(RAW_SOURCE_CACHE, url, async () => {
    const response = await fetch(url, {
      headers: {'User-Agent': 'RXPFree-upstream-monitor'},
      signal: AbortSignal.timeout(20000)
    });
    if (!response.ok) return null;
    return response.text();
  }, 40);
}

async function inspectRelevantSources(repository, previousTag, nextTag, files) {
  const paths = files.filter(file => isCompatibilityPath(file.filename));
  const signals = [];
  let complete = paths.length <= 20;
  for (const file of paths.slice(0, 20)) {
    try {
      const [beforeText, afterText] = await Promise.all([
        fetchRawSource(repository, previousTag, file.filename, file.size),
        fetchRawSource(repository, nextTag, file.filename, file.size)
      ]);
      if (beforeText === null || afterText === null) {
        complete = false;
        signals.push(`${file.filename}: source text unavailable; compare manually`);
        continue;
      }
      signals.push(...sourceSignalDelta(file.filename, beforeText, afterText));
    } catch {
      complete = false;
      signals.push(`${file.filename}: source inspection failed; compare manually`);
    }
  }
  return {sourceInspectionComplete: complete, sourceSignals: signals};
}

async function fetchComparison(repository, previousTag, nextTag) {
  const [previous, next] = await Promise.all([
    fetchTreeSnapshot(repository, previousTag), fetchTreeSnapshot(repository, nextTag)
  ]);
  const difference = diffTrees(previous, next);
  const sourceInspection = difference.complete
    ? await inspectRelevantSources(repository, previousTag, nextTag, difference.files)
    : {sourceInspectionComplete: false, sourceSignals: ['Recursive source tree was truncated; path comparison is incomplete.']};
  return {
    url: `https://github.com/${repository}/compare/${previousTag}...${nextTag}`,
    ...difference,
    ...sourceInspection
  };
}

function formatDate(value) {
  return typeof value === 'string' && value.includes('T') ? value.slice(0, 10) : 'not published';
}

function summarizeReleaseNotes(body) {
  const bullets = (body ?? '').split(/\r?\n/).map(line => line.trim())
    .filter(line => /^[-*]\s/.test(line) && !/full changelog|previous releases/i.test(line));
  const relevant = bullets.filter(line => COMPATIBILITY_NOTES.test(line) || GUIDE_NOTES.test(line));
  const selected = [...new Set([...relevant, ...bullets])].slice(0, 10);
  return selected.length ? selected.join('\n').slice(0, 2500) : '(No release notes were published.)';
}

export function issueBody({repository, marker, baselineTag, previousTag, release, comparison, classification, testResult, previousMetadata, nextMetadata}) {
  const notes = summarizeReleaseNotes(release.body);
  const inspection = inspectSourceChanges(comparison);
  const changedFiles = comparison?.files ?? [];
  const inspectedPaths = new Set(inspection.files.map(file => file.path));
  const compatibilityFiles = changedFiles.filter(file => inspectedPaths.has(file.filename));
  const guideFiles = changedFiles.filter(file => isGuideContentPath(file.filename));
  const relevantFiles = [...compatibilityFiles, ...guideFiles.slice(0, Math.max(0, 12 - compatibilityFiles.length))]
    .map(file => '- `' + file.filename + '` (' + file.status + '; ' + file.size + ' bytes)');
  const interfacesChanged = previousMetadata && nextMetadata ? !sameInterfaces(previousMetadata, nextMetadata) : null;
  const guideRevision = nextMetadata
    ? nextMetadata.guideRevision ?? 'not published separately; bundled guide freshness unverified'
    : 'unavailable; bundled guide freshness unverified';
  const impact = classification === FINDINGS.COMPATIBILITY
    ? 'Importer/parser/support metadata or documented parsing behavior requires verification. Synthetic tests are not an in-game compatibility proof.'
    : classification === FINDINGS.GUIDE_CONTENT
      ? 'Upstream guide-file paths or release notes changed. This does not establish that RXPFree’s bundled guides are outdated; the bundle was not fetched or compared.'
      : classification === FINDINGS.REGRESSION
        ? 'A human-confirmed compatibility regression is recorded in the monitor configuration.'
        : 'The public notes, source comparison, or release metadata are incomplete; compatibility cannot be established.';
  return [
    marker,
    `## RXPGuides ${release.tag_name} review required`,
    '',
    `- **Last reviewed baseline:** ${baselineTag ?? previousTag}`,
    `- **Previous release in this comparison:** ${previousTag}`,
    `- **New upstream release:** ${release.tag_name}`,
    `- **Published:** ${formatDate(release.published_at)}`,
    `- **Classification:** ${classification}`,
    `- **Synthetic compatibility tests:** ${testResult === 'success' ? 'passed (not an in-game compatibility guarantee)' : `not passing or unavailable (${testResult})`}`,
    `- **Public game-interface metadata changed:** ${interfacesChanged === null ? 'unknown' : interfacesChanged ? 'yes' : 'no'}`,
    `- **Independent guide revision:** ${guideRevision}`,
    `- **Upstream guide-file paths changed:** ${guideFiles.length} (path metadata only; this does not establish bundled-guide freshness)`,
    `- **Compatibility-relevant addon source files changed:** ${compatibilityFiles.length}`,
    '',
    '### Release notes',
    notes,
    '',
    '### Source comparison',
    `- [Release notes](${release.html_url})`,
    `- [Compare ${previousTag} to ${release.tag_name}](${comparison?.url ?? `https://github.com/${repository}/compare/${previousTag}...${release.tag_name}`})`,
    ...(relevantFiles.length ? ['', 'Relevant changed paths (metadata only):', ...relevantFiles] : []),
    ...(inspection.signals.length ? ['', 'Source inspection signals:', ...inspection.signals.map(signal => `- ${signal}`)] : []),
    ...(comparison?.sourceInspectionComplete === false ? ['', 'Some relevant upstream source files could not be fetched or exceeded the local inspection limit; review the comparison manually.'] : []),
    '',
    '### Potential impact',
    impact,
    '',
    '### Recommended manual verification',
    '- On an authorized test character/client, generate an import with RXPFree and paste it through RXPGuides → Import.',
    '- Confirm the importer accepts the string and expected guides load; check any changed supported client flavor or guide-step behavior.',
    '- Do not include a BattleTag or generated guide string in this issue.',
    '',
    'No guide files or archives were fetched. Upstream guide changes are not a claim that the bundled guide data is stale.'
  ].join('\n');
}

export async function issueExists(repository, token, marker, tag) {
  for (const state of ['open', 'closed']) {
    const query = encodeURIComponent(issueSearchQuery(repository, tag, state));
    const result = await getJson(`${API}/search/issues?q=${query}&per_page=100`, token);
    if (!Array.isArray(result.items)) throw new Error('Issue search response was missing its results list');
    if (hasIssueMarker(result.items, marker)) return true;
  }
  return false;
}

async function postIssue(repository, token, title, body) {
  const response = await fetch(`${API}/repos/${repository}/issues`, {
    method: 'POST',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'RXPFree-upstream-monitor',
      'X-GitHub-Api-Version': '2022-11-28'
    },
    body: JSON.stringify({title, body}),
    signal: AbortSignal.timeout(20000)
  });
  const details = rateDetails(response);
  if (details.limit !== null) LAST_API_RATE_LIMIT = details;
  const payload = await response.text();
  let data;
  try { data = payload ? JSON.parse(payload) : null; }
  catch { data = {message: payload.slice(0, 300)}; }
  if (!response.ok) {
    const message = typeof data?.message === 'string' ? data.message : `HTTP ${response.status}`;
    throw describeApiFailure(response, details, message);
  }
  return data;
}

export async function processIssue({repository, token, dryRun, marker, release, body, classification}) {
  if (classification === FINDINGS.NONE) return 'skipped-unrelated';
  if (classification === FINDINGS.INSUFFICIENT) {
    console.log(`No issue created for ${release.tag_name}: evidence is incomplete; the run summary will remain actionable.`);
    return 'skipped-incomplete';
  }
  if (!dryRun && !token) throw new Error('A relevant upstream change needs an issue, but GITHUB_TOKEN is unavailable');
  if (!dryRun && await issueExists(repository, token, marker, release.tag_name)) {
    console.log(`Issue already exists for ${marker}; skipping duplicate.`);
    return 'duplicate';
  }
  const title = `RXPGuides ${release.tag_name} — compatibility review`;
  if (dryRun) {
    console.log(`Dry run: would create issue: ${title}`);
    return 'dry-run';
  }
  const created = await postIssue(repository, token, title, body);
  console.log(`Created issue #${created.number}: ${created.html_url}`);
  return 'created';
}

function report(result) {
  console.log(result);
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (summaryPath) appendFileSync(summaryPath, `${result}\n`);
}

export async function runMonitor({dryRun = false, config = loadMonitorConfig()} = {}) {
  const repository = process.env.GITHUB_REPOSITORY || 'arduoi/rested-exp-free';
  const token = process.env.GITHUB_TOKEN || null;
  const testResult = process.env.COMPATIBILITY_TEST_RESULT || 'not-run';
  const stable = await fetchStableReleases(config.upstreamRepository);
  console.log(apiRateSummary(Boolean(token)));
  if (!stable.length) throw new Error('No stable upstream releases were returned');
  const latest = stable[0];
  const baselineTag = config.lastReviewedRelease;
  const baselineCompare = compareVersions(latest.tag_name, baselineTag);
  if (baselineCompare < 0) throw new Error(`Upstream latest ${latest.tag_name} is older than baseline ${baselineTag}`);
  const latestMetadata = await fetchReleaseMetadata(latest);
  console.log(`Latest stable release: ${latest.tag_name} (${formatDate(latest.published_at)})`);
  console.log(`Last reviewed release: ${baselineTag}`);
  console.log(`Synthetic compatibility tests: ${testResult}`);
  console.log(`Public guide revision: ${latestMetadata?.guideRevision ?? 'not published separately'}`);

  if (!latestMetadata) {
    report(`Classification: ${FINDINGS.INSUFFICIENT}. Public release metadata for ${latest.tag_name} was unavailable.`);
    return {classification: FINDINGS.INSUFFICIENT, latest: latest.tag_name, pending: 0, issues: [], incomplete: true};
  }

  const pending = releasesAfterBaseline(stable, baselineTag);
  if (!pending.length) {
    if (testResult !== 'success') {
      report(`Classification: ${FINDINGS.INSUFFICIENT}. The synthetic compatibility suite did not pass.`);
      return {classification: FINDINGS.INSUFFICIENT, latest: latest.tag_name, pending: 0, issues: [], incomplete: true};
    }
    const newlyPublishedRevision = latestMetadata?.guideRevision != null &&
      latestMetadata?.guideRevision !== config.lastReviewedGuideRevision;
    if (!newlyPublishedRevision) {
      report(`Classification: ${FINDINGS.NONE}. No stable release is newer than ${baselineTag}.`);
      return {classification: FINDINGS.NONE, latest: latest.tag_name, pending: 0, issues: []};
    }
    const marker = issueMarker(latest.tag_name);
    const body = issueBody({
      repository: config.upstreamRepository, marker, baselineTag, previousTag: baselineTag, release: latest, comparison: null,
      classification: FINDINGS.GUIDE_CONTENT, testResult,
      previousMetadata: null, nextMetadata: latestMetadata
    });
    const issueStatus = await processIssue({
      repository, token, dryRun, marker, release: latest, body, classification: FINDINGS.GUIDE_CONTENT
    });
    report(`Classification: ${FINDINGS.GUIDE_CONTENT}; guide revision ${latestMetadata.guideRevision} differs from the reviewed value.`);
    return {classification: FINDINGS.GUIDE_CONTENT, latest: latest.tag_name, pending: 0, issues: [issueStatus], incomplete: false};
  }

  const releaseByTag = new Map(stable.map(release => [release.tag_name, release]));
  const previousRelease = releaseByTag.get(baselineTag) ?? await fetchReleaseByTag(config.upstreamRepository, baselineTag);
  let previousTag = baselineTag;
  let previousMetadata;
  try { previousMetadata = await fetchReleaseMetadata(previousRelease); }
  catch { previousMetadata = null; }
  const outcomes = [];

  for (const release of pending) {
    let comparison = null;
    let nextMetadata = null;
    try { comparison = await fetchComparison(config.upstreamRepository, previousTag, release.tag_name); }
    catch (error) { console.log(`Source comparison unavailable for ${release.tag_name}: ${error.message}`); }
    try { nextMetadata = await fetchReleaseMetadata(release); }
    catch (error) { console.log(`Release metadata unavailable for ${release.tag_name}: ${error.message}`); }
    const confirmed = config.manuallyConfirmedRegressions.includes(release.tag_name);
    const classification = classifyRelease({
      release, comparison, previousMetadata, nextMetadata, testResult, manuallyConfirmed: confirmed
    });
    const marker = issueMarker(release.tag_name);
    const body = issueBody({
      repository: config.upstreamRepository, marker, baselineTag, previousTag, release, comparison, classification, testResult, previousMetadata, nextMetadata
    });
    const issueStatus = await processIssue({repository, token, dryRun, marker, release, body, classification});
    const changedFiles = comparison?.files ?? [];
    const compatibilityPaths = changedFiles.filter(file => isCompatibilityPath(file.filename)).map(file => file.filename);
    const guidePathCount = changedFiles.filter(file => isGuideContentPath(file.filename)).length;
    const shownPaths = compatibilityPaths.slice(0, 8).join(', ');
    const remainder = compatibilityPaths.length > 8 ? `, and ${compatibilityPaths.length - 8} more` : '';
    console.log(`${release.tag_name}: ${classification}; compatibility source paths (${compatibilityPaths.length}): ${shownPaths || 'none identified'}${remainder}; upstream guide paths changed: ${guidePathCount} (path metadata only; bundled freshness unverified).`);
    outcomes.push({tag: release.tag_name, classification, issueStatus});
    previousTag = release.tag_name;
    previousMetadata = nextMetadata;
  }
  const summary = outcomes.map(item => `${item.tag}: ${item.classification}`).join('\n');
  report(summary || `Classification: ${FINDINGS.NONE}`);
  const incomplete = outcomes.some(item => item.classification === FINDINGS.INSUFFICIENT);
  if (incomplete) report('One or more release comparisons are incomplete. No issue was created for those releases; the workflow will fail visibly rather than claim compatibility.');
  return {classification: outcomes.at(-1)?.classification ?? FINDINGS.NONE, latest: latest.tag_name, pending: pending.length, issues: outcomes, incomplete};
}

async function main(args) {
  const dryRun = args.includes('--dry-run');
  const result = await runMonitor({dryRun});
  if (result.incomplete) process.exitCode = 1;
  if (result.issues.some(status => status === 'created')) console.log('Monitoring opened one or more review issues; no repository files were changed.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch(error => {
    report(`Classification: ${FINDINGS.INSUFFICIENT}. Monitor could not complete; no issue was created. ${error.message}`);
    process.stderr.write(`Upstream monitor failed: ${error.message}\n`);
    process.exitCode = 1;
  });
}
