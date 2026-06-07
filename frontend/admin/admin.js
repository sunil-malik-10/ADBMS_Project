function getToken() {
  return localStorage.getItem('shiptrack_token') || '';
}

function parseJwt(token) {
  try {
    const payload = token.split('.')[1];
    let normalized = payload.replace(/-/g, '+').replace(/_/g, '/');
    while (normalized.length % 4) normalized += '=';
    const json = decodeURIComponent(
      atob(normalized)
        .split('')
        .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
        .join('')
    );
    return JSON.parse(json);
  } catch (err) {
    return {};
  }
}

function requireAdmin() {
  const token = getToken();
  if (!token) return false;
  const payload = parseJwt(token);
  if (payload.exp && payload.exp * 1000 < Date.now()) return false;
  return payload.role === 'admin';
}

function redirectIfNotAdmin() {
  if (!requireAdmin()) {
    window.location.href = '/login.html';
  }
}

function adminLogout() {
  localStorage.removeItem('shiptrack_token');
  localStorage.removeItem('shiptrack_role');
  localStorage.removeItem('shiptrack_full_name');
  sessionStorage.clear();
  window.location.replace('/login.html');
}

async function fetchAuth(url, opts = {}) {
  const token = getToken();
  const response = await fetch(url, {
    ...opts,
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json',
      ...(opts.headers || {}),
    },
  });

  if (response.status === 401 || response.status === 403) {
    localStorage.removeItem('shiptrack_token');
    window.location.href = '/login.html';
    throw new Error('Unauthorized');
  }

  return response;
}

async function fetchJson(url, opts = {}) {
  const response = await fetchAuth(url, opts);
  let body = null;
  try {
    body = await response.json();
  } catch (err) {
    body = null;
  }

  if (!response.ok) {
    throw new Error(body?.message || 'Request failed');
  }

  return body;
}

function showSpinner(targetId) {
  const spinner = document.createElement('div');
  spinner.className = 'spinner';
  spinner.id = targetId ? targetId + '-spinner' : 'global-spinner';

  if (targetId) {
    const target = document.getElementById(targetId);
    if (target) target.innerHTML = '';
    if (target) target.appendChild(spinner);
    return;
  }

  document.body.appendChild(spinner);
}

function hideSpinner(targetId) {
  const spinner = document.getElementById(targetId ? targetId + '-spinner' : 'global-spinner');
  if (spinner) spinner.remove();
}

function showToast(message, type = 'success', timeout = 3500) {
  const toast = document.createElement('div');
  toast.className = 'toast ' + type;
  toast.innerHTML = `<span>${escapeHtml(message)}</span><button class="toast-close" type="button" aria-label="Close">&times;</button>`;
  document.body.appendChild(toast);
  toast.querySelector('.toast-close').onclick = () => toast.remove();
  window.setTimeout(() => toast.remove(), timeout);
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

function timeAgo(value) {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  const diff = Math.floor((Date.now() - date.getTime()) / 1000);
  if (diff < 60) return diff + 's ago';
  if (diff < 3600) return Math.floor(diff / 60) + 'm ago';
  if (diff < 86400) return Math.floor(diff / 3600) + 'h ago';
  return date.toLocaleDateString();
}

function loadSidebar(activeFile) {
  fetch('/admin/sidebar.html')
    .then((response) => response.text())
    .then((html) => {
      const wrapper = document.createElement('div');
      wrapper.innerHTML = html;
      document.body.prepend(wrapper);
      document.querySelectorAll('.admin-sidebar nav a').forEach((link) => {
        if (link.getAttribute('href')?.endsWith(activeFile)) {
          link.classList.add('active');
        }
      });
      document.querySelector('[data-admin-logout="true"]')?.addEventListener('click', (event) => {
        event.preventDefault();
        adminLogout();
      });
    });
}

function badge(value, fallbackClass) {
  const safe = escapeHtml(formatStatus(value));
  const cls = escapeHtml(fallbackClass || value || 'gray');
  return `<span class="badge ${cls}">${safe}</span>`;
}
