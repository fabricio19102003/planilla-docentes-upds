// Apply the saved theme before React loads so a dark browser never flashes white.
// A file, not an inline script: the Content-Security-Policy allows scripts from 'self' only (deploy/nginx/security-headers.conf).
// It stays a blocking classic script at the top of <head> in index.html, so it runs before the first paint.
try {
  var stored = localStorage.getItem('sipad-theme');
  var dark = stored === 'dark' || (stored !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', dark);
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
} catch (e) {}
