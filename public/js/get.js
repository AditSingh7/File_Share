// get.js — the code-entry page on the shared computer.
(() => {
  const $ = (id) => document.getElementById(id);
  const form = $('code-form');
  const input = $('code-input');
  const getBtn = $('get-btn');
  const fileView = $('file-view');
  const errorEl = $('error');

  let currentCode = null;

  const digitsOf = (value) => value.replace(/\D/g, '').slice(0, 6);

  function showError(message) {
    errorEl.textContent = message;
    errorEl.hidden = !message;
  }

  function formatSize(bytes) {
    return bytes < 1024 * 1024
      ? `${Math.ceil(bytes / 1024)} KB`
      : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  }

  // Format as "482 915" while typing; accept pasted "482915" or "482-915" too.
  input.addEventListener('input', () => {
    const digits = digitsOf(input.value);
    input.value = digits.length > 3 ? `${digits.slice(0, 3)} ${digits.slice(3)}` : digits;
    getBtn.disabled = digits.length !== 6;
    showError('');
  });

  // Trigger the browser download without leaving this page.
  function startDownload(url) {
    const a = document.createElement('a');
    a.href = url;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  // Each call asks for a FRESH short-lived link, so "Download again" works for the code's whole life.
  async function redeem(code) {
    const res = await fetch('/api/redeem', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
      cache: 'no-store',
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Something went wrong (${res.status}).`);
    return body;
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const code = digitsOf(input.value);
    if (code.length !== 6) return;

    getBtn.disabled = true;
    getBtn.textContent = 'Checking…';
    showError('');
    try {
      const file = await redeem(code);
      currentCode = code;
      $('file-name').textContent = file.fileName;
      $('file-size').textContent = formatSize(file.size);
      form.hidden = true;
      fileView.hidden = false;
      // PDFs: offer "Present" (opens in the browser, nothing saved to Downloads) instead of
      // downloading straight away. Everything else downloads automatically.
      $('present-btn').hidden = !file.isPdf;
      $('download-hint').textContent = file.isPdf
        ? 'Open it to present, or download a copy.'
        : 'Your download should start automatically.';
      $('again-btn').textContent = file.isPdf ? 'Download' : 'Download again';
      $('again-btn').className = file.isPdf ? 'secondary' : '';
      if (!file.isPdf) startDownload(file.downloadUrl);
    } catch (err) {
      showError(err.message);
      input.select();
    } finally {
      getBtn.textContent = 'Get file';
      getBtn.disabled = digitsOf(input.value).length !== 6;
    }
  });

  $('again-btn').addEventListener('click', async () => {
    if (!currentCode) return;
    showError('');
    try {
      const file = await redeem(currentCode);
      startDownload(file.downloadUrl);
    } catch (err) {
      showError(err.message); // e.g. the code expired in the meantime
    }
  });

  // Open the PDF in a new tab for presenting. The tab is opened synchronously in the click
  // (so popup blockers allow it), then pointed at a FRESH short-lived link once we have it.
  $('present-btn').addEventListener('click', async () => {
    if (!currentCode) return;
    showError('');
    const tab = window.open('', '_blank');
    try {
      const file = await redeem(currentCode);
      if (!file.previewUrl) throw new Error('Preview is only available for PDFs.');
      if (tab) {
        tab.opener = null; // the new tab gets no handle back to this page
        tab.location.href = file.previewUrl;
      } else {
        window.location.href = file.previewUrl; // popups blocked: open here instead
      }
    } catch (err) {
      if (tab) tab.close();
      showError(err.message);
    }
  });

  // Wipe everything from the page so the next person at this PC sees nothing.
  $('done-btn').addEventListener('click', () => {
    currentCode = null;
    form.reset();
    getBtn.disabled = true;
    fileView.hidden = true;
    form.hidden = false;
    showError('');
    input.focus();
  });
})();
