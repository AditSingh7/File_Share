// about.js — fill in live limits and the report contact from the server's settings.
(async () => {
  try {
    const info = await (await fetch('/api/info')).json();
    for (const el of document.querySelectorAll('[data-info]')) {
      const value = info[el.dataset.info];
      if (value != null) el.textContent = value;
    }
    if (info.contactEmail) {
      const p = document.getElementById('report-text');
      p.textContent = 'If a code leads to something harmful or that shouldn\'t be shared, email ';
      const a = document.createElement('a');
      a.href = `mailto:${info.contactEmail}?subject=${encodeURIComponent('File Share report')}`;
      a.textContent = info.contactEmail;
      p.append(a, ' with the code, and the file will be removed.');
    }
  } catch {
    // Defaults in the HTML are fine if the request fails.
  }
})();
