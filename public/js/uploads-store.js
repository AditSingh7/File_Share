// uploads-store.js — remembers this device's uploads (and their owner tokens) in localStorage.
// That's the whole "account": clear the browser data and you lose control of the upload
// (it still auto-deletes on schedule).
//
// Also the small API client for the owner endpoints, shared by upload.js and my-uploads.js.
window.UploadsStore = (() => {
  const KEY = 'fileshare.uploads.v1';

  function readAll() {
    try {
      const list = JSON.parse(localStorage.getItem(KEY) || '[]');
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }

  function writeAll(list) {
    try {
      localStorage.setItem(KEY, JSON.stringify(list));
    } catch {
      // Private mode or storage full: uploads still work, just not manageable later.
    }
  }

  /** Uploads still within their lifetime, newest first. Expired ones are pruned. */
  function list() {
    const now = Date.now();
    const live = readAll().filter((u) => new Date(u.deleteAt).getTime() > now);
    writeAll(live);
    return live.sort((a, b) => new Date(b.deleteAt) - new Date(a.deleteAt));
  }

  function add({ id, ownerToken, fileName, size, deleteAt }) {
    const rest = readAll().filter((u) => u.id !== id);
    writeAll([{ id, ownerToken, fileName, size, deleteAt }, ...rest]);
  }

  function remove(id) {
    writeAll(readAll().filter((u) => u.id !== id));
  }

  function get(id) {
    return readAll().find((u) => u.id === id) || null;
  }

  // ---- owner API --------------------------------------------------------------------------

  async function call(method, upload, path = '') {
    const res = await fetch(`/api/files/${encodeURIComponent(upload.id)}${path}`, {
      method,
      headers: { Authorization: `Bearer ${upload.ownerToken}` },
      cache: 'no-store',
    });
    if (res.status === 404) {
      remove(upload.id); // gone on the server (expired/deleted): forget it here too
      const err = new Error('This upload no longer exists.');
      err.gone = true;
      throw err;
    }
    if (res.status === 204) return null;
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Something went wrong (${res.status}).`);
    return body;
  }

  return {
    list,
    add,
    remove,
    get,
    status: (upload) => call('GET', upload),
    newCode: (upload) => call('POST', upload, '/code'),
    destroy: async (upload) => {
      await call('DELETE', upload);
      remove(upload.id);
    },
  };
})();
