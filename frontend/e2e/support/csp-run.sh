#!/usr/bin/env bash
# Runs frontend/e2e/csp*.spec.ts against the PRODUCTION build served by the REAL deploy/nginx config (the dev server
# cannot send the CSP). Nothing is installed or written inside the repo:
#   1. `vite build` into a scratch directory (outDir) and stamp the service worker like `npm run build`;
#   2. a user-defined docker network with a stub `backend` (the pinned nginx image answering 202 on :8000) and the
#      app nginx (deploy/nginx/app-nginx.conf + security-headers.conf) published on 127.0.0.1 only;
#   3. Playwright with csp.playwright.config.ts against that address; everything is torn down at the end.
# Usage: frontend/e2e/support/csp-run.sh [playwright args...]
# CSP_SNIPPET=/path/to/security-headers.conf serves another header snippet (e.g. to watch the spec fail on a weaker one).
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
frontend=$(cd "$here/../.." && pwd)
deploy=$(cd "$frontend/../deploy" && pwd)
image=nginx:1.27.4-alpine3.21
snippet=${CSP_SNIPPET:-$deploy/nginx/security-headers.conf}

scratch=$(mktemp -d)
chmod 755 "$scratch"
suffix=$$
network=csp-e2e-$suffix
cleanup() {
  docker stop "csp-app-$suffix" "csp-backend-$suffix" >/dev/null 2>&1 || true
  docker network rm "$network" >/dev/null 2>&1 || true
  case "$scratch" in "${TMPDIR:-/tmp}"/*) rm -rf -- "$scratch" ;; esac
}
trap cleanup EXIT

cd "$frontend"
npx vite build --outDir "$scratch/dist" --emptyOutDir --logLevel warn
node scripts/stamp-sw.mjs "$scratch/dist"
chmod -R a+rX "$scratch/dist"

cat >"$scratch/backend.conf" <<'CONF'
events {}
http { server { listen 8000; location / { return 202; } } }
CONF
chmod 644 "$scratch/backend.conf"

docker network create "$network" >/dev/null
docker run -d --rm --name "csp-backend-$suffix" --network "$network" --network-alias backend \
  -v "$scratch/backend.conf:/etc/nginx/nginx.conf:ro" "$image" >/dev/null
port=$(python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')
docker run -d --rm --name "csp-app-$suffix" --network "$network" -p "127.0.0.1:$port:8080" \
  -v "$deploy/nginx/app-nginx.conf:/etc/nginx/nginx.conf:ro" \
  -v "$snippet:/etc/nginx/snippets/security-headers.conf:ro" \
  -v "$scratch/dist:/usr/share/nginx/html:ro" "$image" >/dev/null

for _ in $(seq 1 50); do
  curl -fsS -o /dev/null "http://127.0.0.1:$port/offline.html" 2>/dev/null && break
  sleep 0.2
done
curl -fsS -o /dev/null "http://127.0.0.1:$port/offline.html" || { docker logs "csp-app-$suffix" >&2; exit 1; }

CSP_BASE_URL="http://127.0.0.1:$port" CSP_E2E_DIST="$scratch/dist" CSP_E2E_OUTPUT="$scratch/results" \
  npx playwright test -c e2e/support/csp.playwright.config.ts "$@"
