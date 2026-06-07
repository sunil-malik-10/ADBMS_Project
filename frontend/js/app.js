const ShipTrack = {
  getToken: () => localStorage.getItem('shiptrack_token'),
  getRole: () => localStorage.getItem('shiptrack_role'),
  getUser: () => {
    try { return JSON.parse(localStorage.getItem('shiptrack_user')); }
    catch { return null; }
  },
  logout: () => {
    localStorage.clear();
    window.location.href = '/login.html';
  },
  requireAuth: (allowedRoles = []) => {
    const token = ShipTrack.getToken();
    const role = ShipTrack.getRole();
    if (!token) { window.location.href = '/login.html'; return false; }
    if (allowedRoles.length && !allowedRoles.includes(role)) {
      window.location.href = '/login.html';
      return false;
    }
    return true;
  },
  fetch: async (url, options = {}) => {
    const token = ShipTrack.getToken();
    const defaultHeaders = { 'Content-Type': 'application/json' };
    if (token) defaultHeaders.Authorization = 'Bearer ' + token;
    const response = await fetch(url, {
      ...options,
      headers: { ...defaultHeaders, ...(options.headers || {}) },
    });
    if (response.status === 401) { ShipTrack.logout(); return null; }
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new Error(data?.message || data?.error || 'Request failed');
    return data;
  },
  toast: (message, type = 'info', duration = 3500) => {
    let container = document.getElementById('toast-container');
    if (!container) {
      container = document.createElement('div');
      container.id = 'toast-container';
      document.body.appendChild(container);
    }
    const icons = { success: 'OK', error: '!', warning: '!', info: 'i' };
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.innerHTML = `<span>${icons[type] || ''}</span><span></span>`;
    toast.querySelector('span:last-child').textContent = String(message || '');
    container.appendChild(toast);
    setTimeout(() => {
      toast.style.animation = 'slideIn 0.25s reverse';
      setTimeout(() => toast.remove(), 240);
    }, duration);
  },
  timeAgo: (dateStr) => {
    const diff = Date.now() - new Date(dateStr);
    const m = Math.floor(diff / 60000);
    if (m < 1) return 'just now';
    if (m < 60) return m + 'm ago';
    const h = Math.floor(m / 60);
    if (h < 24) return h + 'h ago';
    return Math.floor(h / 24) + 'd ago';
  },
  formatDate: (dateStr) => {
    if (!dateStr) return '-';
    const date = new Date(dateStr);
    if (Number.isNaN(date.getTime())) return '-';
    return date.toLocaleDateString('en-PK', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  },
  statusBadge: (status) => {
    const labels = {
      in_warehouse: 'In Warehouse',
      in_transit: 'In Transit',
      out_for_delivery: 'Out for Delivery',
      delivered: 'Delivered',
      failed: 'Failed',
      returned: 'Returned',
    };
    return `<span class="badge status-${status}">${labels[status] || status}</span>`;
  },
  roleBadge: (role) => {
    const map = { admin: 'badge-purple', staff: 'badge-blue', customer: 'badge-green' };
    return `<span class="badge ${map[role] || 'badge-gray'}">${role}</span>`;
  },
  showLoader: (selector) => {
    const el = document.querySelector(selector);
    if (el) el.innerHTML = '<div class="page-loader"><div class="spinner"></div><span>Loading...</span></div>';
  },
  Validator: {
    rules: {},
    init(formId, rules) {
      this.rules = rules;
      const form = document.getElementById(formId);
      if (!form) return;
      form.querySelectorAll('input,select,textarea').forEach((input) => {
        input.addEventListener('blur', () => this.validateField(input.name || input.id, input.value));
        input.addEventListener('input', () => {
          if (input.classList.contains('error')) this.validateField(input.name || input.id, input.value);
        });
      });
    },
    validateField(name, value) {
      const rule = this.rules[name];
      if (!rule) return true;
      const input = document.querySelector(`[name="${name}"], #${name}`);
      const errorEl = document.querySelector(`[data-error="${name}"]`);
      let error = '';
      const stringValue = value == null ? '' : String(value);
      if (rule.required && !stringValue.trim()) error = rule.required === true ? `${name} is required` : rule.required;
      else if (rule.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(stringValue)) error = 'Enter a valid email address';
      else if (rule.minLength && stringValue.length < rule.minLength) error = `Minimum ${rule.minLength} characters required`;
      else if (rule.pattern && !rule.pattern.test(stringValue)) error = rule.patternMsg || 'Invalid format';
      else if (rule.min && Number(stringValue) < rule.min) error = `Minimum value is ${rule.min}`;
      else if (rule.custom) {
        const result = rule.custom(stringValue);
        if (result) error = result;
      }
      if (input) input.classList.toggle('error', Boolean(error));
      if (errorEl) {
        errorEl.textContent = error;
        errorEl.classList.toggle('visible', Boolean(error));
      }
      return !error;
    },
    validateAll(formId) {
      let valid = true;
      Object.keys(this.rules).forEach((name) => {
        const input = document.querySelector(`[name="${name}"], #${name}`);
        if (input && !this.validateField(name, input.value)) valid = false;
      });
      return valid;
    },
  },
  setActiveNav: (href) => {
    document.querySelectorAll('.nav-link').forEach((link) => {
      link.classList.toggle('active', link.getAttribute('href') === href);
    });
  },
  initTopbar: () => {
    const user = ShipTrack.getUser();
    if (!user) return;
    const nameEl = document.getElementById('topbar-user-name');
    const avatarEl = document.getElementById('topbar-avatar');
    if (nameEl) nameEl.textContent = user.full_name || user.email;
    if (avatarEl) {
      avatarEl.textContent = (user.full_name || 'U')
        .split(' ')
        .map((w) => w[0])
        .join('')
        .toUpperCase()
        .slice(0, 2);
    }
  },
};
