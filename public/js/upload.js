// upload.js — runs in the BROWSER on the upload page.
// Uses XMLHttpRequest instead of fetch because fetch can't report UPLOAD progress,
// and a progress bar matters on slow campus Wi-Fi.
(() => {
  // Mirrors the server rules for instant feedback. The SERVER is the real check (by file content).
  const MAX_BYTES = 50 * 1024 * 1024;
  const ALLOWED_EXT = ['pdf', 'ppt', 'pptx', 'doc', 'docx', 'png', 'jpg', 'jpeg', 'webp'];

  const $ = (id) => document.getElementById(id);
  const form = $('upload-form');
  const fileInput = $('file-input');
  const fileLabel = $('file-label');
  const uploadBtn = $('upload-btn');
  const progressView = $('progress-view');
  const progressText = $('progress-text');
  const progressBar = $('progress-bar');
  const resultView = $('result-view');
  const codeEl = $('code');
  const countdownEl = $('countdown');
  const newCodeBtn = $('new-code-btn');
  const errorEl = $('error');

  let xhr = null;
  let stopCountdown = () => {};
  let currentUpload = null; // { id, ownerToken, ... } of the file just uploaded

  function show(view) {
    form.hidden = view !== 'form';
    progressView.hidden = view !== 'progress';
    resultView.hidden = view !== 'result';
  }

  function showError(message) {
    errorEl.textContent = message;
    errorEl.hidden = !message;
  }

  fileInput.addEventListener('change', () => {
    showError('');
    const file = fileInput.files[0];
    if (!file) {
      fileLabel.textContent = 'Tap to choose a file';
      uploadBtn.disabled = true;
      return;
    }
    fileLabel.textContent = `${file.name} (${UI.formatSize(file.size)})`;
    const ext = file.name.includes('.') ? file.name.split('.').pop().toLowerCase() : '';
    if (!ALLOWED_EXT.includes(ext)) {
      showError('Only PDF, PowerPoint, Word, PNG, JPG or WebP files can be shared.');
      uploadBtn.disabled = true;
      return;
    }
    if (file.size > MAX_BYTES) {
      showError('That file is over 50 MB.');
      uploadBtn.disabled = true;
      return;
    }
    uploadBtn.disabled = false;
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const file = fileInput.files[0];
    if (!file) return;

    showError('');
    show('progress');
    progressBar.value = 0;
    progressText.textContent = 'Uploading… 0%';

    const data = new FormData();
    data.append('file', file);

    xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/files');
    xhr.responseType = 'json';

    xhr.upload.addEventListener('progress', (ev) => {
      if (!ev.lengthComputable) return;
      const pct = Math.round((ev.loaded / ev.total) * 100);
      progressBar.value = pct;
      progressText.textContent = pct < 100 ? `Uploading… ${pct}%` : 'Finishing…';
    });

    xhr.addEventListener('load', () => {
      const body = xhr.response || {};
      if (xhr.status === 201 && body.code) {
        currentUpload = body; // kept in memory: "Get a new code" works while this page is open
        // Keep the owner token so "My uploads" can manage it later, UNLESS this is a shared
        // computer: then the next person at this PC must not inherit control of the file.
        if (!$('shared-pc').checked) UploadsStore.add(body);
        showCode(body.code, body.expiresAt);
      } else {
        show('form');
        showError(body.error || `Upload failed (${xhr.status}).`);
      }
      xhr = null;
    });

    xhr.addEventListener('error', () => {
      show('form');
      showError('Network error. Check your connection and try again.');
      xhr = null;
    });

    xhr.addEventListener('abort', () => {
      show('form');
      xhr = null;
    });

    xhr.send(data);
  });

  $('cancel-btn').addEventListener('click', () => xhr && xhr.abort());

  function showCode(code, expiresAt) {
    codeEl.textContent = UI.formatCode(code);
    codeEl.classList.remove('expired');
    newCodeBtn.hidden = true;
    show('result');
    stopCountdown();
    stopCountdown = UI.startCountdown(countdownEl, expiresAt, () => {
      codeEl.classList.add('expired');
      newCodeBtn.hidden = false; // class started late? one tap, no re-upload
    });
  }

  newCodeBtn.addEventListener('click', async () => {
    if (!currentUpload) return;
    newCodeBtn.disabled = true;
    showError('');
    try {
      const { code, expiresAt } = await UploadsStore.newCode(currentUpload);
      showCode(code, expiresAt);
    } catch (err) {
      showError(err.message);
    } finally {
      newCodeBtn.disabled = false;
    }
  });

  $('again-btn').addEventListener('click', () => {
    stopCountdown();
    currentUpload = null;
    form.reset();
    fileLabel.textContent = 'Tap to choose a file';
    uploadBtn.disabled = true;
    showError('');
    show('form');
  });
})();
