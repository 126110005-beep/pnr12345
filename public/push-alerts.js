// Alerts that arrive with the app closed. Turned on once per phone; after that every upcoming
// PNR checked here is watched by the server until its journey is over.
const PushAlerts = (() => {
  const KEY = 'pnr-push';
  const listeners = [];
  let serverKey; // undefined until asked, null where the server has no alerts

  const stored = () => { try { return localStorage.getItem(KEY) || ''; } catch { return ''; } };
  function store(value) {
    try { if (value) localStorage.setItem(KEY, value); else localStorage.removeItem(KEY); } catch { /* alerts then stay off */ }
  }
  const isOn = () => Boolean(stored()) && 'Notification' in window && Notification.permission === 'granted';
  const canPush = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const changed = () => listeners.forEach(listener => listener());

  async function post(path, body) {
    const response = await fetch('/api/alerts/' + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const answer = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(answer.error || 'Alerts could not be updated. Please try again.');
    return answer;
  }

  // Whether alerts can be offered here, asking the server only once.
  async function available() {
    if (!canPush()) return false;
    if (serverKey === undefined) {
      try {
        const response = await fetch('/api/alerts/key');
        if (!response.ok) return false; // a temporary outage should be retried
        serverKey = (await response.json()).key || null;
      } catch { return false; } // offline: ask again next time
    }
    return Boolean(serverKey);
  }

  const language = () => (document.documentElement.lang === 'hi' ? 'hi' : 'en');
  const bytes = text => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));

  async function subscribe() {
    const registration = await navigator.serviceWorker.ready;
    const old = await registration.pushManager.getSubscription();
    if (old) {
      const oldKey = old.options && old.options.applicationServerKey;
      if (oldKey && String(new Uint8Array(oldKey)) === String(bytes(serverKey))) return old;
      await old.unsubscribe(); // made with another server key, so it can no longer be used
    }
    return registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(serverKey) });
  }

  async function watchAll(subscription, pnrs) {
    let full = false;
    for (const pnr of pnrs) {
      const answer = await post('watch', { subscription: subscription.toJSON(), pnr, lang: language() });
      if (answer.reason === 'full') full = true;
    }
    return { full };
  }

  const upcoming = () => SavedRules.arrange(PnrHistory.list(), SavedRules.today()).upcoming.map(entry => entry.pnr);

  // Called from a tap, because browsers only ask for permission then.
  async function turnOn() {
    const permission = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission;
    if (permission !== 'granted') throw new Error('Allow notifications for this app in your phone settings, then try again.');
    const subscription = await subscribe();
    let result;
    try {
      result = await watchAll(subscription, upcoming());
    } catch (error) { // half on would be misleading, so leave nothing behind
      await post('off', { endpoint: subscription.endpoint }).catch(() => {});
      throw error;
    }
    store(subscription.endpoint);
    // The older alerts, which only work while the page is open, would say everything twice.
    PnrHistory.list().forEach(entry => localStorage.removeItem('pnr-alert-' + entry.pnr));
    changed();
    return result;
  }

  async function turnOff() {
    const endpoint = stored();
    if (endpoint) await post('off', { endpoint }); // first, so nothing stays on the server
    store('');
    changed();
    const registration = await navigator.serviceWorker.getRegistration();
    const subscription = registration && await registration.pushManager.getSubscription();
    if (subscription) await subscription.unsubscribe();
  }

  // Called after every PNR check. Never disturbs the page: the status is what the visitor came for.
  async function watch(pnr) {
    try {
      if (!isOn() || !await available()) return null;
      const subscription = await subscribe();
      const moved = subscription.endpoint !== stored(); // the browser gave this phone a new address
      const answer = await post('watch', { subscription: subscription.toJSON(), pnr, lang: language() });
      if (moved) {
        const old = stored();
        store(subscription.endpoint);
        await watchAll(subscription, upcoming().filter(other => other !== pnr));
        await post('off', { endpoint: old });
      }
      return answer;
    } catch (error) {
      console.error('Could not watch this PNR:', error);
      return null;
    }
  }

  // A PNR removed from this phone is removed from the server too.
  window.addEventListener('pnr-removed', event => {
    const endpoint = stored();
    if (!endpoint) return;
    event.detail.pnrs.forEach(pnr => post('unwatch', { endpoint, pnr })
      .catch(error => console.error('Could not stop watching a removed PNR:', error)));
  });

  return { available, isOn, turnOn, turnOff, watch, onChange: listener => listeners.push(listener) };
})();
