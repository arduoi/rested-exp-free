const codec = (function createCodec() {
  function normalizeTag(value) {
    const tag = value.trim();
    if (!/^[A-Za-z][A-Za-z0-9]{2,11}#[0-9]{4,10}$/.test(tag)) {
      throw new Error('invalid-battletag');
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
    const output = new Uint8Array(data.length);
    for (let n = 0; n < data.length; n++) {
      i = (i + 1) & 255;
      j = (j + state[i]) & 255;
      [state[i], state[j]] = [state[j], state[i]];
      output[n] = data[n] ^ state[(state[i] + state[j]) & 255];
    }
    return output;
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
const rememberToggle = document.getElementById('remember-tag');
const rememberHint = document.getElementById('remember-hint');
const clearSavedButton = document.getElementById('clear-saved');
const resultSummary = document.getElementById('result-summary');
const uiLanguage = document.getElementById('ui-language');
const built = document.getElementById('built');
const STORAGE_KEY = 'rxpfree.remembered-battletag';

const translations = {
  en: {
    languageLabel: 'Language', badge: 'Ready for your next adventure',
    titleGuide: 'Your guide.', titleTag: 'Your BattleTag.',
    intro: 'Paste your BattleTag to create your RXPGuides import string, then copy it and paste it in game. The string is built right here on this page — nothing is sent anywhere.',
    localTitle: 'Runs 100% in your browser',
    privacyTagLead: 'Your BattleTag stays on this device.', privacyTagRest: 'It is never uploaded; saving it locally is optional and off by default.',
    privacyDataLead: 'No server, no tracking.', privacyDataRest: 'All guide data is embedded in this page; it makes no network requests.',
    privacyOfflineLead: 'Works offline.', privacyOfflineRest: 'Save this self-contained page and it still works without an internet connection.',
    battletagLabel: 'BattleTag', placeholder: 'Player#12345',
    hint: 'Include the # and numbers. You can paste directly from Battle.net.',
    rememberLabel: 'Remember my BattleTag on this device',
    rememberHint: 'Off by default. When enabled, the BattleTag is saved only in this browser after generation.',
    rememberOptInHint: 'The BattleTag will be saved in this browser after you generate the string.',
    storageUnavailable: 'Browser storage is unavailable here; the BattleTag will not be saved.',
    clearSaved: 'Forget saved BattleTag', generate: 'Generate guide string', building: 'Building your guide string on this device…',
    copy: 'Press to copy to clipboard', initialStatus: 'Enter your BattleTag and generate your guide string.',
    invalidTag: 'Enter a full BattleTag, such as Player#12345.',
    ready: 'Ready — built on your device; nothing was uploaded.',
    readyRemembered: 'Ready — your BattleTag was saved on this device only.',
    readyNotRemembered: 'Ready — browser storage is unavailable; your BattleTag was not saved.',
    creationFailed: 'Could not create the guide string. Please try again.',
    copied: 'Copied. In game, open RXPGuides → Import and paste with Ctrl+V.',
    clipboardFallback: 'Clipboard unavailable. The string is selected below; copy it with Ctrl+C or ⌘C.',
    manualCopyLabel: 'Select and copy the guide string', manualCopyHint: 'Use Ctrl+C, or ⌘C on a Mac.',
    whereSummary: 'Where to put this?', whereStep1: 'In game, open the RXPGuides menu and choose',
    whereStep2: 'Click the text field, paste with', whereStep2b: 'then click',
    importGuide: 'Import guide', importButton: 'Import',
    applicationLabel: 'Application', buildLabel: 'Build source', addonLabel: 'RXPGuides',
    revisionLabel: 'Data revision', builtLabel: 'Guide data prepared', buildUnknown: 'unavailable',
    released: 'released', installed: 'installed',
    resultTitle: 'Result summary', statGuides: 'Guides', statSize: 'Output size', statDuration: 'Processing time',
    bytes: 'B', kibibytes: 'KiB', milliseconds: 'ms',
    storageCleared: 'The saved BattleTag was removed from this device.',
    storageClearFailed: 'The saved BattleTag could not be cleared from browser storage.'
  },
  ro: {
    languageLabel: 'Limba', badge: 'Pregătit pentru următoarea aventură',
    titleGuide: 'Ghidul tău.', titleTag: 'BattleTag-ul tău.',
    intro: 'Introdu BattleTag-ul pentru a crea șirul de import RXPGuides, apoi copiază-l și lipește-l în joc. Șirul este creat pe această pagină; nu a fost trimis nicăieri.',
    localTitle: 'Rulează 100% în browserul tău',
    privacyTagLead: 'BattleTag-ul rămâne pe acest dispozitiv.', privacyTagRest: 'Nu a fost încărcat nicăieri; salvarea locală este opțională și dezactivată implicit.',
    privacyDataLead: 'Fără server și fără urmărire.', privacyDataRest: 'Toate datele ghidurilor sunt incluse în pagină; nu a fost făcută nicio solicitare de rețea.',
    privacyOfflineLead: 'Funcționează offline.', privacyOfflineRest: 'Salvează această pagină autonomă; a funcționat și fără conexiune la internet.',
    battletagLabel: 'BattleTag', placeholder: 'Jucător#12345',
    hint: 'Include # și cifrele. Poți lipi direct din Battle.net.',
    rememberLabel: 'Ține minte BattleTag-ul pe acest dispozitiv',
    rememberHint: 'Dezactivat implicit. Când este activat, BattleTag-ul este salvat doar în acest browser după generare.',
    rememberOptInHint: 'BattleTag-ul va fi salvat în acest browser după ce ai generat șirul.',
    storageUnavailable: 'Stocarea browserului nu a fost disponibilă aici; BattleTag-ul nu va fi salvat.',
    clearSaved: 'Șterge BattleTag-ul salvat', generate: 'Generează șirul de ghid', building: 'Șirul de ghid este creat pe acest dispozitiv…',
    copy: 'Apasă pentru a copia în clipboard', initialStatus: 'Introdu BattleTag-ul și generează șirul de ghid.',
    invalidTag: 'Introdu un BattleTag complet, de exemplu Player#12345.',
    ready: 'Gata — șirul a fost creat pe dispozitivul tău; nimic nu a fost încărcat.',
    readyRemembered: 'Gata — BattleTag-ul a fost salvat doar pe acest dispozitiv.',
    readyNotRemembered: 'Gata — stocarea browserului nu a fost disponibilă; BattleTag-ul nu a fost salvat.',
    creationFailed: 'Șirul de ghid nu a putut fi creat. Încearcă din nou.',
    copied: 'Copiat. În joc, deschide RXPGuides → Import și lipește cu Ctrl+V.',
    clipboardFallback: 'Clipboardul nu a fost disponibil. Șirul a fost selectat mai jos; copiază-l cu Ctrl+C sau ⌘C.',
    manualCopyLabel: 'Selectează și copiază șirul de ghid', manualCopyHint: 'Folosește Ctrl+C sau ⌘C pe Mac.',
    whereSummary: 'Unde îl introduc?', whereStep1: 'În joc, deschide meniul RXPGuides și alege',
    whereStep2: 'Apasă în câmpul de text, lipește cu', whereStep2b: 'apoi apasă',
    importGuide: 'Importă ghidul', importButton: 'Importă',
    applicationLabel: 'Aplicație', buildLabel: 'Sursa buildului', addonLabel: 'RXPGuides',
    revisionLabel: 'Revizia datelor', builtLabel: 'Date pregătite', buildUnknown: 'indisponibilă',
    released: 'lansat', installed: 'instalat',
    resultTitle: 'Rezumatul rezultatului', statGuides: 'Ghiduri', statSize: 'Dimensiunea rezultatului', statDuration: 'Durata procesării',
    bytes: 'B', kibibytes: 'KiB', milliseconds: 'ms',
    storageCleared: 'BattleTag-ul salvat a fost eliminat de pe acest dispozitiv.',
    storageClearFailed: 'BattleTag-ul salvat nu a putut fi șters din stocarea browserului.'
  },
  de: {
    languageLabel: 'Sprache', badge: 'Bereit für dein nächstes Abenteuer',
    titleGuide: 'Dein Guide.', titleTag: 'Dein BattleTag.',
    intro: 'Füge dein BattleTag ein, um deinen RXPGuides-Importstring zu erstellen. Kopiere ihn anschließend und füge ihn im Spiel ein. Der String wird direkt auf dieser Seite erstellt und nirgendwohin übertragen.',
    localTitle: 'Läuft vollständig in deinem Browser',
    privacyTagLead: 'Dein BattleTag bleibt auf diesem Gerät.', privacyTagRest: 'Es wird niemals hochgeladen; das lokale Speichern ist optional und standardmäßig deaktiviert.',
    privacyDataLead: 'Kein Server, kein Tracking.', privacyDataRest: 'Alle Guide-Daten sind in dieser Seite enthalten; es werden keine Netzwerkanfragen gestellt.',
    privacyOfflineLead: 'Funktioniert offline.', privacyOfflineRest: 'Speichere diese eigenständige Seite; sie funktioniert auch ohne Internetverbindung.',
    battletagLabel: 'BattleTag', placeholder: 'Spieler#12345',
    hint: 'Gib # und die Zahlen mit ein. Du kannst direkt aus Battle.net einfügen.',
    rememberLabel: 'BattleTag auf diesem Gerät speichern',
    rememberHint: 'Standardmäßig deaktiviert. Wenn aktiviert, wird das BattleTag nach der Erstellung nur in diesem Browser gespeichert.',
    rememberOptInHint: 'Das BattleTag wird nach der Erstellung in diesem Browser gespeichert.',
    storageUnavailable: 'Der Browserspeicher ist hier nicht verfügbar; das BattleTag wird nicht gespeichert.',
    clearSaved: 'Gespeichertes BattleTag löschen', generate: 'Guide-String erstellen', building: 'Guide-String wird auf diesem Gerät erstellt…',
    copy: 'Zum Kopieren in die Zwischenablage drücken', initialStatus: 'Gib dein BattleTag ein und erstelle den Guide-String.',
    invalidTag: 'Gib ein vollständiges BattleTag ein, zum Beispiel Player#12345.',
    ready: 'Fertig — auf diesem Gerät erstellt; nichts wurde hochgeladen.',
    readyRemembered: 'Fertig — dein BattleTag wurde nur auf diesem Gerät gespeichert.',
    readyNotRemembered: 'Fertig — der Browserspeicher war nicht verfügbar; dein BattleTag wurde nicht gespeichert.',
    creationFailed: 'Der Guide-String konnte nicht erstellt werden. Bitte versuche es erneut.',
    copied: 'Kopiert. Öffne im Spiel RXPGuides → Import und füge den String mit Strg+V ein.',
    clipboardFallback: 'Die Zwischenablage ist nicht verfügbar. Der String ist unten markiert; kopiere ihn mit Strg+C oder ⌘C.',
    manualCopyLabel: 'Guide-String auswählen und kopieren', manualCopyHint: 'Verwende Strg+C oder auf dem Mac ⌘C.',
    whereSummary: 'Wohin damit?', whereStep1: 'Öffne im Spiel das RXPGuides-Menü und wähle',
    whereStep2: 'Klicke auf das Textfeld und füge den String mit', whereStep2b: 'ein. Klicke anschließend auf',
    importGuide: 'Guide importieren', importButton: 'Importieren',
    applicationLabel: 'Anwendung', buildLabel: 'Build-Quelle', addonLabel: 'RXPGuides',
    revisionLabel: 'Datenrevision', builtLabel: 'Guide-Daten erstellt', buildUnknown: 'nicht verfügbar',
    released: 'veröffentlicht', installed: 'installiert',
    resultTitle: 'Ergebnisübersicht', statGuides: 'Guides', statSize: 'Ausgabegröße', statDuration: 'Verarbeitungszeit',
    bytes: 'B', kibibytes: 'KiB', milliseconds: 'ms',
    storageCleared: 'Das gespeicherte BattleTag wurde von diesem Gerät entfernt.',
    storageClearFailed: 'Das gespeicherte BattleTag konnte nicht aus dem Browserspeicher gelöscht werden.'
  }
};

const staticText = {
  'language-label': 'languageLabel', badge: 'badge', 'title-guide': 'titleGuide', 'title-tag': 'titleTag',
  intro: 'intro', 'local-title-text': 'localTitle', 'privacy-tag-lead': 'privacyTagLead', 'privacy-tag-rest': 'privacyTagRest',
  'privacy-data-lead': 'privacyDataLead', 'privacy-data-rest': 'privacyDataRest', 'privacy-offline-lead': 'privacyOfflineLead',
  'privacy-offline-rest': 'privacyOfflineRest', 'battletag-label': 'battletagLabel', hint: 'hint',
  'remember-label': 'rememberLabel', 'clear-saved': 'clearSaved', generate: 'generate', copy: 'copy',
  'manual-copy-label': 'manualCopyLabel', 'manual-copy-hint': 'manualCopyHint', 'where-summary': 'whereSummary',
  'where-step-1': 'whereStep1', 'where-step-2': 'whereStep2', 'where-step-2b': 'whereStep2b',
  'import-guide-label': 'importGuide', 'import-button-label': 'importButton',
  'application-label': 'applicationLabel', 'build-label': 'buildLabel', 'addon-label': 'addonLabel',
  'revision-label': 'revisionLabel', 'built-label': 'builtLabel', 'result-title': 'resultTitle',
  'stat-guides-label': 'statGuides', 'stat-size-label': 'statSize', 'stat-duration-label': 'statDuration'
};

const localeNames = {en: 'en-GB', ro: 'ro-RO', de: 'de-DE'};
let language = 'en';
let statusKey = null;
let storageUnavailable = false;
let text = null;
let statusParams = {};

function translate(key, values = {}) {
  let value = translations[language][key] ?? translations.en[key] ?? key;
  for (const [name, replacement] of Object.entries(values)) value = value.replaceAll(`{${name}}`, replacement);
  return value;
}

function setStatus(key, values = {}) {
  statusKey = key;
  statusParams = values;
  status.textContent = key ? translate(key, values) : '';
}

function number(value, digits = 0) {
  return new Intl.NumberFormat(localeNames[language], {maximumFractionDigits: digits}).format(value);
}

function formatDate(iso, options) {
  return new Intl.DateTimeFormat(localeNames[language], options).format(new Date(iso));
}

function renderMetadata() {
  built.dateTime = meta.built;
  built.textContent = formatDate(meta.built, {dateStyle: 'medium', timeStyle: 'short'});
  document.getElementById('application').textContent = `v${build.version}`;
  document.getElementById('build').textContent = build.revision === 'unknown' ? translate('buildUnknown') : build.revision;
  document.getElementById('data-revision').textContent = String(bundle.version);
  document.getElementById('addon').textContent = [
    meta.addon.version,
    meta.addon.released && `${translate('released')} ${formatDate(`${meta.addon.released}T00:00:00Z`, {dateStyle: 'medium', timeZone: 'UTC'})}`,
    meta.addon.installed && `${translate('installed')} ${formatDate(meta.addon.installed, {dateStyle: 'medium', timeStyle: 'short'})}`
  ].filter(Boolean).join(' · ');
}

function updateRememberHint() {
  rememberHint.textContent = translate(storageUnavailable ? 'storageUnavailable' : rememberToggle.checked ? 'rememberOptInHint' : 'rememberHint');
}

function applyLanguage(selected) {
  language = translations[selected] ? selected : 'en';
  document.documentElement.lang = language;
  uiLanguage.value = language;
  for (const [id, key] of Object.entries(staticText)) {
    document.getElementById(id).textContent = translate(key);
  }
  input.placeholder = translate('placeholder');
  document.getElementById('import-step-1').alt = language === 'ro'
    ? 'Meniul RXPGuides cu opțiunea Importă ghidul selectată'
    : language === 'de' ? 'Das RXPGuides-Menü mit ausgewähltem Guide-Import' : 'The RXPGuides menu with Import guide selected';
  document.getElementById('import-step-2').alt = language === 'ro'
    ? 'Câmpul de import al ghidului și butonul Importă'
    : language === 'de' ? 'Das Guide-Importfeld und die Schaltfläche Importieren' : 'The guide import field and Import button';
  updateRememberHint();
  renderMetadata();
  if (statusKey) status.textContent = translate(statusKey, statusParams);
}

function browserStorage() {
  try { return window.localStorage; }
  catch { return null; }
}

function removeRememberedTag() {
  const storage = browserStorage();
  if (!storage) return false;
  try { storage.removeItem(STORAGE_KEY); return true; }
  catch { return false; }
}

function saveRememberedTag(tag) {
  const storage = browserStorage();
  if (!storage) return false;
  try {
    storage.setItem(STORAGE_KEY, tag);
    clearSavedButton.hidden = false;
    return true;
  } catch { return false; }
}

function initializeRememberedTag() {
  const storage = browserStorage();
  if (!storage) {
    storageUnavailable = true;
    rememberToggle.disabled = true;
    updateRememberHint();
    return;
  }
  try {
    const saved = storage.getItem(STORAGE_KEY);
    if (saved) {
      codec.normalizeTag(saved);
      input.value = saved;
      rememberToggle.checked = true;
      clearSavedButton.hidden = false;
    }
  } catch (error) {
    if (error instanceof Error && error.message === 'invalid-battletag') {
      try { storage.removeItem(STORAGE_KEY); }
      catch {
        storageUnavailable = true;
        rememberToggle.disabled = true;
      }
    } else {
      storageUnavailable = true;
      rememberToggle.disabled = true;
    }
  }
  updateRememberHint();
}

function reset() {
  text = null;
  generatedText.value = '';
  manualCopy.hidden = true;
  copyButton.hidden = true;
  generateButton.hidden = false;
  resultSummary.hidden = true;
  document.getElementById('stat-guides').textContent = '';
  document.getElementById('stat-size').textContent = '';
  document.getElementById('stat-duration').textContent = '';
}

function formatSize(bytes) {
  if (bytes < 1024) return `${number(bytes)} ${translate('bytes')}`;
  return `${number(bytes / 1024, 2)} ${translate('kibibytes')}`;
}

input.addEventListener('input', () => {
  if (rememberToggle.checked) {
    const removed = removeRememberedTag();
    clearSavedButton.hidden = removed;
    if (!removed) {
      storageUnavailable = true;
      rememberToggle.disabled = true;
      rememberToggle.checked = false;
    }
  }
  input.setCustomValidity('');
  setStatus(null);
  reset();
  updateRememberHint();
});

uiLanguage.addEventListener('change', () => applyLanguage(uiLanguage.value));

rememberToggle.addEventListener('change', () => {
  if (rememberToggle.checked) {
    updateRememberHint();
    return;
  }
  const removed = removeRememberedTag();
  clearSavedButton.hidden = removed;
  if (!removed) {
    storageUnavailable = true;
    rememberToggle.disabled = true;
    setStatus('storageClearFailed');
  }
  updateRememberHint();
});

clearSavedButton.addEventListener('click', () => {
  rememberToggle.checked = false;
  const removed = removeRememberedTag();
  if (removed) {
    input.value = '';
    clearSavedButton.hidden = true;
    input.setCustomValidity('');
    reset();
    setStatus('storageCleared');
  } else {
    storageUnavailable = true;
    rememberToggle.disabled = true;
    setStatus('storageClearFailed');
  }
  updateRememberHint();
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  try { codec.normalizeTag(input.value); }
  catch {
    input.setCustomValidity(translate('invalidTag'));
    input.reportValidity();
    return;
  }

  generateButton.disabled = true;
  setStatus('building');
  await new Promise(resolve => setTimeout(resolve, 30));
  try {
    const started = performance.now();
    text = codec.generate(bundle, input.value);
    const duration = performance.now() - started;
    generateButton.hidden = true;
    copyButton.hidden = false;
    resultSummary.hidden = false;
    document.getElementById('stat-guides').textContent = number(bundle.count);
    document.getElementById('stat-size').textContent = formatSize(text.length);
    document.getElementById('stat-duration').textContent = `${number(duration, 1)} ${translate('milliseconds')}`;
    copyButton.focus();
    if (rememberToggle.checked) {
      if (saveRememberedTag(input.value.trim())) setStatus('readyRemembered');
      else {
        storageUnavailable = true;
        rememberToggle.disabled = true;
        rememberToggle.checked = false;
        setStatus('readyNotRemembered');
      }
    } else {
      setStatus('ready');
    }
    updateRememberHint();
  } catch {
    setStatus('creationFailed');
  } finally {
    generateButton.disabled = false;
  }
});

copyButton.addEventListener('click', async () => {
  if (text === null) return;
  try {
    await navigator.clipboard.writeText(text);
    setStatus('copied');
  } catch {
    generatedText.value = text;
    manualCopy.hidden = false;
    generatedText.focus();
    generatedText.select();
    setStatus('clipboardFallback');
  }
});

const languagePreference = (navigator.languages || [navigator.language || 'en'])
  .map(value => value.slice(0, 2).toLowerCase())
  .find(value => Object.hasOwn(translations, value)) || 'en';
applyLanguage(languagePreference);
setStatus('initialStatus');
initializeRememberedTag();
