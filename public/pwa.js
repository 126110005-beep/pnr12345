(() => {
  const connectionStatus = document.getElementById('connectionStatus');
  const installButton = document.getElementById('installApp');
  let installPrompt = null;

  function updateConnectionStatus() {
    if (!connectionStatus) return;
    const online = navigator.onLine;
    connectionStatus.textContent = online
      ? 'Browser reports online. PNR lookups may still be unavailable if the service is unreachable.'
      : 'Browser reports offline. PNR lookups need internet; requisition forms can still be filled and downloaded as images.';
    connectionStatus.classList.toggle('offline', !online);
  }

  window.addEventListener('online', updateConnectionStatus);
  window.addEventListener('offline', updateConnectionStatus);
  updateConnectionStatus();

  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    installPrompt = event;
    if (installButton) installButton.hidden = false;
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
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloadingForUpdate) return;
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
        if (connectionStatus) connectionStatus.textContent += ' Offline support could not be initialized.';
      });
  }
})();
