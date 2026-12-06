const pinInput = document.getElementById('pin');
const loginMessage = document.getElementById('loginMessage');
let pin = '';

async function request(url, options = {}) {
  return fetch(url, {
    ...options,
    headers: {
      ...(options.headers || {}),
      'x-officer-pin': pin,
    },
  });
}

async function load() {
  const status = document.getElementById('statusFilter').value;
  const query = document.getElementById('search').value.trim();
  const params = new URLSearchParams();
  if (status) params.set('status', status);
  if (query) params.set('q', query);
  const response = await request('/api/requisitions?' + params);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Could not load the inbox.');
  render(data);
}

function render(items) {
  const cards = document.getElementById('cards');
  cards.innerHTML = '';
  if (!items.length) {
    cards.innerHTML = '<p class="panel">No requisitions match this view.</p>';
    return;
  }
  items.forEach(item => {
    const card = document.createElement('article');
    card.className = 'card';
    card.innerHTML = `
      <div class="card-head">
        <div><h2>${escapeHtml(item.passenger)} · PNR ${escapeHtml(item.pnr)}</h2><p class="reference">${escapeHtml(item.reference)} · ${escapeHtml(item.createdAt)}</p></div>
        <strong>${escapeHtml(item.status)}</strong>
      </div>
      <div class="details">
        <div><b>Train</b>${escapeHtml(item.train)}</div><div><b>Route</b>${escapeHtml(item.from)} to ${escapeHtml(item.to)}</div>
        <div><b>Journey</b>${escapeHtml(item.date)} · ${escapeHtml(item.cls)}</div>
        <div><b>Requester</b>${escapeHtml(item.requestOf)}</div><div><b>Berths</b>${escapeHtml(item.berths)}</div>
        <div><b>Passenger mobile</b>${escapeHtml(item.mobile)}</div>
      </div>
      <div class="actions">
        <select aria-label="Status for ${escapeHtml(item.reference)}">
          ${['Submitted','Received','Pending','Approved','Declined'].map(value => `<option${value === item.status ? ' selected' : ''}>${value}</option>`).join('')}
        </select>
        <input type="text" value="${escapeHtml(item.note || '')}" placeholder="Officer note" aria-label="Officer note" />
        <button type="button">Save update</button>
      </div>`;
    const saveButton = card.querySelector('button');
    AppIcons.setButton(saveButton, 'save', 'Save update');
    saveButton.addEventListener('click', async () => {
      const message = document.getElementById('message');
      saveButton.disabled = true;
      try {
        const status = card.querySelector('select').value;
        const note = card.querySelector('input').value.trim();
        const response = await request('/api/requisitions/' + encodeURIComponent(item.reference), {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status, note }),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Update failed.');
        await load();
        message.textContent = 'Requisition updated.';
      } catch (error) {
        message.textContent = error.message || 'Could not update the requisition.';
      } finally {
        saveButton.disabled = false;
      }
    });
    cards.appendChild(card);
  });
}

function escapeHtml(value) {
  const span = document.createElement('span');
  span.textContent = String(value ?? '');
  return span.innerHTML;
}

document.getElementById('loginButton').addEventListener('click', async () => {
  pin = pinInput.value;
  try {
    await load();
    document.getElementById('login').hidden = true;
    document.getElementById('inbox').hidden = false;
  } catch (error) {
    loginMessage.textContent = error.message;
  }
});
pinInput.addEventListener('keydown', event => { if (event.key === 'Enter') document.getElementById('loginButton').click(); });
document.getElementById('statusFilter').addEventListener('change', () => load().catch(error => { document.getElementById('message').textContent = error.message; }));
document.getElementById('search').addEventListener('input', () => {
  clearTimeout(window.officerSearchTimer);
  window.officerSearchTimer = setTimeout(() => load().catch(error => { document.getElementById('message').textContent = error.message; }), 250);
});
