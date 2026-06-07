(function () {
  function ensureToastStyles() {
    if (document.getElementById('shiptrack-toast-styles')) return;
    const style = document.createElement('style');
    style.id = 'shiptrack-toast-styles';
    style.textContent = `
      .shiptrack-toast-wrap {
        position: fixed;
        right: 24px;
        bottom: 24px;
        z-index: 20000;
        display: grid;
        gap: 10px;
        width: min(360px, calc(100vw - 32px));
      }
      .shiptrack-toast {
        display: flex;
        align-items: flex-start;
        gap: 10px;
        padding: 14px 16px;
        border-radius: 10px;
        background: #fff;
        color: #0f172a;
        border-left: 6px solid #2563eb;
        box-shadow: 0 10px 30px rgba(15, 23, 42, 0.18);
        animation: shiptrackToastIn 0.24s ease-out;
        font-family: Inter, system-ui, sans-serif;
      }
      .shiptrack-toast.success { border-left-color: #16a34a; }
      .shiptrack-toast.error { border-left-color: #dc2626; }
      .shiptrack-toast.warning { border-left-color: #d97706; }
      .shiptrack-toast.info { border-left-color: #2563eb; }
      .shiptrack-toast-icon { font-weight: 800; line-height: 1.35; }
      .shiptrack-toast-message { flex: 1; line-height: 1.35; }
      .shiptrack-toast-close {
        border: 0;
        background: transparent;
        color: #64748b;
        font: inherit;
        cursor: pointer;
        padding: 0;
      }
      .shiptrack-toast.hide {
        animation: shiptrackToastOut 0.18s ease-in forwards;
      }
      @keyframes shiptrackToastIn {
        from { opacity: 0; transform: translateX(28px); }
        to { opacity: 1; transform: translateX(0); }
      }
      @keyframes shiptrackToastOut {
        from { opacity: 1; transform: translateX(0); }
        to { opacity: 0; transform: translateX(28px); }
      }
    `;
    document.head.appendChild(style);
  }

  function getWrap() {
    ensureToastStyles();
    let wrap = document.querySelector('.shiptrack-toast-wrap');
    if (!wrap) {
      wrap = document.createElement('div');
      wrap.className = 'shiptrack-toast-wrap';
      document.body.appendChild(wrap);
    }
    return wrap;
  }

  window.showToast = function showToast(message, type = 'info') {
    const safeType = ['success', 'error', 'warning', 'info'].includes(type) ? type : 'info';
    const icons = {
      success: '✓',
      error: '!',
      warning: '!',
      info: 'i',
    };
    const toast = document.createElement('div');
    toast.className = 'shiptrack-toast ' + safeType;
    toast.innerHTML = `
      <span class="shiptrack-toast-icon">${icons[safeType]}</span>
      <span class="shiptrack-toast-message"></span>
      <button class="shiptrack-toast-close" type="button" aria-label="Dismiss">&times;</button>
    `;
    toast.querySelector('.shiptrack-toast-message').textContent = String(message || '');

    const remove = () => {
      toast.classList.add('hide');
      window.setTimeout(() => toast.remove(), 180);
    };
    toast.querySelector('.shiptrack-toast-close').addEventListener('click', remove);
    getWrap().appendChild(toast);
    window.setTimeout(remove, 3000);
  };
})();
