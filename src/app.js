const codec = (function createCodec() {
  function normalizeTag(value) {
    const tag = value.trim();
    if (!/^[A-Za-z][A-Za-z0-9]{2,11}#[0-9]{4,10}$/.test(tag)) {
      throw new Error('Enter a full BattleTag, such as Player#12345.');
    }
    return tag.toLowerCase();
  }
  function crypt(data, tag) {
    const raw = Array.from(normalizeTag(tag).slice(-16), c => c.charCodeAt(0));
    const padding = 16 - raw.length;
    const key = Array.from({length: 16}, (_, i) => raw[(i - padding) & 15] || 0);
    for (let i = 0; i < 16; i++) {
      key[(-i) & 15] = key[(15-i) & 15] ^ key[(13-i) & 15] ^ key[(12-i) & 15] ^ key[(10-i) & 15];
    }
    const state = Array.from({length: 256}, (_, i) => i);
    let j = 0;
    for (let i = 0; i < 256; i++) {
      j = (j + state[i] + key[i & 15]) & 255;
      [state[i], state[j]] = [state[j], state[i]];
    }
    let i = 0;
    j = 0;
    return Uint8Array.from(data, value => {
      i = (i + 1) & 255;
      j = (j + state[i]) & 255;
      [state[i], state[j]] = [state[j], state[i]];
      return value ^ state[(state[i] + state[j]) & 255];
    });
  }
  function decode(text) { return Uint8Array.from(atob(text), c => c.charCodeAt(0)); }
  function encode(bytes) {
    let result = '';
    for (let i = 0; i < bytes.length; i += 8192) result += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(result);
  }
  function generate(bundle, tag) {
    normalizeTag(tag);
    return `${bundle.count}|` + bundle.blocks.map(block =>
      `${block.checksum}:${encode(crypt(decode(block.data), tag))}%`
    ).join('') + `|${bundle.version}`;
  }
  return {normalizeTag, crypt, decode, encode, generate};
})();

const form = document.getElementById('generate-form');
const input = document.getElementById('battletag');
const generateButton = document.getElementById('generate');
const copyButton = document.getElementById('copy');
const status = document.getElementById('status');
const manualCopy = document.getElementById('manual-copy');
const generatedText = document.getElementById('generated-text');
const fmt = (iso, opts) => new Date(iso).toLocaleString(undefined, opts);
const dateTime = {dateStyle: 'medium', timeStyle: 'short'};

const built = document.getElementById('built');
built.dateTime = meta.built;
built.textContent = fmt(meta.built, dateTime);
document.getElementById('addon').textContent = [
  meta.addon.version,
  meta.addon.released && `released ${fmt(meta.addon.released + 'T00:00:00Z', {dateStyle: 'medium', timeZone: 'UTC'})}`,
  meta.addon.installed && `installed ${fmt(meta.addon.installed, dateTime)}`
].filter(Boolean).join(' · ');

let text = null;
function reset() {
  text = null;
  generatedText.value = '';
  manualCopy.hidden = true;
  copyButton.hidden = true;
  generateButton.hidden = false;
}

input.addEventListener('input', () => {
  input.setCustomValidity('');
  status.textContent = '';
  reset();
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  try { codec.normalizeTag(input.value); }
  catch (error) {
    input.setCustomValidity(error.message);
    input.reportValidity();
    return;
  }

  generateButton.disabled = true;
  status.textContent = 'Building your guide string on this device…';
  await new Promise(resolve => setTimeout(resolve, 30));
  try {
    text = codec.generate(bundle, input.value);
    generateButton.hidden = true;
    copyButton.hidden = false;
    copyButton.focus();
    status.textContent = 'Ready — built on your device, nothing uploaded.';
  } catch {
    status.textContent = 'Could not create the guide string. Please try again.';
  } finally {
    generateButton.disabled = false;
  }
});

copyButton.addEventListener('click', async () => {
  if (text === null) return;
  try {
    await navigator.clipboard.writeText(text);
    status.textContent = 'Copied! In game, open RXPGuides → Import and paste with Ctrl+V.';
  } catch {
    generatedText.value = text;
    manualCopy.hidden = false;
    generatedText.focus();
    generatedText.select();
    status.textContent = 'Clipboard unavailable. The string is selected below; copy it with Ctrl+C or ⌘C.';
  }
});
