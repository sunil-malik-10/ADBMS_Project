function staffToken() {
  return localStorage.getItem('shiptrack_token') || '';
}

function staffRole() {
  return localStorage.getItem('shiptrack_role') || '';
}

function parseStaffJwt(token) {
  try {
    let payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    while (payload.length % 4) payload += '=';
    return JSON.parse(atob(payload));
  } catch (err) {
    return {};
  }
}

function requireStaff() {
  const token = staffToken();
  const payload = parseStaffJwt(token);
  const storedRole = staffRole();
  const role = payload.role || storedRole;

  if (!token || (payload.exp && payload.exp * 1000 < Date.now())) {
    window.location.replace('/login.html');
    return false;
  }

  if (role === 'admin') {
    window.location.replace('/admin/dashboard.html');
    return false;
  }

  if (storedRole !== 'staff' || role !== 'staff') {
    window.location.replace('/login.html');
    return false;
  }

  if (payload.full_name) localStorage.setItem('shiptrack_full_name', payload.full_name);
  return true;
}

function staffLogout() {
  localStorage.removeItem('shiptrack_token');
  localStorage.removeItem('shiptrack_role');
  localStorage.removeItem('shiptrack_full_name');
  sessionStorage.clear();
  window.location.replace('/login.html');
}

function loadStaffSidebar(activeFile) {
  const sidebar = document.createElement('div');
  sidebar.innerHTML = `
    <div class="admin-sidebar">
      <div class="logo">ShipTrack Staff</div>
      <nav>
        <a href="/staff/dashboard.html" data-page="dashboard.html"><span>&#128202;</span> Dashboard</a>
        <a href="/staff/parcels.html" data-page="parcels.html"><span>&#128230;</span> Parcels</a>
        <a href="/add-parcel.html"><span>&#10133;</span> Add Parcel</a>
        <a href="/staff/trucks.html" data-page="trucks.html"><span>&#128666;</span> Trucks</a>
        <a href="/staff/warehouse.html" data-page="warehouse.html"><span>&#127981;</span> Warehouse</a>
        <a href="/staff/pickup-requests.html" data-page="pickup-requests.html"><span>&#128757;</span> Pickup Requests</a>
        <a href="/staff/riders.html" data-page="riders.html"><span>&#128100;</span> Riders</a>
        <a href="/login.html" data-staff-logout="true"><span>&#128275;</span> Logout</a>
      </nav>
    </div>
  `;
  document.body.prepend(sidebar);
  document.querySelectorAll('.admin-sidebar nav a').forEach((link) => {
    if (link.dataset.page === activeFile) link.classList.add('active');
  });
  document.querySelector('[data-staff-logout="true"]')?.addEventListener('click', (event) => {
    event.preventDefault();
    staffLogout();
  });
}

async function staffFetch(url, opts = {}) {
  const response = await fetch(url, {
    ...opts,
    headers: {
      Authorization: 'Bearer ' + staffToken(),
      'Content-Type': 'application/json',
      ...(opts.headers || {}),
    },
  });

  if (response.status === 401 || response.status === 403) {
    staffLogout();
    throw new Error('Please login again');
  }

  return response;
}

async function staffJson(url, opts = {}) {
  const response = await staffFetch(url, opts);
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.message || 'Request failed');
  return data;
}

function staffEscape(value) {
  if (value == null) return '';
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[char]);
}

function staffBadge(value, fallbackClass) {
  const cls = staffEscape(fallbackClass || value || 'gray');
  return `<span class="badge ${cls}">${staffEscape(String(value || '-').replace(/_/g, ' '))}</span>`;
}

function staffTimeAgo(value) {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  const diff = Math.floor((Date.now() - date.getTime()) / 1000);
  if (diff < 60) return diff + 's ago';
  if (diff < 3600) return Math.floor(diff / 60) + 'm ago';
  if (diff < 86400) return Math.floor(diff / 3600) + 'h ago';
  return date.toLocaleDateString();
}

function staffFormatDate(value) {
  if (!value) return '-';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '-' : date.toLocaleString();
}
