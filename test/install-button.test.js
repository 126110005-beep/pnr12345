const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'pwa.js'), 'utf8');

function offerInstall({ standalone = false, referrer = '' }) {
  const button = { hidden: true, addEventListener() {} };
  const handlers = {};
  const window = {
    addEventListener: (type, handler) => { handlers[type] = handler; },
    matchMedia: () => ({ matches: standalone }),
  };
  const document = { referrer, querySelector: () => null, getElementById: id => (id === 'installApp' ? button : null) };
  new Function('window', 'document', 'navigator', source)(window, document, { onLine: true });
  handlers.beforeinstallprompt({ preventDefault() {} });
  return !button.hidden;
}

test('the install button shows in a browser tab', () => {
  assert.strictEqual(offerInstall({}), true);
});

test('the install button stays hidden inside the installed app', () => {
  assert.strictEqual(offerInstall({ standalone: true }), false);
  assert.strictEqual(offerInstall({ referrer: 'android-app://app.vercel.pnr12345.twa/' }), false);
});

test('a hidden install button is not drawn, whatever the other styles say', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'ui-polish.css'), 'utf8');
  assert.match(css, /\.install-btn\[hidden\] \{ display: none !important; \}/);
});

function iphoneHint(navigator, standalone = false) {
  const hint = { textContent: '', classList: { add() {} } };
  const window = { addEventListener() {}, matchMedia: () => ({ matches: standalone }) };
  const document = { referrer: '', querySelector: () => hint, getElementById: () => null };
  new Function('window', 'document', 'navigator', source)(window, document, { onLine: true, ...navigator });
  return hint.textContent;
}

test('iPhone users are told how to install, others and installed apps are not', () => {
  const iphone = { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X)' };
  assert.match(iphoneHint(iphone), /Add to Home Screen/);
  assert.strictEqual(iphoneHint(iphone, true), '');
  assert.strictEqual(iphoneHint({ userAgent: 'Mozilla/5.0 (Linux; Android 14)' }), '');
});
