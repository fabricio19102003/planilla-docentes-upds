// Same saved theme as the app, so a dark browser never flashes white.
// A file, not an inline script (Content-Security-Policy: script-src 'self'); precached by sw.js so it also runs offline.
try {
  var stored = localStorage.getItem('sipad-theme');
  var dark = stored === 'dark' || (stored !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', dark);
  document.documentElement.classList.toggle('light', !dark);
} catch (e) {}
