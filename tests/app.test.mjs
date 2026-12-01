import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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

function makeApp({clipboardWrite = async () => {}, storage = new FakeStorage(), storageUnavailable = false, language = 'en-US'} = {}) {
  const elements = new Map(elementIds.map(id => [id, new FakeElement()]));
  elements.get('copy').hidden = true;
  elements.get('manual-copy').hidden = true;
  elements.get('result-summary').hidden = true;
  elements.get('clear-saved').hidden = true;
  const document = {documentElement: {lang: 'en'}, getElementById: id => elements.get(id)};
  const navigator = {clipboard: {writeText: clipboardWrite}, languages: [language], language};
  const window = {};
  if (storageUnavailable) {
    Object.defineProperty(window, 'localStorage', {get() { throw new Error('storage denied'); }});
  } else {
    window.localStorage = storage;
  }
  let clock = 0;
  const context = {
    document,
    navigator,
    window,
    performance: {now() { return ++clock; }},
    atob,
    btoa,
    Uint8Array,
    setTimeout,
  };
  const data = JSON.stringify({...fixture, build: {version: '0.1.0', revision: '0123456789ab'}}).replaceAll('<', '\\u003c');
  const script = `const { bundle, meta, build } = ${data};\n${appSource}\n;({ codec });`;
  const { codec } = vm.runInNewContext(script, context, {timeout: 2000});
  return {elements, codec, document, storage};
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

test('no BattleTag is stored unless remembering is explicitly enabled', async () => {
  const app = makeApp();
  const remember = app.elements.get('remember-tag');
  assert.equal(remember.checked, false);
  assert.equal(app.storage.values.size, 0);
  app.elements.get('battletag').value = 'Player#12345';
  await submit(app);
  assert.equal(app.storage.values.size, 0);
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

test('unavailable localStorage does not prevent normal generation', async () => {
  const app = makeApp({storageUnavailable: true});
  assert.equal(app.elements.get('remember-tag').disabled, true);
  assert.match(app.elements.get('remember-hint').textContent, /storage is unavailable/);
  app.elements.get('battletag').value = 'Player#12345';
  await submit(app);
  assert.match(app.elements.get('status').textContent, /^Ready — built on your device/);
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

test('UI language can be changed to Romanian and updates document language and status', () => {
  const app = makeApp();
  const selector = app.elements.get('ui-language');
  selector.value = 'ro';
  selector.dispatch('change');
  assert.equal(app.document.documentElement.lang, 'ro');
  assert.equal(app.elements.get('battletag-label').textContent, 'BattleTag');
  assert.equal(app.elements.get('generate').textContent, 'Generează șirul de ghid');
  assert.match(app.elements.get('status').textContent, /^Introdu BattleTag-ul/);
  selector.value = 'de';
  selector.dispatch('change');
  assert.equal(app.document.documentElement.lang, 'de');
  assert.equal(app.elements.get('generate').textContent, 'Guide-String erstellen');
  assert.equal(app.elements.get('application-label').textContent, 'Anwendung');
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
