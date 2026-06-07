function getToken() {
  return localStorage.getItem('shiptrack_token') || '';
}

function getRole() {
  return localStorage.getItem('shiptrack_role') || '';
}

function parseJwt(token) {
  try {
    let payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    while (payload.length % 4) payload += '=';
    return JSON.parse(atob(payload));
  } catch (err) {
    return {};
  }
}

function requireCustomer() {
  const token = getToken();
  const payload = parseJwt(token);
  if (!token || payload.role !== 'customer' || (payload.exp && payload.exp * 1000 < Date.now())) {
    window.location.href = '/login.html';
    return false;
  }
  localStorage.setItem('shiptrack_role', 'customer');
  if (payload.full_name) localStorage.setItem('shiptrack_full_name', payload.full_name);
  return true;
}

async function fetchCustomer(url, opts = {}) {
  const response = await fetch(url, {
    ...opts,
    headers: {
      Authorization: 'Bearer ' + getToken(),
      'Content-Type': 'application/json',
      ...(opts.headers || {}),
    },
  });

  if (response.status === 401 || response.status === 403) {
    logout();
    throw new Error('Please login again');
  }

  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.message || 'Request failed');
  return data;
}

function logout() {
  localStorage.removeItem('shiptrack_token');
  localStorage.removeItem('shiptrack_role');
  localStorage.removeItem('shiptrack_full_name');
  sessionStorage.clear();
  window.location.replace('/login.html');
}

function loadCustomerSidebar(activeFile) {
  const sidebar = document.createElement('aside');
  sidebar.className = 'customer-sidebar';
  sidebar.innerHTML = `
    <div class="logo">&#128230; ShipTrack</div>
    <nav>
      <a href="/customer/dashboard.html" data-page="dashboard.html">&#127968; My Dashboard</a>
      <a href="/customer/parcels.html" data-page="parcels.html">&#128230; My Parcels</a>
      <a href="/customer/request-pickup.html" data-page="request-pickup.html">&#128230; Request Pickup</a>
      <a href="/customer/my-pickups.html" data-page="my-pickups.html">&#128336; My Pickups</a>
      <a href="/customer/track.html" data-page="track.html">&#128269; Track Parcel</a>
      <a href="/customer/ai-chat.html" data-page="ai-chat.html">&#129302; Ask AI</a>
      <a href="/customer/profile.html" data-page="profile.html">&#128100; Profile</a>
    </nav>
    <button class="logout-btn" type="button" data-customer-logout="true">Logout</button>
  `;
  document.body.prepend(sidebar);
  sidebar.querySelectorAll('a').forEach((link) => {
    if (link.dataset.page === activeFile) link.classList.add('active');
  });
  sidebar.querySelector('[data-customer-logout="true"]')?.addEventListener('click', logout);
}

function escapeHtml(value) {
  if (value == null) return '';
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[char]);
}

function formatStatus(status) {
  return String(status || '-').replace(/_/g, ' ');
}

function badge(status) {
  const cls = String(status || 'gray');
  return `<span class="badge ${escapeHtml(cls)}">${escapeHtml(formatStatus(status))}</span>`;
}

function showToast(message, type = 'success') {
  const toast = document.createElement('div');
  toast.className = 'toast ' + type;
  toast.textContent = message;
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), 3500);
}

function showSpinner() {
  const spinner = document.createElement('div');
  spinner.className = 'spinner';
  spinner.id = 'global-spinner';
  document.body.appendChild(spinner);
}

function hideSpinner() {
  document.getElementById('global-spinner')?.remove();
}

function formatDate(value) {
  if (!value) return '-';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '-' : date.toLocaleString();
}

function stopIcon(type) {
  const key = String(type || '').toLowerCase();
  if (key.includes('city')) return '&#127961;';
  if (key.includes('warehouse')) return '&#127981;';
  if (key.includes('room') || key.includes('status')) return '&#128230;';
  if (key.includes('truck')) return '&#128666;';
  if (key.includes('customer')) return '&#127968;';
  return '&#128205;';
}

function renderTimeline(stops) {
  if (!Array.isArray(stops) || stops.length === 0) {
    return '<div class="empty">No journey events available yet.</div>';
  }
  return `<div class="timeline">${stops.map((stop) => `
    <div class="timeline-stop">
      <div class="timeline-icon">${stopIcon(stop.type)}</div>
      <div>
        <div class="timeline-label">${escapeHtml(stop.event || stop.label || 'Update')}</div>
        <div>${escapeHtml(stop.stop || stop.location || '-')}</div>
        <div class="timeline-time">${escapeHtml(formatDate(stop.timestamp || stop.time))}</div>
      </div>
    </div>
  `).join('')}</div>`;
}
