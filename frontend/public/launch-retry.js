// Bundle never arrived (offline, stale chunk): React would have replaced the launch screen by now.
// A file, not an inline script (Content-Security-Policy: script-src 'self'); index.html loads it right after #root, before the app bundle.
setTimeout(function () {
  var retry = document.getElementById('sipad-launch-retry');
  if (!retry) return;
  document.getElementById('sipad-launch-slow').hidden = false;
  retry.hidden = false;
  retry.addEventListener('click', function (event) {
    event.preventDefault();
    location.reload();
  });
}, 12000);
