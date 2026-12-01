import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const hash = text => createHash('sha256').update(text, 'utf8').digest('base64');

function buildMetadata() {
  const { version } = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(version)) {
    fail('package.json must contain a valid application version');
  }
  let revision = process.env.GITHUB_SHA;
  if (!revision || !/^[0-9a-f]{40}$/i.test(revision)) {
    try {
      revision = execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], {cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}).trim();
      const dirty = execFileSync('git', ['status', '--porcelain'], {cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}).trim();
      if (dirty) revision += '-dirty';
    } catch {
      revision = 'unknown';
    }
  } else {
    revision = revision.slice(0, 12);
  }
  return {version, revision};
}

function readCompatibilityMetadata() {
  const config = JSON.parse(readFileSync(resolve(root, '.github/upstream-monitor.json'), 'utf8'));
  return validateCompatibilityMetadata({
    lastManuallyVerifiedCompatibleVersion: config.lastManuallyVerifiedCompatibleVersion,
    lastManualVerificationDate: config.lastManualVerificationDate
  });
}

function validateBuildMetadata(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('Build metadata must be an object');
  if (typeof value.version !== 'string' || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(value.version)) {
    fail('Build metadata must contain a valid application version');
  }
  if (typeof value.revision !== 'string' || !/^(?:[0-9a-f]{7,40}(?:-dirty)?|unknown)$/i.test(value.revision)) {
    fail('Build metadata must contain a valid source revision');
  }
  return value;
}

export function validateCompatibilityMetadata(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('Compatibility metadata must be an object');
  if (typeof value.lastManuallyVerifiedCompatibleVersion !== 'string' ||
      !/^v?\d+\.\d+\.\d+$/.test(value.lastManuallyVerifiedCompatibleVersion)) {
    fail('Compatibility metadata must contain a verified RXPGuides version');
  }
  const date = value.lastManualVerificationDate;
  if (date !== null && date !== undefined) {
    const parsed = typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
      ? new Date(`${date}T00:00:00Z`) : null;
    if (!parsed || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
      fail('Compatibility verification date must be a valid YYYY-MM-DD date or null');
    }
  }
  return {
    lastManuallyVerifiedCompatibleVersion: value.lastManuallyVerifiedCompatibleVersion.replace(/^v/, ''),
    lastManualVerificationDate: date ?? null
  };
}

function fail(message) {
  throw new Error(message);
}

function assertDate(value, label) {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) {
    fail(`${label} must be a valid date string`);
  }
}

export function validateData(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) fail('Data must be a JSON object');
  const { bundle, meta } = data;
  if (!bundle || typeof bundle !== 'object' || Array.isArray(bundle)) fail('Data must contain a bundle object');
  if (!Number.isInteger(bundle.count) || bundle.count < 0) fail('bundle.count must be a non-negative integer');
  if (!Number.isInteger(bundle.version) || bundle.version < 0) fail('bundle.version must be a non-negative integer');
  if (!Array.isArray(bundle.blocks)) fail('bundle.blocks must be an array');
  for (const [index, block] of bundle.blocks.entries()) {
    if (!block || typeof block !== 'object' || Array.isArray(block)) fail(`bundle.blocks[${index}] must be an object`);
    if (!Number.isInteger(block.checksum) || block.checksum < 0 || block.checksum > 0xffffffff) {
      fail(`bundle.blocks[${index}].checksum must be a 32-bit unsigned integer`);
    }
    if (typeof block.data !== 'string' || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(block.data)) {
      fail(`bundle.blocks[${index}].data must be base64`);
    }
  }
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) fail('Data must contain a meta object');
  assertDate(meta.built, 'meta.built');
  if (!meta.addon || typeof meta.addon !== 'object' || Array.isArray(meta.addon)) fail('meta.addon must be an object');
  if (typeof meta.addon.version !== 'string' || !meta.addon.version) fail('meta.addon.version must be a non-empty string');
  if (meta.addon.released !== null && meta.addon.released !== undefined) assertDate(meta.addon.released, 'meta.addon.released');
  if (meta.addon.installed !== null && meta.addon.installed !== undefined) assertDate(meta.addon.installed, 'meta.addon.installed');
  return data;
}

function once(text, marker, replacement) {
  const first = text.indexOf(marker);
  if (first < 0 || text.indexOf(marker, first + marker.length) >= 0) fail(`Expected exactly one ${marker} marker`);
  return text.slice(0, first) + replacement + text.slice(first + marker.length);
}

function inlineJson(value) {
  return JSON.stringify(value)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
}

export function buildHtml(inputData, inputBuildMetadata = buildMetadata(), inputCompatibilityMetadata = readCompatibilityMetadata()) {
  const data = validateData(inputData);
  const build = validateBuildMetadata(inputBuildMetadata);
  const compatibility = validateCompatibilityMetadata(inputCompatibilityMetadata);
  let html = readFileSync(resolve(root, 'src/index.html'), 'utf8');
  const styles = readFileSync(resolve(root, 'src/styles.css'), 'utf8').trimEnd();
  let app = readFileSync(resolve(root, 'src/app.js'), 'utf8').trimEnd();
  const image1 = readFileSync(resolve(root, 'src/assets/import-step-1.webp')).toString('base64');
  const image2 = readFileSync(resolve(root, 'src/assets/import-step-2.webp')).toString('base64');
  const favicon = readFileSync(resolve(root, 'src/assets/favicon.svg')).toString('base64');

  app = `const { bundle, meta, build, compatibility } = ${inlineJson({ bundle: data.bundle, meta: data.meta, build, compatibility })};\n${app}\n`;
  const styleBody = `\n${styles}\n`;
  const scriptBody = `\n${app}`;
  html = once(html, '<!-- INLINE_STYLES -->', `<style>${styleBody}</style>`);
  html = once(html, '<!-- INLINE_SCRIPT -->', `<script>${scriptBody}</script>`);
  html = once(html, '__IMPORT_IMAGE_1__', `data:image/webp;base64,${image1}`);
  html = once(html, '__IMPORT_IMAGE_2__', `data:image/webp;base64,${image2}`);
  html = once(html, '__FAVICON__', `data:image/svg+xml;base64,${favicon}`);
  html = html.replace("'__SCRIPT_HASH__'", `'sha256-${hash(scriptBody)}'`);
  html = html.replace("'__STYLE_HASH__'", `'sha256-${hash(styleBody)}'`);
  verifyArtifact(html);
  return html;
}

export function verifyArtifact(html) {
  const styles = [...html.matchAll(/<style>([\s\S]*?)<\/style>/gi)];
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/gi)];
  if (styles.length !== 1 || scripts.length !== 1) fail('Artifact must have exactly one inline style block and one inline script block');

  const cspMatch = html.match(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"\s*\/?\s*>/i);
  if (!cspMatch) fail('Artifact is missing its Content Security Policy meta tag');
  const directives = new Map(cspMatch[1].split(';').map(part => part.trim()).filter(Boolean).map(part => {
    const [name, ...values] = part.split(/\s+/);
    return [name, values.join(' ')];
  }));
  const expected = {
    'default-src': "'none'",
    'script-src': `'sha256-${hash(scripts[0][1])}'`,
    'style-src': `'sha256-${hash(styles[0][1])}'`,
    'img-src': 'data:',
    'connect-src': "'none'",
    'form-action': "'none'",
    'base-uri': "'none'",
    'object-src': "'none'",
  };
  for (const [name, value] of Object.entries(expected)) {
    if (directives.get(name) !== value) fail(`CSP directive ${name} is missing, too broad, or has an invalid hash`);
  }
  if (/unsafe-inline|unsafe-eval/i.test(cspMatch[1])) fail('CSP must not allow unsafe-inline or unsafe-eval');
  const externalScripts = [...html.matchAll(/<script\b[^>]*>/gi)].some(match => /\bsrc\s*=/i.test(match[0]));
  const externalStylesheets = [...html.matchAll(/<link\b[^>]*>/gi)].some(match =>
    /\brel\s*=\s*["']stylesheet["']/i.test(match[0]) && /\bhref\s*=/i.test(match[0])
  );
  if (externalScripts || externalStylesheets || /__IMPORT_IMAGE_|__FAVICON__|__SCRIPT_HASH__|__STYLE_HASH__|INLINE_(?:STYLES|SCRIPT)/i.test(html)) {
    fail('Artifact contains an unresolved marker or external executable/style reference');
  }
  if (!/<img\b[^>]*\bsrc="data:image\/webp;base64,/i.test(html)) fail('Instruction images must be embedded in the artifact');
  if (!/<link\b[^>]*\brel="icon"[^>]*\bhref="data:image\/svg\+xml;base64,/i.test(html)) fail('The RXPFree favicon must be embedded in the artifact');
  if (!/<link\b[^>]*\brel="canonical"[^>]*\bhref="https:\/\/arduoi\.github\.io\/rested-exp-free\//i.test(html)) fail('Artifact is missing its canonical public URL');
  return true;
}

function parseArgs(args) {
  let dataPath;
  let outputPath = resolve(root, 'dist/index.html');
  for (let index = 0; index < args.length; index++) {
    const option = args[index];
    if (option === '--data' || option === '--out') {
      const value = args[++index];
      if (!value || value.startsWith('--')) fail(`${option} requires a path`);
      if (option === '--data') dataPath = resolve(value);
      else outputPath = resolve(value);
    } else {
      fail(`Unknown option: ${option}`);
    }
  }
  if (!dataPath) fail('No guide data is included. Supply an authorised JSON file with --data <path>.');
  if (dataPath === outputPath) fail('Output path must not overwrite the guide-data input');
  return { dataPath, outputPath };
}

function main(args) {
  const { dataPath, outputPath } = parseArgs(args);
  const data = JSON.parse(readFileSync(dataPath, 'utf8'));
  const html = buildHtml(data);
  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, html, 'utf8');
  process.stdout.write(`Built self-contained HTML: ${outputPath} (${Buffer.byteLength(html)} bytes)\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`Build failed: ${error.message}\n`);
    process.exitCode = 1;
  }
}
