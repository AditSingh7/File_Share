// my-uploads.js — list this device's uploads; get a new code or delete early.
(() => {
  const $ = (id) => document.getElementById(id);
  const listEl = $('list');
  const emptyEl = $('empty');
  const errorEl = $('error');
  const template = $('item-template');

  const stoppers = new Map(); // id -> stop countdown fn

  function showError(message) {
    errorEl.textContent = message;
    errorEl.hidden = !message;
  }

  function updateEmptyState() {
    emptyEl.hidden = listEl.children.length > 0;
  }

  function removeItem(li, id) {
    (stoppers.get(id) || (() => {}))();
    stoppers.delete(id);
    li.remove();
    updateEmptyState();
  }

  function renderCode(li, upload, activeCode) {
    const codeEl = li.querySelector('[data-field="code"]');
    const countdownEl = li.querySelector('[data-field="countdown"]');
    (stoppers.get(upload.id) || (() => {}))();

    if (!activeCode) {
      codeEl.textContent = '— — —';
      codeEl.classList.add('expired');
      countdownEl.textContent = 'No active code. Tap "New code" to get one.';
      return;
    }
    codeEl.textContent = UI.formatCode(activeCode.code);
    codeEl.classList.remove('expired');
    stoppers.set(upload.id, UI.startCountdown(countdownEl, activeCode.expiresAt, () => {
      codeEl.classList.add('expired');
    }));
  }

  function renderItem(upload) {
    const li = template.content.firstElementChild.cloneNode(true);
    li.querySelector('[data-field="name"]').textContent = upload.fileName;
    li.querySelector('[data-field="meta"]').textContent =
      `${UI.formatSize(upload.size)} · deletes in ${UI.formatRemaining(new Date(upload.deleteAt) - Date.now())}`;
    li.querySelector('[data-field="countdown"]').textContent = 'Checking…';
    listEl.appendChild(li);

    // Ask the server for the real state (it may have been deleted, or have a newer code).
    UploadsStore.status(upload)
      .then((status) => renderCode(li, upload, status.activeCode))
      .catch((err) => (err.gone ? removeItem(li, upload.id) : showError(err.message)));

    li.querySelector('[data-action="new-code"]').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      showError('');
      try {
        renderCode(li, upload, await UploadsStore.newCode(upload));
      } catch (err) {
        err.gone ? removeItem(li, upload.id) : showError(err.message);
      } finally {
        btn.disabled = false;
      }
    });

    li.querySelector('[data-action="delete"]').addEventListener('click', async (e) => {
      if (!confirm(`Delete "${upload.fileName}" now? Its code will stop working immediately.`)) return;
      const btn = e.currentTarget;
      btn.disabled = true;
      showError('');
      try {
        await UploadsStore.destroy(upload);
        removeItem(li, upload.id);
      } catch (err) {
        if (err.gone) return removeItem(li, upload.id); // already gone: that's what we wanted
        showError(err.message);
        btn.disabled = false;
      }
    });
  }

  UploadsStore.list().forEach(renderItem);
  updateEmptyState();
})();
