import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const appSource = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const htmlSource = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');
const fixture = JSON.parse(readFileSync(new URL('./fixtures/synthetic-guide-data.json', import.meta.url), 'utf8'));
const elementIds = [...htmlSource.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);

class FakeElement {
  constructor() {
    this.listeners = new Map();
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.value = '';
    this.textContent = '';
    this.dateTime = '';
    this.placeholder = '';
    this.alt = '';
    this.content = '';
    this.customValidity = '';
    this.focused = false;
    this.selected = false;
  }
  addEventListener(type, callback) { this.listeners.set(type, callback); }
  dispatch(type, event = {}) { return this.listeners.get(type)?.(event); }
  setCustomValidity(message) { this.customValidity = message; }
  reportValidity() { this.reported = true; }
  focus() { this.focused = true; }
  select() { this.selected = true; }
}

class FakeStorage {
  constructor(initial = {}) { this.values = new Map(Object.entries(initial)); }
  getItem(key) { return this.values.get(key) ?? null; }
  setItem(key, value) { this.values.set(key, String(value)); }
  removeItem(key) { this.values.delete(key); }
}

class FakeMediaQuery {
  constructor(matches) { this.matches = matches; this.listeners = []; }
  addEventListener(type, listener) { if (type === 'change') this.listeners.push(listener); }
  addListener(listener) { this.listeners.push(listener); }
  change(matches) {
    this.matches = matches;
    for (const listener of this.listeners) listener({matches});
  }
}

function makeApp({
  clipboardWrite = async () => {}, storage = new FakeStorage(), storageUnavailable = false,
  language = 'en-US', languages = [language], systemDark = false, share
} = {}) {
  const elements = new Map(elementIds.map(id => [id, new FakeElement()]));
  elements.get('copy').hidden = true;
  elements.get('manual-copy').hidden = true;
  elements.get('result-summary').hidden = true;
  elements.get('clear-saved').hidden = true;
  elements.get('share-fallback').hidden = true;
  const document = {
    documentElement: {lang: 'en', dataset: {}},
    getElementById: id => elements.get(id),
    querySelector: selector => selector === 'link[rel="canonical"]'
      ? {href: 'https://arduoi.github.io/rested-exp-free/'} : null
  };
  const navigator = {clipboard: {writeText: clipboardWrite}, languages, language};
  if (share) navigator.share = share;
  const media = new FakeMediaQuery(systemDark);
  const window = {location: {href: 'file:///saved/rxpfree.html'}, matchMedia: () => media};
  if (storageUnavailable) {
    Object.defineProperty(window, 'localStorage', {get() { throw new Error('storage denied'); }});
  } else {
    window.localStorage = storage;
  }
  let clock = 0;
  const context = {
    document, navigator, window,
    performance: {now() { return ++clock; }},
    atob, btoa, Uint8Array, setTimeout
  };
  const data = JSON.stringify({...fixture, build: {version: '0.2.0', revision: '0123456789ab'}, compatibility: {
    lastManuallyVerifiedCompatibleVersion: '4.11.40', lastManualVerificationDate: null
  }}).replaceAll('<', '\\u003c');
  const script = `const { bundle, meta, build, compatibility } = ${data};\n${appSource}\n;({codec});`;
  const {codec} = vm.runInNewContext(script, context, {timeout: 2000});
  return {elements, codec, document, storage, media, navigator};
}

function submit(app) {
  let prevented = false;
  const promise = app.elements.get('generate-form').dispatch('submit', {preventDefault() { prevented = true; }});
  assert.equal(prevented, true);
  return promise;
}

test('codec preserves accepted ASCII BattleTag lengths and rejects malformed input', () => {
  const {codec} = makeApp();
  assert.equal(codec.normalizeTag('  PLAYER#1234  '), 'player#1234');
  assert.equal(codec.normalizeTag('Player#1234567890'), 'player#1234567890');
  assert.throws(() => codec.normalizeTag('Málaga#12345'), /invalid-battletag/);
  assert.throws(() => codec.normalizeTag('Player#123'), /invalid-battletag/);
});

test('synthetic fixture produces a stable import-string-shaped output', () => {
  const {codec} = makeApp();
  const first = codec.generate(fixture.bundle, 'Player#12345');
  assert.equal(first, codec.generate(fixture.bundle, 'Player#12345'));
  assert.match(first, /^1\|17:[A-Za-z0-9+/]+=*%\|40000$/);
});

test('first visit follows the browser language and system theme without writing defaults', () => {
  const app = makeApp({languages: ['fr-FR', 'ro-RO'], language: 'fr-FR', systemDark: true});
  assert.equal(app.document.documentElement.lang, 'ro');
  assert.equal(app.elements.get('ui-language').value, 'ro');
  assert.equal(app.elements.get('theme-selector').value, 'system');
  assert.equal(app.document.documentElement.dataset.theme, 'dark');
  assert.equal(app.storage.values.size, 0);
});

test('English is the first-visit language fallback when no supported locale is preferred', () => {
  const app = makeApp({languages: ['fr-FR'], language: 'fr-FR'});
  assert.equal(app.document.documentElement.lang, 'en');
  assert.equal(app.elements.get('generate').textContent, 'Generate guide string');
});

test('explicit language and theme preferences persist and System follows OS changes', () => {
  const storage = new FakeStorage();
  const app = makeApp({storage, language: 'en-US', systemDark: true});
  app.elements.get('ui-language').value = 'ro';
  app.elements.get('ui-language').dispatch('change');
  app.elements.get('theme-selector').value = 'light';
  app.elements.get('theme-selector').dispatch('change');
  assert.equal(storage.getItem('rxpfree.language'), 'ro');
  assert.equal(storage.getItem('rxpfree.theme'), 'light');
  assert.equal(app.document.documentElement.dataset.theme, 'light');

  const restored = makeApp({storage, language: 'en-US', systemDark: true});
  assert.equal(restored.document.documentElement.lang, 'ro');
  assert.equal(restored.elements.get('theme-selector').value, 'light');
  assert.equal(restored.document.documentElement.dataset.theme, 'light');
  restored.elements.get('theme-selector').value = 'system';
  restored.elements.get('theme-selector').dispatch('change');
  assert.equal(storage.getItem('rxpfree.theme'), 'system');
  assert.equal(restored.document.documentElement.dataset.theme, 'dark');
  restored.media.change(false);
  assert.equal(restored.document.documentElement.dataset.theme, 'light');
});

test('no BattleTag is stored unless remembering is explicitly enabled', async () => {
  const app = makeApp();
  const remember = app.elements.get('remember-tag');
  assert.equal(remember.checked, false);
  app.elements.get('battletag').value = 'Player#12345';
  await submit(app);
  assert.equal(app.storage.getItem('rxpfree.remembered-battletag'), null);
  assert.match(app.elements.get('status').textContent, /^Ready — built on your device/);
});

test('opt-in remembers the tag and provides a working clear action', async () => {
  const storage = new FakeStorage();
  const app = makeApp({storage});
  const input = app.elements.get('battletag');
  const remember = app.elements.get('remember-tag');
  input.value = 'Player#12345';
  remember.checked = true;
  remember.dispatch('change');
  await submit(app);
  assert.equal(storage.getItem('rxpfree.remembered-battletag'), 'Player#12345');
  assert.equal(app.elements.get('clear-saved').hidden, false);
  assert.match(app.elements.get('status').textContent, /saved on this device only/);

  const restored = makeApp({storage});
  assert.equal(restored.elements.get('battletag').value, 'Player#12345');
  assert.equal(restored.elements.get('remember-tag').checked, true);
  assert.equal(restored.elements.get('clear-saved').hidden, false);
  await restored.elements.get('clear-saved').dispatch('click');
  assert.equal(storage.getItem('rxpfree.remembered-battletag'), null);
  assert.equal(restored.elements.get('battletag').value, '');
  assert.equal(restored.elements.get('remember-tag').checked, false);
  assert.equal(restored.elements.get('clear-saved').hidden, true);
  assert.match(restored.elements.get('status').textContent, /removed from this device/);
});

test('unavailable localStorage does not prevent generation or session theme/language changes', async () => {
  const app = makeApp({storageUnavailable: true, languages: ['en-US'], systemDark: false});
  assert.equal(app.elements.get('remember-tag').disabled, true);
  assert.match(app.elements.get('remember-hint').textContent, /storage is unavailable/);
  app.elements.get('ui-language').value = 'de';
  app.elements.get('ui-language').dispatch('change');
  app.elements.get('theme-selector').value = 'dark';
  app.elements.get('theme-selector').dispatch('change');
  assert.equal(app.document.documentElement.lang, 'de');
  assert.equal(app.document.documentElement.dataset.theme, 'dark');
  assert.match(app.elements.get('preferences-hint').textContent, /nicht verfügbar/);
  app.elements.get('battletag').value = 'Player#12345';
  await submit(app);
  assert.match(app.elements.get('status').textContent, /^Fertig —/);
  assert.equal(app.elements.get('result-summary').hidden, false);
});

test('a denied localStorage write leaves the generated result usable', async () => {
  const storage = {
    getItem() { return null; },
    setItem() { throw new Error('quota denied'); },
    removeItem() { throw new Error('storage denied'); }
  };
  const app = makeApp({storage});
  app.elements.get('battletag').value = 'Player#12345';
  app.elements.get('remember-tag').checked = true;
  await submit(app);
  assert.equal(app.elements.get('result-summary').hidden, false);
  assert.equal(app.elements.get('copy').hidden, false);
  assert.equal(app.elements.get('remember-tag').disabled, true);
  assert.match(app.elements.get('status').textContent, /BattleTag was not saved/);
});

test('result summary reports guide count, output size and processing duration without echoing the BattleTag', async () => {
  const app = makeApp();
  const tag = 'Player#12345';
  app.elements.get('battletag').value = tag;
  await submit(app);
  assert.equal(app.elements.get('result-summary').hidden, false);
  assert.equal(app.elements.get('stat-guides').textContent, String(fixture.bundle.count));
  assert.match(app.elements.get('stat-size').textContent, /(?:B|KiB)$/);
  assert.match(app.elements.get('stat-duration').textContent, /ms$/);
  assert.equal(app.elements.get('stat-size').textContent.includes(tag), false);
});

test('UI language can be changed among English, Romanian and German', () => {
  const app = makeApp();
  const selector = app.elements.get('ui-language');
  for (const [language, button, label] of [
    ['en', 'Generate guide string', 'Application version'],
    ['ro', 'Generează șirul de ghid', 'Versiunea aplicației'],
    ['de', 'Guide-String erstellen', 'Anwendungsversion']
  ]) {
    selector.value = language;
    selector.dispatch('change');
    assert.equal(app.document.documentElement.lang, language);
    assert.equal(app.elements.get('generate').textContent, button);
    assert.equal(app.elements.get('application-label').textContent, label);
  }
});

test('troubleshooting guidance is localized and discourages sharing private import data', () => {
  const app = makeApp();
  const selector = app.elements.get('ui-language');
  for (const [language, heading, question] of [
    ['en', 'FAQ & troubleshooting', 'What if the import fails in game?'],
    ['ro', 'Întrebări frecvente și depanare', 'Ce fac dacă importul nu a funcționat în joc?'],
    ['de', 'FAQ & Fehlerbehebung', 'Was kann ich tun, wenn der Import im Spiel fehlschlägt?']
  ]) {
    selector.value = language;
    selector.dispatch('change');
    assert.equal(app.elements.get('faq-title').textContent, heading);
    assert.equal(app.elements.get('faq-import-question').textContent, question);
    assert.match(app.elements.get('faq-import-answer').textContent, /BattleTag/i);
  }
});

test('footer distinguishes application, bundled addon, data revision and manual compatibility metadata', () => {
  const app = makeApp();
  assert.equal(app.elements.get('application-label').textContent, 'Application version');
  assert.equal(app.elements.get('application').textContent, 'v0.2.0');
  assert.equal(app.elements.get('addon-label').textContent, 'Bundled addon version');
  assert.match(app.elements.get('addon').textContent, /^synthetic-fixture/);
  assert.equal(app.elements.get('data-revision').textContent, '40000');
  assert.equal(app.elements.get('verified-compatible-version').textContent, '4.11.40');
  assert.equal(app.elements.get('compatibility-verification-date').textContent, 'Not recorded');
});

test('native website sharing uses the canonical URL', async () => {
  let shared;
  const app = makeApp({share: async data => { shared = data; }});
  await app.elements.get('share-site').dispatch('click');
  assert.equal(shared.url, 'https://arduoi.github.io/rested-exp-free/');
  assert.match(shared.title, /RXPFree/);
  assert.match(app.elements.get('status').textContent, /was shared/);
});

test('sharing falls back to copying the canonical URL', async () => {
  let copied = '';
  const app = makeApp({clipboardWrite: async value => { copied = value; }});
  await app.elements.get('share-site').dispatch('click');
  assert.equal(copied, 'https://arduoi.github.io/rested-exp-free/');
  assert.match(app.elements.get('status').textContent, /link copied/i);
});

test('sharing selects a manual URL when native share and clipboard are unavailable', async () => {
  const app = makeApp({clipboardWrite: async () => { throw new Error('denied'); }});
  await app.elements.get('share-site').dispatch('click');
  assert.equal(app.elements.get('share-fallback').hidden, false);
  assert.equal(app.elements.get('share-url').value, 'https://arduoi.github.io/rested-exp-free/');
  assert.equal(app.elements.get('share-url').focused, true);
  assert.equal(app.elements.get('share-url').selected, true);
  assert.match(app.elements.get('status').textContent, /Select and copy/);
});

test('application UI does not assign untrusted strings through innerHTML', () => {
  assert.doesNotMatch(appSource, /\.innerHTML\s*=/);
});

test('copy handler ignores a click before generation completes', async () => {
  let writes = 0;
  const app = makeApp({clipboardWrite: async () => { writes++; }});
  await app.elements.get('copy').dispatch('click');
  assert.equal(writes, 0);
  assert.equal(app.elements.get('manual-copy').hidden, true);
});

test('invalid input is rejected before generation with a localized browser validity message', async () => {
  const app = makeApp();
  const input = app.elements.get('battletag');
  input.value = 'not a tag';
  await submit(app);
  assert.equal(input.reported, true);
  assert.match(input.customValidity, /full BattleTag/);
  assert.equal(app.elements.get('copy').hidden, true);
  assert.equal(app.elements.get('generate').hidden, false);
  assert.equal(app.elements.get('generate').disabled, false);
});

test('clipboard failure exposes and selects a manual-copy fallback', async () => {
  const app = makeApp({clipboardWrite: async () => { throw new Error('denied'); }});
  app.elements.get('battletag').value = 'Player#12345';
  await submit(app);
  await app.elements.get('copy').dispatch('click');
  const manualCopy = app.elements.get('manual-copy');
  const generatedText = app.elements.get('generated-text');
  assert.equal(manualCopy.hidden, false);
  assert.match(generatedText.value, /^1\|17:/);
  assert.equal(generatedText.focused, true);
  assert.equal(generatedText.selected, true);
  assert.match(app.elements.get('status').textContent, /copy it with Ctrl\+C/);
});

test('successful clipboard write reports completion without showing fallback text', async () => {
  let copied = '';
  const app = makeApp({clipboardWrite: async value => { copied = value; }});
  app.elements.get('battletag').value = 'Player#12345';
  await submit(app);
  await app.elements.get('copy').dispatch('click');
  assert.match(copied, /^1\|17:/);
  assert.equal(app.elements.get('manual-copy').hidden, true);
  assert.match(app.elements.get('status').textContent, /^Copied\./);
});

test('editing the BattleTag clears generated content and any remembered value', async () => {
  const storage = new FakeStorage();
  const app = makeApp({storage});
  const input = app.elements.get('battletag');
  input.value = 'Player#12345';
  app.elements.get('remember-tag').checked = true;
  await submit(app);
  assert.equal(storage.getItem('rxpfree.remembered-battletag'), 'Player#12345');
  await app.elements.get('copy').dispatch('click');
  input.value = 'Player#54321';
  input.dispatch('input');
  assert.equal(storage.getItem('rxpfree.remembered-battletag'), null);
  assert.equal(app.elements.get('result-summary').hidden, true);
  assert.equal(app.elements.get('manual-copy').hidden, true);
  assert.equal(app.elements.get('generated-text').value, '');
  assert.equal(app.elements.get('copy').hidden, true);
  assert.equal(app.elements.get('generate').hidden, false);
});
