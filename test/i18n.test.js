const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'i18n.js'), 'utf8')
  .replace(/\r\n/g, '\n'); // Git on Windows may check files out with these
const dict = new Function(`${/const DICT = (\{[\s\S]*?\n\});/.exec(source)[1].replace(/^/, 'return ')}`)();
const translateText = new Function('DICT', 'STEPS', `${/function translateText\(text\) \{[\s\S]*?\n  \}\n/.exec(source)[0]}\nreturn translateText;`)(
  dict, { 'Check the journey': 'यात्रा जाँचें' });

test('Hindi dictionary has no empty or untranslated entries', () => {
  const entries = Object.entries(dict);
  assert.ok(entries.length > 100);
  for (const [english, hindi] of entries) {
    assert.ok(hindi && hindi.trim(), `empty translation for "${english}"`);
    assert.notEqual(hindi, english, `"${english}" is not translated`);
  }
});

test('translation keys that appear in the page markup match exactly', () => {
  const html = ['index', 'requisition', 'track-train']
    .map(name => fs.readFileSync(path.join(__dirname, '..', 'public', `${name}.html`), 'utf8')).join('\n');
  for (const key of ['Check status', 'Passenger name', 'Track train', 'Check another day', 'Paste copied WhatsApp message']) {
    assert.ok(html.includes(key) || source.includes(key), `${key} should exist in the pages`);
    assert.ok(dict[key], `${key} should be translated`);
  }
});

test('patterned dynamic text is translated with the right numbers', () => {
  assert.equal(translateText('3 passengers'), '3 यात्री');
  assert.equal(translateText('1 waitlisted'), '1 प्रतीक्षा सूची में');
  assert.equal(translateText('Step 2 of 5: Check the journey'), 'चरण 2/5: यात्रा जाँचें');
  assert.equal(translateText('Running 25 min late'), '25 मिनट देरी से चल रही है');
  assert.equal(translateText('Running 1 h 35 min late'), '1 घंटे 35 मिनट देरी से चल रही है');
  assert.equal(translateText('Arrived 2 h 25 min late'), '2 घंटे 25 मिनट देरी से पहुँची');
  assert.equal(translateText('Journey in 3 days'), 'यात्रा में 3 दिन बाकी');
  assert.equal(translateText('Platform 6'), 'प्लेटफ़ॉर्म 6');
  assert.match(translateText('The trains differ in length, so this could be about 2 coaches off.'), /2 कोच/);
});

test('station names, train names and unknown text are left untouched', () => {
  assert.equal(translateText('CHANDIGARH (CDG)'), null);
  assert.equal(translateText('12046 - NDLS SHATABDI'), null);
  assert.equal(translateText('   '), null);
});

test('the official requisition sheet is never translated', () => {
  assert.match(source, /\.sheet, #rows/);
  assert.match(source, /\[data-i18n-ui\]/);
});

test('requisition controls and empty saved PNR message have Hindi translations', () => {
  for (const label of ['PNR (Passenger Name Record)', 'Fetch details', 'No saved PNRs yet. You can import a backup here.']) {
    assert.match(translateText(label) || '', /[\u0900-\u097f]/, label);
  }
});

test('requisition screen labels and date validation messages have Hindi', () => {
  for (const label of ['Train number / full name', 'Journey dates', 'Originating date', 'Boarding date',
    'Originating & boarding date', 'From station', 'Originating station', 'Boarding station',
    'Originating & boarding station', 'To station (code / full name)', 'No. of berths',
    'Travel class (code / full name)', 'This journey date has already passed.', 'The originating date has already passed.',
    'The boarding date cannot be before the originating date.', 'Enter the date as DD-MM-YYYY.',
    'Enter a valid date.', 'From PNR', 'Edited', 'Undo']) {
    assert.match(translateText(label) || '', /[\u0900-\u097f]/, label);
  }
});

test('every message on the deadline and coach cards has a Hindi entry', () => {
  const cards = ['journey-cards.js', 'platform-guide.js', 'pickup.js', 'share-arrival.js']
    .map(name => fs.readFileSync(path.join(__dirname, '..', 'public', name), 'utf8')).join('\n');
  const messages = [...cards.matchAll(/'([A-Z][^'\n]* [^'\n]*)'|"([A-Z][^"\n]* [^"\n]*)"/g)].map(m => m[1] || m[2])
    .filter(text => !/^(Could not|Asia)/.test(text));
  assert.ok(messages.length > 30);
  messages.forEach(text => assert.ok(translateText(text) || dict[`@${text}`], `"${text}" has no Hindi`));
});

test('the saved PNR list has Hindi', () => {
  for (const text of ['All confirmed', 'Saved', 'Check all upcoming', 'Journey date not known', 'Quota form made', 'Quota form filled', 'Status changed',
    'Confirmed in HO quota', 'In HO quota, not confirmed yet', 'HO quota: 1 of 2 confirmed', 'Stop (2 of 5)', 'Past journeys (3)', 'Today', 'Tomorrow',
    'Checked 1 PNR. No changes.', 'Checked 5 PNRs. 2 changed. 1 could not be checked. Too many lookups: wait a minute, then check again.']) {
    assert.ok(translateText(text), `"${text}" has no Hindi`);
  }
});

test('the used-up reading message has Hindi', () => {
  assert.ok(translateText('Online reading has reached its limit for today. Type the PNR from your picture.'));
});

test('First AC compartments are translated', () => {
  assert.equal(translateText('Coupe E (2 berths)'), 'कूपे E (2 बर्थ)');
  assert.match(translateText('Compartment B: coupe (2 berths) in newer coaches, cabin (4 berths) in older ones'), /नए कोच में कूपे \(2 बर्थ\), पुराने कोच में केबिन \(4 बर्थ\)/);
});

test('notes about a new PNR are translated', () => {
  assert.equal(translateText('2 passengers were moved to a new PNR'), '2 यात्रियों को नए PNR में भेजा गया');
  assert.equal(translateText('Class: SL (was 3A)'), 'श्रेणी: SL (पहले 3A)');
  assert.equal(translateText('Passenger 2: moved to a new PNR'), 'यात्री 2: नए PNR में भेजा गया');
  assert.equal(translateText('1 moved to a new PNR'), '1 नए PNR में');
  assert.equal(translateText('New PNR 2345678901'), 'नया PNR 2345678901');
  assert.equal(translateText('Class SL'), 'श्रेणी SL');
});

test('what happened to a shared ticket is told in Hindi', () => {
  assert.equal(translateText('PNR 2101234567 was found and its status is below.'), 'PNR 2101234567 मिल गया, उसकी स्थिति नीचे है।');
  assert.match(translateText('PNR 2101234567 selected and the form is filled below. Check every field.'), /^PNR 2101234567 चुना गया और फ़ॉर्म/);
  assert.equal(translateText('3 files received'), '3 फ़ाइलें मिलीं');
});

test('the ticket summary and the tracking page have Hindi', () => {
  for (const text of ['Your ticket is confirmed. The chart is not prepared yet, so status can still change.',
    'All 2 passengers are confirmed. The chart is prepared, so changes are unlikely. Check again before you board.',
    '1 of 4 passengers confirmed; 1 is RAC (you may travel, berth not yet assigned); 2 are waitlisted (best position 4); 1 is cancelled; 1 is no longer on this PNR.',
    'Passenger 1: GN quota (not HO)', 'Chart Prepared · Passenger 1: WL/33 · Passenger 2: RELD/0 (released from this PNR)',
    'Shown from a recent check (updates every 10 minutes).', 'Search a train by number or name and see where it is right now.',
    'Booking, quota, and current status for each passenger', 'PNR status loaded for BHUJ EXPRESS.', 'Confirmed.',
    '1163 km covered · 362 km to go · 1525 km total', 'Journey complete · 520 km', 'Live: 16:16 29-Dec', 'Coach position', 'Coach classes: ENG · SL',
    '7 non-stopping stations · current position here', '8 min late', '1 h 5 min late', '2 h late', 'Could not connect. Check your internet and try again.',
    'Released from this PNR, usually because the passenger was moved to a new one.']) {
    assert.match(translateText(text) || '', /[\u0900-\u097f]/, `"${text}" has no Hindi`);
  }
  assert.match(translateText('1 of 4 passengers confirmed; 2 are waitlisted (best position 4).'), /4 .*1 .*2 .*4/);
});
