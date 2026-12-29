// Vercel Web Analytics: counts visits without cookies. The query and fragment of every address
// are removed before anything is sent, as they can carry a PNR, a train or an arrival link.
window.va = window.va || function () { (window.vaq = window.vaq || []).push(arguments); };
window.va('beforeSend', event => ({ ...event, url: event.url.split(/[?#]/)[0] }));

(function () {
  const script = document.createElement('script');
  script.defer = true;
  script.src = '/_vercel/insights/script.js';
  document.head.appendChild(script);
}());
