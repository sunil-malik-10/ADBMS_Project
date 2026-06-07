function riderToken() {
  return localStorage.getItem('shiptrack_token') || '';
}

function riderRole() {
  return localStorage.getItem('shiptrack_role') || '';
}

function parseRiderJwt(token) {
  try {
    let payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    while (payload.length % 4) payload += '=';
    return JSON.parse(atob(payload));
  } catch (err) {
    return {};
  }
}

function requireRider() {
  const token = riderToken();
  const payload = parseRiderJwt(token);
  const role = payload.role || riderRole();

  if (!token || (payload.exp && payload.exp * 1000 < Date.now())) {
    window.location.replace('/login.html');
    return false;
  }

  if (role !== 'rider' || riderRole() !== 'rider') {
    window.location.replace('/login.html');
    return false;
  }

  if (payload.full_name) localStorage.setItem('shiptrack_full_name', payload.full_name);
  return true;
}

function riderLogout() {
  localStorage.removeItem('shiptrack_token');
  localStorage.removeItem('shiptrack_role');
  localStorage.removeItem('shiptrack_full_name');
  localStorage.removeItem('shiptrack_user');
  sessionStorage.clear();
  window.location.replace('/login.html');
}

function loadRiderSidebar(activeFile) {
  const sidebar = document.createElement('aside');
  sidebar.className = 'rider-sidebar';
  sidebar.innerHTML = `
    <div class="logo">&#128230; ShipTrack Rider</div>
    <nav>
      <a href="/rider/dashboard.html" data-page="dashboard.html">&#127968; Dashboard</a>
      <a href="/rider/assignments.html" data-page="assignments.html">&#128203; My Assignments</a>
      <a href="/rider/history.html" data-page="history.html">&#9989; History</a>
      <a href="/rider/profile.html" data-page="profile.html">&#128100; Profile</a>
      <button class="logout-btn" type="button" data-rider-logout="true">&#128275; Logout</button>
    </nav>
  `;
  document.body.prepend(sidebar);
  sidebar.querySelectorAll('a').forEach((link) => {
    if (link.dataset.page === activeFile) link.classList.add('active');
  });
  sidebar.querySelector('[data-rider-logout="true"]')?.addEventListener('click', riderLogout);
}

async function riderFetch(url, opts = {}) {
  const response = await fetch(url, {
    ...opts,
    headers: {
      Authorization: 'Bearer ' + riderToken(),
      'Content-Type': 'application/json',
      ...(opts.headers || {}),
    },
  });

  if (response.status === 401 || response.status === 403) {
    riderLogout();
    throw new Error('Please login again');
  }

  return response;
}

async function riderJson(url, opts = {}) {
  const response = await riderFetch(url, opts);
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.message || data?.error || 'Request failed');
  return data;
}

function riderEscape(value) {
  if (value == null) return '';
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[char]);
}

function riderLabel(value) {
  return String(value || '-').replace(/_/g, ' ');
}

function riderBadge(value, fallbackClass) {
  const status = String(value || 'gray');
  const cls = riderEscape(fallbackClass || status);
  return `<span class="badge ${cls}">${riderEscape(riderLabel(status))}</span>`;
}

function riderFormatDate(value) {
  if (!value) return '-';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '-' : date.toLocaleString();
}

function riderTimeAgo(value) {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  const diff = Math.floor((Date.now() - date.getTime()) / 1000);
  if (diff < 60) return 'just now';
  if (diff < 3600) return Math.floor(diff / 60) + 'm ago';
  if (diff < 86400) return Math.floor(diff / 3600) + 'h ago';
  return Math.floor(diff / 86400) + 'd ago';
}

function riderShowSpinner() {
  if (document.getElementById('global-spinner')) return;
  const spinner = document.createElement('div');
  spinner.className = 'spinner';
  spinner.id = 'global-spinner';
  document.body.appendChild(spinner);
}

function riderHideSpinner() {
  document.getElementById('global-spinner')?.remove();
}

function riderToast(message, type = 'success') {
  if (window.ShipTrack?.toast) {
    window.ShipTrack.toast(message, type);
    return;
  }
  const toast = document.createElement('div');
  toast.className = 'toast ' + type;
  toast.textContent = message;
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), 3500);
}

function riderStatusAction(status) {
  if (status === 'assigned') {
    return {
      next: 'rider_on_way',
      label: "Start Pickup - I'm On My Way",
      icon: '&#128757;',
      cls: '',
    };
  }
  if (status === 'rider_on_way') {
    return {
      next: 'picked_up',
      label: 'Parcel Collected',
      icon: '&#9989;',
      cls: 'success',
    };
  }
  if (status === 'picked_up') {
    return {
      next: 'at_warehouse',
      label: 'Delivered to Warehouse',
      icon: '&#127981;',
      cls: 'primary',
    };
  }
  return null;
}

function riderConfirm(message) {
  return new Promise((resolve) => {
    const modal = document.createElement('div');
    modal.className = 'modal';
    modal.innerHTML = `
      <div class="modal-card confirm-card">
        <h3>Confirm action</h3>
        <p class="muted">${riderEscape(message)}</p>
        <div class="modal-actions">
          <button class="btn secondary" type="button" data-cancel>Cancel</button>
          <button class="btn" type="button" data-confirm>Confirm</button>
        </div>
      </div>
    `;
    document.body.appendChild(modal);
    const close = (answer) => {
      modal.remove();
      resolve(answer);
    };
    modal.querySelector('[data-cancel]').addEventListener('click', () => close(false));
    modal.querySelector('[data-confirm]').addEventListener('click', () => close(true));
    modal.addEventListener('click', (event) => {
      if (event.target === modal) close(false);
    });
  });
}

function renderPickupMeta(item) {
  return `
    <div class="detail-grid">
      <div><strong>Pickup address</strong><span>${riderEscape(item.pickup_address || '-')}</span></div>
      <div><strong>Pickup city</strong><span>${riderEscape(item.pickup_city || '-')}</span></div>
      <div><strong>Receiver</strong><span>${riderEscape(item.receiver_name || '-')}</span></div>
      <div><strong>Receiver city</strong><span>${riderEscape(item.receiver_city || '-')}</span></div>
      <div><strong>Weight</strong><span>${riderEscape(item.parcel_weight || 0)} kg</span></div>
      <div><strong>Fragile</strong><span>${item.is_fragile ? 'Yes' : 'No'}</span></div>
      <div><strong>Room type</strong><span>${riderEscape(riderLabel(item.room_type_needed || 'normal'))}</span></div>
      <div><strong>Preferred time</strong><span>${riderEscape(item.preferred_time || '-')}</span></div>
      <div class="full"><strong>Special notes</strong><span>${riderEscape(item.special_notes || 'No special notes')}</span></div>
    </div>
  `;
}

function renderPickupTimeline(item) {
  const steps = [
    ['pending', 'Pickup requested', item.requested_at],
    ['assigned', 'Assigned to you', item.assigned_at || item.assignment_created_at],
    ['rider_on_way', 'On the way', item.status === 'rider_on_way' || item.status === 'picked_up' || item.status === 'at_warehouse' ? item.assigned_at : null],
    ['picked_up', 'Parcel collected', item.picked_up_at],
    ['at_warehouse', 'Delivered to warehouse', item.arrived_warehouse_at],
  ];
  const order = ['pending', 'assigned', 'rider_on_way', 'picked_up', 'at_warehouse'];
  const currentIndex = order.indexOf(item.status);
  return `
    <div class="pickup-timeline">
      ${steps.map(([status, label, time], index) => {
        const state = index < currentIndex || time ? 'done' : index === currentIndex ? 'current' : 'future';
        return `
          <div class="timeline-step ${state}">
            <div class="timeline-dot"></div>
            <div>
              <strong>${riderEscape(label)}</strong>
              <span>${time ? riderFormatDate(time) : '-'}</span>
            </div>
          </div>
        `;
      }).join('')}
    </div>
  `;
}
