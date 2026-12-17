// A file, not an inline script (Content-Security-Policy: script-src 'self'); precached by sw.js so it also runs offline.
document.getElementById('retry').addEventListener('click', function () {
  location.reload();
});
// Back online: go straight to the page that was requested.
window.addEventListener('online', function () {
  location.reload();
});
