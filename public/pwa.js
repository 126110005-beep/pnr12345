(() => {
  const connectionStatus = document.getElementById('connectionStatus');
  const installButton = document.getElementById('installApp');
  let installPrompt = null;
  // Chrome can still offer to install inside the Android app, where there is nothing to install.
  const runningAsApp = window.matchMedia('(display-mode: standalone)').matches
    || document.referrer.startsWith('android-app://');

  function updateConnectionStatus() {
    if (!connectionStatus) return;
    const online = navigator.onLine;
    // Quiet when everything is fine: only show a short pill while offline.
    connectionStatus.textContent = online ? '' : 'You are offline. Live lookups need internet; the form can still be filled.';
    connectionStatus.classList.toggle('offline', !online);
  }

  window.addEventListener('online', updateConnectionStatus);
  window.addEventListener('offline', updateConnectionStatus);
  updateConnectionStatus();

  // iPhones never offer an install button, so say how to do it there.
  const isApple = /iPhone|iPad|iPod/.test(navigator.userAgent || '')
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const installHint = document.querySelector('.install-hint');
  if (installHint && isApple && !runningAsApp && !navigator.standalone) {
    installHint.textContent = 'On iPhone: open in Safari, tap Share, then Add to Home Screen.';
    installHint.classList.add('ios');
  }

  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    installPrompt = event;
    if (installButton && !runningAsApp) installButton.hidden = false;
  });

  if (installButton) {
    installButton.addEventListener('click', async () => {
      if (!installPrompt) return;
      installButton.disabled = true;
      try {
        await installPrompt.prompt();
        await installPrompt.userChoice;
        installPrompt = null;
        installButton.hidden = true;
      } catch (error) {
        console.error('Could not start app installation:', error);
        if (connectionStatus) connectionStatus.textContent = 'Could not start installation. Use your browser menu to install the app.';
      } finally {
        installButton.disabled = false;
      }
    });
  }

  if ('serviceWorker' in navigator) {
    let reloadingForUpdate = false;
    // Never reload over someone's work: once they have touched the page (or it was opened by a
    // share, which can only be read once) the new version simply loads on the next page open.
    const hadController = Boolean(navigator.serviceWorker.controller);
    let pageInUse = new URLSearchParams(window.location.search).has('share');
    ['pointerdown', 'keydown', 'input'].forEach(type => {
      document.addEventListener(type, () => { pageInUse = true; }, { capture: true, passive: true });
    });
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloadingForUpdate || !hadController || pageInUse) return;
      reloadingForUpdate = true;
      window.location.reload();
    });

    navigator.serviceWorker.register('/service-worker.js', { updateViaCache: 'none' })
      .then(registration => {
        const checkForUpdate = () => {
          if (!navigator.onLine || document.visibilityState === 'hidden') return;
          registration.update().catch(error => {
            console.error('Could not check for an app update:', error);
          });
        };

        checkForUpdate();
        window.addEventListener('online', checkForUpdate);
        document.addEventListener('visibilitychange', checkForUpdate);
        window.setInterval(checkForUpdate, 60 * 60 * 1000);
      })
      .catch(error => {
        console.error('Offline app support could not be registered:', error);
      });
  }
})();
