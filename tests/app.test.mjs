import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const appSource = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const fixture = JSON.parse(readFileSync(new URL('./fixtures/synthetic-guide-data.json', import.meta.url), 'utf8'));

class FakeElement {
  constructor() {
    this.listeners = new Map();
    this.hidden = false;
    this.disabled = false;
    this.value = '';
    this.textContent = '';
    this.dateTime = '';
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

function makeApp({ clipboardWrite = async () => {} } = {}) {
  const ids = [
    'generate-form', 'battletag', 'generate', 'copy', 'status', 'manual-copy',
    'generated-text', 'built', 'addon', 'import-step-1', 'import-step-2',
  ];
  const elements = new Map(ids.map(id => [id, new FakeElement()]));
  elements.get('copy').hidden = true;
  elements.get('manual-copy').hidden = true;
  const navigator = { clipboard: { writeText: clipboardWrite } };
  const context = {
    document: { getElementById: id => elements.get(id) },
    navigator,
    atob,
    btoa,
    Uint8Array,
    setTimeout,
  };
  const data = JSON.stringify(fixture).replaceAll('<', '\\u003c');
  const script = `const { bundle, meta } = ${data};\n${appSource}\n;({ codec });`;
  const { codec } = vm.runInNewContext(script, context, { timeout: 2000 });
  return { elements, codec };
}

function submit(app) {
  let prevented = false;
  const promise = app.elements.get('generate-form').dispatch('submit', { preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  return promise;
}

test('codec preserves current ASCII normalization and accepted discriminator lengths', () => {
  const { codec } = makeApp();
  assert.equal(codec.normalizeTag('  PLAYER#1234  '), 'player#1234');
  assert.equal(codec.normalizeTag('Player#1234567890'), 'player#1234567890');
  assert.throws(() => codec.normalizeTag('Málaga#12345'), /full BattleTag/);
  assert.throws(() => codec.normalizeTag('Player#123'), /full BattleTag/);
});

test('synthetic fixture produces a stable import-string-shaped output', () => {
  const { codec } = makeApp();
  const first = codec.generate(fixture.bundle, 'Player#12345');
  assert.equal(first, codec.generate(fixture.bundle, 'Player#12345'));
  assert.match(first, /^1\|17:[A-Za-z0-9+/]+=*%\|40000$/);
});

test('copy handler ignores a click before generation completes', async () => {
  let writes = 0;
  const app = makeApp({ clipboardWrite: async () => { writes++; } });
  await app.elements.get('copy').dispatch('click');
  assert.equal(writes, 0);
  assert.equal(app.elements.get('manual-copy').hidden, true);
});

test('invalid input is rejected before generation', async () => {
  const app = makeApp();
  const input = app.elements.get('battletag');
  input.value = 'not a tag';
  await submit(app);
  assert.equal(input.reported, true);
  assert.equal(app.elements.get('copy').hidden, true);
  assert.equal(app.elements.get('generate').hidden, false);
  assert.equal(app.elements.get('generate').disabled, false);
});

test('clipboard failure exposes and selects a manual-copy fallback', async () => {
  const app = makeApp({ clipboardWrite: async () => { throw new Error('denied'); } });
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
  const app = makeApp({ clipboardWrite: async value => { copied = value; } });
  app.elements.get('battletag').value = 'Player#12345';
  await submit(app);
  await app.elements.get('copy').dispatch('click');
  assert.match(copied, /^1\|17:/);
  assert.equal(app.elements.get('manual-copy').hidden, true);
  assert.match(app.elements.get('status').textContent, /^Copied!/);
});

test('editing the BattleTag clears generated and fallback content', async () => {
  const app = makeApp({ clipboardWrite: async () => { throw new Error('denied'); } });
  app.elements.get('battletag').value = 'Player#12345';
  await submit(app);
  await app.elements.get('copy').dispatch('click');
  app.elements.get('battletag').dispatch('input');
  assert.equal(app.elements.get('manual-copy').hidden, true);
  assert.equal(app.elements.get('generated-text').value, '');
  assert.equal(app.elements.get('copy').hidden, true);
  assert.equal(app.elements.get('generate').hidden, false);
});
