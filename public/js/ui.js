// ui.js — small display helpers shared by the pages.
window.UI = {
  formatSize(bytes) {
    return bytes < 1024 * 1024
      ? `${Math.max(1, Math.ceil(bytes / 1024))} KB`
      : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  },

  /** "482915" -> "482 915" (easier to read aloud and type) */
  formatCode(code) {
    return `${code.slice(0, 3)} ${code.slice(3)}`;
  },

  /** "in 3h 20m" / "in 12m" / "in 40s" */
  formatRemaining(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    if (h) return `${h}h ${m}m`;
    if (m) return `${m}m`;
    return `${s}s`;
  },

  /**
   * Show "Expires in m:ss" in `el`, ticking every second. Calls onExpire once at zero.
   * Returns a function that stops the countdown.
   */
  startCountdown(el, expiresAt, onExpire) {
    const expiry = new Date(expiresAt).getTime();
    let timer = null;
    const tick = () => {
      const left = expiry - Date.now();
      if (left <= 0) {
        clearInterval(timer);
        el.textContent = 'This code has expired.';
        if (onExpire) onExpire();
        return;
      }
      const m = Math.floor(left / 60000);
      const s = Math.floor((left % 60000) / 1000).toString().padStart(2, '0');
      el.textContent = `Expires in ${m}:${s}`;
    };
    timer = setInterval(tick, 1000);
    tick();
    return () => clearInterval(timer);
  },
};
