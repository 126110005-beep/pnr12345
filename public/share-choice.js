// The first screen after sharing something to the installed app: PNR status or the quota form.
// The shared content waits on the phone, in the service worker's inbox, for the page chosen here.
(async () => {
  const received = document.getElementById('shareReceived');
  const options = [document.getElementById('shareStatus'), document.getElementById('shareForm')];

  // Only looks: the chosen page reads the content and empties the inbox.
  async function peek() {
    if (!('caches' in window)) return null;
    const cache = await caches.open('pnr-share-inbox');
    const response = await cache.match('/__share/meta');
    return response ? response.json() : null;
  }

  let meta = null;
  try { meta = await peek(); } catch (error) { console.error('Could not look at the shared content:', error); }
  if (!meta) {
    received.textContent = 'Nothing was received. Share the ticket again, or open a page below.';
    return; // the links still open the plain pages
  }
  const files = meta.files || [];
  const text = [meta.title, meta.text].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  received.textContent = files.length > 1 ? `${files.length} files received` : (files[0] && files[0].name) || text.slice(0, 80);
  options.forEach(option => {
    option.href += '?share=1';
    option.addEventListener('click', event => {
      event.preventDefault();
      location.replace(option.href); // Back then leaves the app instead of coming here with an empty inbox
    });
  });
})();
