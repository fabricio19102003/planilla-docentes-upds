# Deploy UPDS Cobija safely on the UPDS VPS

UPDS Cobija runs as three private containers—PostgreSQL, FastAPI, and the React/Nginx app—behind the VPS host Nginx. Only the app container publishes a port, and it binds to loopback. Database migration is an explicit, fail-closed gate between an externally copied backup and application startup.

> **Naming.** The product is called **UPDS Cobija** (formerly SIPAD). Internal names keep `sipad` on purpose: database, compose project, images, containers, the nginx upstream, backup file names, environment variables and the domain `sipad.upds-cobija.cloud`.

> **Current gate:** do not deploy until the intended source changes and migration files are reviewed, committed, and identified by an immutable release tag.

## Quick path

1. Complete the [read-only VPS preflight](#read-only-vps-preflight).
2. Create `deploy/.env.production`, set mode `0600`, and replace every placeholder.
3. Build the immutable images with `deploy/scripts/build.sh`.
4. Run `deploy/scripts/deploy.sh`. It deliberately stops before migration and prints the fresh backup paths.
5. Copy the backup and checksum to approved encrypted external storage, verify them, and resume with the exact command printed by the script.
6. Install the host vhost only after `nginx -t` passes, then complete the [smoke checks](#smoke-checks).

## Architecture

| Boundary | Production decision |
|---|---|
| Public traffic | Host Nginx terminates TLS and proxies one dedicated hostname to `127.0.0.1:<APP_HOST_PORT>`. |
| Browser/API | App Nginx serves the Vite SPA and proxies `/api`, `/uploads`, `/health`, and `/ready` to FastAPI. |
| Database | PostgreSQL has no published host port and is reachable only on the internal Compose network. |
| Schema | Alembic runs separately, creates the complete runtime schema on an empty DB, and validates compatible legacy `create_all` tables without replacing their data. FastAPI refuses production startup unless the DB exactly matches the packaged Alembic head. |
| Database roles | Three roles ([Database roles](#database-roles-and-postgres-settings)): the bootstrap superuser (`POSTGRES_USER`: db container, backups, restores, one-time setup), an owner role that only Alembic uses (`migrate` service), and a runtime role with DML only for the backend and every worker. |
| Persistence | Dedicated volumes preserve PostgreSQL, uploads, private chat attachments, generated output, reports, contracts, schedules, retention letters, and in-app backups. |
| Release | Images use an immutable `IMAGE_TAG`; `latest` is rejected. |
| Rollback | Application image rollback is supported only after schema compatibility is proven. Database restore is a separate human-approved operation. |

## Files operators own

| File | Purpose |
|---|---|
| `deploy/.env.production` | Protected production values; never commit it. |
| `deploy/nginx/host-vhost.conf.example` | Template for the VPS host Nginx vhost. |
| `deploy/state/` | Local release pointers and pre-migration backups; ignored by Git and not an external backup. |
| `/etc/sipad-backup/`, `/usr/local/lib/sipad-backup/`, `/etc/cron.d/sipad-backup` | Scheduled-backup public key, settings, root-owned scripts and cron entries; installed once by the operator with `sudo` (see [Scheduled backups](#scheduled-backups)). |
| `deploy/nginx/app-nginx.conf`, `deploy/nginx/security-headers.conf` | App Nginx: compression, caching, security headers, rate limits, real client address (see [Edge hardening](#edge-hardening-app-nginx)). |
| `deploy/db-roles.env.example`, `deploy/operators/db-roles-setup.sh`, `deploy/sql/db-roles-setup.sql`, `deploy/sql/db-roles-rollback.sql` | The four database-role variables to copy into the protected environment file, the operator script that sets the roles up (and undoes them) and the SQL it runs (see [Database roles](#database-roles-and-postgres-settings)). |
| `deploy/sql/app-role-timeouts.sql` | Per-role `statement_timeout` / `idle_in_transaction_session_timeout`, run by the operator (see [Role timeouts](#role-timeouts-sql-for-you-to-run)). |
| External backup location | Encrypted storage outside the VPS, with retention and access controls defined by the operator. |

## Prepare the production environment

```bash
cp deploy/.env.production.example deploy/.env.production
chmod 600 deploy/.env.production
```

Resolve these human inputs before continuing:

- `<SIPAD_HOSTNAME>`: a dedicated project-specific DNS name.
- `<UNUSED_LOOPBACK_PORT>`: confirm it is unused on the live VPS.
- `<IMMUTABLE_RELEASE_TAG>`: a reviewed Git tag or commit-derived release identifier, never `latest`.
- PostgreSQL, JWT, bootstrap, and optional email secrets.
- Approved encrypted external backup destination and retention policy.

Generate URL-safe database/JWT secrets. PostgreSQL requires at least 32 URI-safe random
characters; JWT requires at least 32 random bytes (64 hexadecimal characters):

```bash
openssl rand -hex 32
openssl rand -hex 48
```

Do not reuse the development bootstrap passwords documented in `README.md`. Bootstrap
passwords require at least 16 characters with uppercase, lowercase, and a digit; generate
them with an approved password manager rather than the hexadecimal commands above. For a
new empty database, set a unique `ADMIN_DEFAULT_PASSWORD`. After the first administrator
changes it, clear the environment value and redeploy. `DOCENTE_DEFAULT_PASSWORD` must also
be unique and temporary.

The database uses three roles. Copy the four `DB_RUNTIME_*` / `DB_MIGRATOR_*` lines of `deploy/db-roles.env.example` into the protected environment file and replace the placeholders: two different role names that are not `POSTGRES_USER`, and two different passwords of at least 32 characters from `A-Z a-z 0-9 . _ ~ -` (`openssl rand -hex 24`). `deploy/scripts/preflight.sh` rejects missing, equal or weak values. On an existing server follow [the switch](#the-switch-on-the-running-server) before the next deploy; on a new server follow [new server](#new-server).

Email remains disabled until the provider key and verified sender are ready. Never enable `EMAIL_TEST_MODE` without a dedicated test recipient.

### Exam system sign-in (optional)

UPDS Cobija can hand logged-in staff and students over to the exam system with a ticket valid for
60 seconds, signed with ES256 (P-256). UPDS Cobija keeps the private key; the exam system only
receives the public half. The "Exámenes" entries stay visible, but they answer with a plain
"not configured" message until both settings below are set.

```bash
openssl ecparam -name prime256v1 -genkey -noout | openssl pkcs8 -topk8 -nocrypt -out exams-sso-private.pem
openssl ec -in exams-sso-private.pem -pubout -out exams-sso-public.pem
chmod 600 exams-sso-private.pem
```

| Setting | Where | Value |
|---|---|---|
| `EXAMS_SSO_PRIVATE_KEY` | UPDS Cobija (`deploy/.env.production`) | Contents of `exams-sso-private.pem`. In an env file write it on one line with `\n` between lines (`awk 'NF {printf "%s\\n", $0}' exams-sso-private.pem`). Never log, commit or share it. |
| `EXAMS_BASE_URL` | UPDS Cobija (`deploy/.env.production`) | Public URL of the exam system, for example `https://examenes.example.edu`; a trailing `/` is ignored. |
| `SIPAD_SSO_PUBLIC_KEY` | Exam system | Contents of `exams-sso-public.pem` (public, safe to share). |
| `SIPAD_BASE_URL` | Exam system | Public URL of UPDS Cobija. |

### Exam system integration API (optional)

The exam system also calls UPDS Cobija server to server (courses, rosters, session status and notices) under
`/api/integrations/exams/v1/`. Every call is signed with a secret both sides share, so nothing is open without it:
until `EXAMS_INTEGRATION_SECRET` is set, those endpoints answer `503 integración no configurada`.

```bash
openssl rand -hex 32   # the value of EXAMS_INTEGRATION_SECRET, the same on both sides
```

| Setting | Where | Value |
|---|---|---|
| `EXAMS_INTEGRATION_SECRET` | UPDS Cobija (`deploy/.env.production`) and the exam system | The same random value on both sides. Never log, commit or share it. Rotate by changing both. |
| `SIPAD_INTEGRATION_URL` | Exam system | Optional, defaults to `SIPAD_BASE_URL`. |

The request format, the endpoints and a signature test vector are in `docs/integraciones/examenes.md`.

Delete `exams-sso-private.pem` from the machine where it was generated once it is stored in
the protected environment file. To rotate the key, generate a new pair and update both sides.

## Read-only VPS preflight

The two VPS reports are historical. Certificate renewal, ports, capacity, services, and the existing application must be verified again without changing the server.

From a trusted workstation:

```bash
ssh <SSH_TARGET> 'hostname; date -u; uptime; df -h; free -h'
ssh <SSH_TARGET> 'docker version; docker compose version; docker ps --format "table {{.Names}}\t{{.Ports}}\t{{.Status}}"'
ssh <SSH_TARGET> 'sudo nginx -t; sudo certbot certificates; sudo ufw status verbose'
ssh <SSH_TARGET> 'systemctl is-active nginx docker fail2ban; systemctl is-enabled certbot.timer unattended-upgrades'
```

After cloning the reviewed release and creating the protected environment file on the VPS, run the bundled read-only check:

```bash
deploy/scripts/vps-preflight-readonly.sh
```

Confirm manually:

- DNS for `<SIPAD_HOSTNAME>` resolves to the intended VPS.
- The documented certificates have actually renewed and the new hostname has a valid certificate.
- `<APP_HOST_PORT>` is unused and does not conflict with the existing UPDS project.
- Disk has room for images, database growth, generated payroll files, and two full backup generations.
- `/srv/apps/<SIPAD_APP_DIRECTORY>` ownership is restricted to the deployment account.
- No PostgreSQL port is exposed publicly.
- Existing host vhosts remain intact; never remove or replace another project's vhost as a shortcut.

## First deploy

Clone or check out only an immutable reviewed release under `/srv/apps/<SIPAD_APP_DIRECTORY>`. The normal preflight rejects a dirty checkout.

```bash
deploy/scripts/build.sh
deploy/scripts/deploy.sh
```

The first `deploy.sh` invocation:

1. Builds images unless `SKIP_BUILD=1` was explicitly supplied.
2. Starts PostgreSQL and waits for health.
3. Stops application traffic.
4. Creates a custom-format PostgreSQL backup plus SHA-256 checksum.
5. Exits **before migration** with a resume command.

Copy both generated files outside the VPS and verify the external checksum. Then run the exact resume command printed by the script. Its shape is:

```bash
SKIP_BUILD=1 \
PREMIGRATION_BACKUP_PATH='<FRESH_LOCAL_BACKUP_PATH>' \
CONFIRM_EXTERNAL_BACKUP=YES \
deploy/scripts/deploy.sh
```

The resumed deployment verifies the portable basename-only checksum manifest and backup
age, runs `alembic upgrade head`, proves `alembic current` is the head packaged in that
image, starts backend and app, and checks loopback readiness. The expected revision is read
from the packaged Alembic graph; operators do not maintain a hardcoded revision value.

### Host Nginx and TLS

Copy `deploy/nginx/host-vhost.conf.example` to a new project-specific host vhost and replace both placeholders. Do not edit another project's file.

```bash
sudo nginx -t
sudo systemctl reload nginx
```

Obtain or expand the certificate using the VPS's established Certbot procedure only after DNS resolves. Run `nginx -t` again before every reload.

## Upgrade

1. Review and tag the release; do not deploy a dirty checkout.
2. Update `IMAGE_TAG` in the protected environment file.
3. Run `deploy/scripts/deploy.sh`.
4. Copy and verify the newly generated backup externally.
5. Resume with the printed command.
6. Complete smoke checks before allowing payroll operations.

The application is intentionally stopped across the backup/migration boundary. This favors data integrity over zero-downtime deployment.

## Smoke checks

Run from the VPS loopback first, then through the public TLS hostname:

```bash
curl --fail --silent http://127.0.0.1:<APP_HOST_PORT>/health
curl --fail --silent http://127.0.0.1:<APP_HOST_PORT>/ready
curl --fail --silent https://<SIPAD_HOSTNAME>/health
curl --fail --silent https://<SIPAD_HOSTNAME>/ready
curl --fail --head https://<SIPAD_HOSTNAME>/login
```

Then verify through the UI with non-destructive actions:

- Login and forced-password-change behavior.
- SPA deep-link refresh, for example `/login` and `/portal`.
- Existing teacher photo retrieval through `/uploads`.
- Read-only history, reports, and planilla detail for an already verified period.
- No planilla generation, approval, publication, email, or destructive restore during smoke testing.

Inspect bounded logs without exposing environment values:

```bash
docker compose --env-file deploy/.env.production -f deploy/compose.production.yml ps
docker compose --env-file deploy/.env.production -f deploy/compose.production.yml logs --tail=100 backend app db
```

## External backup and restore drill

`deploy/state/backups` and the in-app backup volume are **not** disaster recovery because they live on the same VPS. The daily encrypted, off-VPS, restore-verified backup is described in [Scheduled backups](#scheduled-backups); the steps below are the per-migration safety copy.

For every migration:

1. Create the custom-format backup with `deploy/scripts/backup.sh`.
2. Copy the `.dump` and `.sha256` to approved encrypted external storage.
3. Keep both files in the same directory and verify the portable manifest after transfer:
   `sha256sum --check <BACKUP_BASENAME>.dump.sha256`.
4. Record release tag, Alembic revision, timestamp, and retention expiry without recording secrets.

At least once before production, restore into an isolated disposable PostgreSQL instance—not the live DB—and prove:

```bash
createdb <ISOLATED_RESTORE_DATABASE>
pg_restore --exit-on-error --no-owner --no-acl \
  --dbname=<ISOLATED_RESTORE_DATABASE> <BACKUP_FILE>
```

Validate row counts/invariants, Alembic revision, authentication, and representative read-only payroll queries. Delete the isolated instance according to the data-handling policy. If the drill target is the database the application will use, run `deploy/operators/db-roles-setup.sh apply` after the restore and before starting the backend (`--no-owner --no-acl` restores carry no owner and no grants; see [Database restore boundary](#database-restore-boundary)).

## Edge hardening (app Nginx)

`deploy/nginx/app-nginx.conf` (plus the header list in `deploy/nginx/security-headers.conf`, copied into the image) is the only place the browser-facing hardening lives, so it travels with every proxy in front of the app. The host vhost needs **no change**; it only has to keep forwarding the peer it saw in `X-Forwarded-For` (`proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`, already in the production vhost and in `host-vhost.conf.example`).

| Concern | Behaviour |
|---|---|
| Compression | `gzip` for HTML, JS, CSS, JSON (including API responses), SVG and the web manifest. The frontend image also prebuilds `.gz` copies and Nginx serves them with `gzip_static`, so the 2.9 MB entry bundle is not compressed on every first visit. |
| Caching | One `Cache-Control` per response: `public, max-age=31536000, immutable` for `/assets/*` (hashed names), `no-cache` for `index.html`, SPA routes, `/sw.js`, `/manifest.webmanifest` and icons. API responses keep the backend's own header. |
| Security headers | `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` (camera, microphone, geolocation, payment, USB off) and an enforced `Content-Security-Policy` (plus `Reporting-Endpoints`) on every response, errors included. HSTS stays on the host vhost. |
| Login rate limit | `/api/auth/login` and `/api/student-portal/auth/login`: per real client address, one counter for staff (20 requests/min) and one for students (60 requests/min, burst 200 and up to 250 connections, because a whole campus shares one address; each student also has a limit of 5 failed first accesses). Check the staff burst in `deploy/nginx/app-nginx.conf`. Excess gets `429` with `{"detail": "Demasiados intentos. ..."}` and `Retry-After: 60`. |
| Connection limit | 150 in-flight requests per address on `/api/` and `/uploads/` (static files are not counted). |
| Client address | The last `X-Forwarded-For` entry sent by the host Nginx (loopback/private peers only) becomes the client address. Whatever the browser sent before it is discarded, and the backend receives `X-Forwarded-For` and `X-Real-IP` set to that single address. |

**Why these numbers.** About 40 people share one campus NAT address. 40 people mistyping a password once each is 80 attempts in the first minute, and the burst of 80 lets all of them through; 20/min refills from there. A script on one address is held to ~28,800 attempts/day instead of unlimited. This is per address only; per-account lockout and a random password per teacher are separate work (audit C3). The connection limit is ~40 users x 3-4 parallel calls and stays below what the backend can serve (2 workers x 40 threads).

**Watching it.** Rejections are `warn` lines in the app container log:

```bash
docker compose --env-file deploy/.env.production -f deploy/compose.production.yml logs --since 1h app | grep -E 'limiting (requests|connections)'
```

**CSP.** Enforced: `script-src 'self'` (no inline scripts; the theme bootstrap and the launch retry are files in `frontend/public/`), `style-src 'self' 'unsafe-inline'` (React style props), `connect-src 'self' https://examenes.upds-cobija.cloud` (the exams hand-off probe; if the production exams URL ever changes, edit that one line or every hand-off fails; `npm run test:csp` checks it against compose) and `object-src blob:` (PDF preview). Browsers send violations to `POST /api/csp-reports` (rate-limited, 8 KB, always 204); the backend logs one line per report with the directive, the blocked origin and the page path without query or ids. To read them, run the `logs` command shown under "Watching it" below on the `backend` service and filter for `CSP violation`. `frontend/e2e/support/csp-run.sh` runs the CSP browser suite behind the real nginx config.

**Backend trust of `X-Forwarded-For`.** `--forwarded-allow-ips` is now `${BACKEND_FORWARDED_ALLOW_IPS:-*}`. With `*` uvicorn believes the header from anyone who can reach port 8000; today only the app Nginx can (the port is not published and the Compose networks hold only this stack), and that Nginx always overwrites the header, so a spoofed `X-Forwarded-For` from a browser never reaches the backend as `request.client.host`. To narrow it to the app container, set `BACKEND_FORWARDED_ALLOW_IPS=<app container IP>` in the protected environment file (exact addresses, comma-separated; uvicorn 0.30 does not accept CIDR). Docker may assign a new address when the container is recreated, and a wrong value is fail-safe (the backend then logs the Nginx address instead of the user's), so pin it only together with a static address for the `app` service; that network change is a Phase 1 item.

**Verify after deploy** (from the VPS, through the loopback port):

```bash
curl -sI -H 'Accept-Encoding: gzip' http://127.0.0.1:<APP_HOST_PORT>/ | grep -iE 'content-encoding|cache-control|x-frame|x-content-type|referrer|permissions|content-security'
curl -sI -H 'Accept-Encoding: gzip' http://127.0.0.1:<APP_HOST_PORT>/assets/<HASHED_FILE>.js | grep -iE 'content-encoding|cache-control'
```

Check the packaged files with `nginx -t` (`app-nginx.conf` is the container's full `nginx.conf` and the upstream name must resolve):

```bash
docker run --rm --add-host backend:127.0.0.1 \
  -v "$PWD/deploy/nginx/app-nginx.conf:/etc/nginx/nginx.conf:ro" \
  -v "$PWD/deploy/nginx/security-headers.conf:/etc/nginx/snippets/security-headers.conf:ro" \
  nginx:1.27.4-alpine3.21 nginx -t
```

Nginx drops server-level `add_header` lines in any location that defines its own, so the locations that set `Cache-Control` include the snippet again; keep that when adding a location with `add_header`.

## Scheduled backups

The daily backup runs on the **host**, as root, outside Compose, so it survives a broken release. `POST /api/admin/backup` no longer runs `pg_dump` inside a request: it answers `410` and points here (the backup page's old files can still be listed, downloaded and deleted).

```text
pg_dump -Fc (inside sipad-db-1)  ->  gpg public-key encryption  ->  /var/backups/sipad  ->  retention 14d/8w/6m  ->  off-VPS copy
```

- The database password never leaves the container: the dump runs through `docker exec`, and `POSTGRES_USER`/`POSTGRES_DB` are expanded by the container's own shell. The plaintext dump only exists in a pipe.
- Files are `sipad-<UTC>.dump.gpg` plus a `.sha256`, mode 0600 in a 0700 directory. Retention keeps the newest backup of each of the last 14 days, 8 ISO weeks and 6 months (up to 24 files); anything else the script created is deleted, unrelated files never.
- **Encryption uses a public key only.** The private key must never be on the VPS: anyone who can read the VPS could then read every backup and every off-VPS copy. `age` is supported as an optional alternative (`sudo apt install age`, `BACKUP_ENCRYPTION=age`, recipients file from `age-keygen`); gpg is the default because it is already installed.

### Setup (once)

**1. On your own computer, not the VPS**, create the key pair. `never` matters: an expired key makes every backup fail.

```bash
gpg --quick-generate-key 'UPDS Cobija backups <backups@example.edu>' default default never
gpg --armor --export backups@example.edu > sipad-backup-recipient.pub           # public: goes to the VPS
gpg --armor --export-secret-keys backups@example.edu > sipad-backup-private.asc  # PRIVATE: see below
gpg --fingerprint backups@example.edu                                             # write the fingerprint down
```

Keep `sipad-backup-private.asc` and its passphrase in at least two places that are not the VPS (password manager and an offline copy). Losing it makes every backup unreadable; a copy on the VPS defeats the encryption.

**2. On the VPS**, with `sudo`: install the public key, then root-owned copies of the scripts. Never schedule a root job that runs files a deploy account can edit.

```bash
scp sipad-backup-recipient.pub <SSH_TARGET>:/tmp/
# then on the VPS, from the checked-out release:
sudo install -d -m 0755 /etc/sipad-backup /usr/local/lib/sipad-backup
sudo install -m 0644 /tmp/sipad-backup-recipient.pub /etc/sipad-backup/recipient.pub
sudo install -m 0755 -o root -g root \
  deploy/scripts/backup-common.sh deploy/scripts/backup-cron.sh deploy/scripts/verify-restore.sh \
  /usr/local/lib/sipad-backup/
sudo tee /etc/sipad-backup/backup.env >/dev/null <<'CONF'
SIPAD_DB_CONTAINER=sipad-db-1
BACKUP_DIR=/var/backups/sipad
BACKUP_RECIPIENT_FILE=/etc/sipad-backup/recipient.pub
OFFSITE_COMMAND=
CONF
sudo chmod 0600 /etc/sipad-backup/backup.env
```

`gpg --show-keys /etc/sipad-backup/recipient.pub` must show the fingerprint you wrote down.

**3. Run both once by hand** and read the output:

```bash
sudo /usr/local/lib/sipad-backup/backup-cron.sh
sudo /usr/local/lib/sipad-backup/verify-restore.sh
```

**4. Schedule them** (daily 02:15 backup, Sunday 03:45 restore check, server time) and rotate the log:

```bash
sudo tee /etc/cron.d/sipad-backup >/dev/null <<'CRON'
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
MAILTO=<YOUR_EMAIL_OR_EMPTY>
15 2 * * * root /usr/local/lib/sipad-backup/backup-cron.sh >>/var/log/sipad-backup.log 2>&1 || echo "sipad backup FAILED: see /var/log/sipad-backup.log"
45 3 * * 0 root /usr/local/lib/sipad-backup/verify-restore.sh >>/var/log/sipad-backup.log 2>&1 || echo "sipad restore verification FAILED: see /var/log/sipad-backup.log"
CRON
sudo chmod 0644 /etc/cron.d/sipad-backup
sudo tee /etc/logrotate.d/sipad-backup >/dev/null <<'ROTATE'
/var/log/sipad-backup.log {
    monthly
    rotate 12
    compress
    missingok
    notifempty
}
ROTATE
```

Every failure is one `ERROR` line in `/var/log/sipad-backup.log` (and in syslog: `journalctl -t sipad-backup -t sipad-verify -p err`) and a non-zero exit, which makes cron send the `echo` text to `MAILTO` if the VPS has a mail agent. Without one, read `/var/backups/sipad/last_backup.status` and `last_verify.status` (`result=ok|failed`, timestamp) from whatever monitoring you have.

### Off-VPS copy

Disabled by default: each run logs `WARN ... OFFSITE COPY IS DISABLED`, because a backup that lives on the same disk does not survive losing the server. Enable it with `OFFSITE_COMMAND` in `/etc/sipad-backup/backup.env`: a shell command run with the encrypted file as `$1` and its checksum as `$2`. If it exits non-zero the run fails.

```bash
# rsync over SSH with a dedicated key (sudo ssh-keygen -t ed25519 -N '' -f /etc/sipad-backup/offsite_ed25519; authorise its .pub on the backup host)
OFFSITE_COMMAND='rsync -a --chmod=F600 -e "ssh -i /etc/sipad-backup/offsite_ed25519 -o BatchMode=yes" "$1" "$2" backup@backup-host.example:/srv/sipad-backups/'
# scp
OFFSITE_COMMAND='scp -i /etc/sipad-backup/offsite_ed25519 -o BatchMode=yes -q "$1" "$2" backup@backup-host.example:/srv/sipad-backups/'
# rclone (configure the remote once with `sudo rclone config`; use a bucket key that can write but not delete)
OFFSITE_COMMAND='rclone copyto "$1" "offsite:sipad-backups/$(basename "$1")" && rclone copyto "$2" "offsite:sipad-backups/$(basename "$2")"'
```

The SSH or rclone credential has to live on the VPS, so scope it on the destination to adding files only. The script never deletes remotely and `rsync --delete` is deliberately not used: a mirror would also erase the remote copy the day the local directory is lost. Apply 14/8/6 on the destination (a lifecycle rule or a cron there).

### RPO and RTO

| | Value | Basis |
|---|---|---|
| RPO | up to 24 h | one dump per day; no WAL archiving or point-in-time recovery yet (Phase 1). Without the off-VPS copy, losing the server loses everything since the last migration backup. |
| RTO | target 2 h | on the 49 MB QA copy a backup takes ~2 s and a verified restore ~8 s; the rest is provisioning a PostgreSQL, fetching the private key and redeploying. Confirm it with the first drill below and write the measured time here. |

### What the weekly check proves, and the drill

The VPS has no private key, so the weekly job (`verify-restore.sh`) cannot decrypt. It checks that the newest encrypted file is less than 30 h old, matches its SHA-256 and is addressed to the configured key, then streams a **fresh** `pg_dump -Fc` of the live database into a throwaway PostgreSQL container (no network, memory-capped, same image as the database) and requires `pg_restore --exit-on-error` to succeed, the number of public tables to equal the live database, and rows in `users`, `students`, `teachers` and `alembic_version`. It proves the backup pipeline and the database restore; it does not prove the encrypted file decrypts. It restores into a throwaway database, so it neither needs nor checks the application roles: a restore over production does, see [Database restore boundary](#database-restore-boundary) (rerun `deploy/operators/db-roles-setup.sh apply` before starting the backend).

That last link is the operator drill. **Once a month, on your computer** (needs Docker, gpg and the private key), restore a copy fetched from the off-VPS location:

```bash
deploy/scripts/verify-restore.sh --file sipad-<UTC>.dump.gpg
```

It decrypts with your keyring, restores into a throwaway container and prints `Restore drill OK: tables=... users=...`. For `.age` files add `--identity <age private key file>`. Restoring over production remains the human-approved procedure in [Database restore boundary](#database-restore-boundary).

`deploy/scripts/test-backup-restore.sh` exercises all of the above (encryption, failure paths, retention, off-VPS command, verification, drill) against a disposable database container: `SIPAD_DB_CONTAINER=sipad-qa-db deploy/scripts/test-backup-restore.sh`.

## Database roles and Postgres settings

The application no longer connects as a superuser (phase2-hardening S1). Three roles, each with a password from the protected environment file:

| Role | Variables | Used by | Can |
|---|---|---|---|
| Bootstrap superuser | `POSTGRES_USER`, `POSTGRES_PASSWORD` | the db container, `backup.sh`, `backup-cron.sh`, `verify-restore.sh`, `db-roles-setup.sh` | everything; the application never connects as it |
| Owner (migrator) | `DB_MIGRATOR_USER`, `DB_MIGRATOR_PASSWORD` | only the `migrate` Compose service, i.e. `alembic upgrade head` inside `deploy/scripts/migrate.sh` | owns every object of schema `public`; DDL; not a superuser, cannot create roles or databases |
| Runtime | `DB_RUNTIME_USER`, `DB_RUNTIME_PASSWORD` | `backend` (every uvicorn worker), `notifications_worker`, `official_whatsapp_worker` | `SELECT/INSERT/UPDATE/DELETE` on tables, `USAGE/SELECT/UPDATE` on sequences, `EXECUTE` on functions; no DDL, no `TRUNCATE`, no `CREATE` in `public`, not a superuser, owns nothing |

Tables and sequences that Alembic creates later are granted to the runtime role automatically (`ALTER DEFAULT PRIVILEGES FOR ROLE <owner>`), so a migration needs no extra grant. Objects created by the bootstrap superuser are not covered: never run DDL as `POSTGRES_USER`; use a migration.

What the application does that the runtime role must be able to do was checked in the code: no `TRUNCATE`, `SET ROLE` or `DISABLE TRIGGER`, and no DDL outside Alembic once `AUTO_SCHEMA_BOOTSTRAP=false` (production refuses to start otherwise; `create_all()` and the `ALTER TABLE` compatibility path only run in development). `pg_advisory_xact_lock` and `LOCK TABLE ... SHARE ROW EXCLUSIVE MODE` (designation bootstrap) work with these privileges. Do not set `AUTO_SCHEMA_BOOTSTRAP=true` in production: it would need the owner role.

### What the operator script does

`deploy/operators/db-roles-setup.sh` runs on the VPS from the release checkout. It reads the role names and passwords from the protected environment file (mode 600), sends them to `psql` inside the db container on stdin, and never prints or traces them. It prints counts and yes/no flags only.

| Command | Effect |
|---|---|
| `db-roles-setup.sh check` | Read-only report (lines `before.<key>=N`): are the roles there, how many tables/sequences/functions are not yet owned by the owner role, does the runtime role miss any privilege, is `pg_stat_statements` preloaded, does the running db container match the compose configuration. When the roles or grants are missing (a new server, a restore) it ends with a line telling you to run `apply`. |
| `db-roles-setup.sh apply --dry-run` | Runs the whole setup in one transaction and rolls it back; prints the counts before and after. |
| `db-roles-setup.sh apply` | Creates the roles (once), moves ownership of every application object in `public` from the bootstrap user to the owner role (objects of `pg_trgm` and `pg_stat_statements` stay), grants the runtime role, sets the default privileges and the runtime role's `statement_timeout` (30 s) and `idle_in_transaction_session_timeout` (60 s), and creates `pg_stat_statements`. One transaction; a rerun changes nothing; it refuses unless Alembic is at the head packaged in the backend image (`--expected-head REV` overrides). That head is read with `docker compose run` from the backend image named by `IMAGE_TAG` in the protected environment file, so that image must exist locally (it does after a deploy; after a restore on a fresh machine pass `--expected-head` or load the image first). The runtime role keeps only `SELECT` on `alembic_version`: the application reads it at startup and never writes it. Options: `--reset-passwords` (rotation), `--monitor-role NAME` (grants `pg_read_all_stats` to an existing role), `--empty-database` (new server). |
| `db-roles-setup.sh apply-db-settings` | The one deliberate restart of the database: see step 3 below. |
| `db-roles-setup.sh rollback [--dry-run] [--drop-roles]` | Gives every object back to the bootstrap user and removes all privileges and default privileges of both roles. |

### The switch on the running server

Order matters: **operator steps first, then the normal deploy.** The running application keeps working through steps 1-4 because it still connects as the bootstrap superuser.

1. Add the four variables to the protected environment file (see [Prepare the production environment](#prepare-the-production-environment)) and run `deploy/scripts/preflight.sh`. Until they are there, `docker compose ... up` for backend or workers fails at interpolation before it changes anything.
2. Take a fresh backup and copy it outside the VPS, exactly as for a migration: `deploy/scripts/backup.sh`, then copy the file and its `.sha256`.
3. Apply the database settings. This recreates **only** the `db` service from the new compose file (`shared_preload_libraries=pg_stat_statements`, `pg_stat_statements.track=top`, `log_min_duration_statement=500`, a `log_line_prefix` with time, pid, user and database), keeps the data volume, waits for health, creates the extension and checks that it works:

   ```bash
   PREMIGRATION_BACKUP_PATH='<FRESH_LOCAL_BACKUP_PATH>' CONFIRM_EXTERNAL_BACKUP=YES \
     deploy/operators/db-roles-setup.sh apply-db-settings
   ```

   The database is unavailable for roughly **20-40 seconds** (PostgreSQL stop and start); requests fail with 5xx meanwhile and the backend reconnects by itself (`pool_pre_ping`). Run it at a quiet moment. It refuses without the same backup gate as `migrate.sh`. When the running container already matches the compose file (a second run), it says so and restarts nothing.
4. Set the roles up:

   ```bash
   deploy/operators/db-roles-setup.sh check
   deploy/operators/db-roles-setup.sh apply --dry-run
   deploy/operators/db-roles-setup.sh apply
   deploy/operators/db-roles-setup.sh check
   ```

   `apply` takes brief locks on the application tables (it waits at most 15 s for each and then fails without changing anything; rerun it at a quieter moment). Expected final `check` (every report line carries the prefix `before.`; the two `db.` lines have none): every `before.*_not_owned_by_owner=0`, `before.runtime_tables_missing_dml=0`, `before.runtime_tables_extra_privileges=0`, `before.runtime_alembic_version_not_read_only=0`, `before.runtime_can_create_in_public=0`, `before.default_privileges_ok=3`, `before.runtime_timeouts_set=1`, `db.pg_stat_statements_preloaded=yes`, `db.compose_config_matches_running_container=yes`, and no closing line asking for `apply`.
5. Deploy the release as usual (`deploy/scripts/deploy.sh`, or the supervised deploy worker). `backend`, `notifications_worker` and `official_whatsapp_worker` are recreated with the runtime URLs (the usual restart of a deploy). Migrations of that release run through `deploy/scripts/migrate.sh`, which now starts the `migrate` service as the owner role; its arguments, backup gate and checks did not change. **The deploy does not recreate `db`**: step 3 already applied the new `db` command, so its Compose config hash equals the one of the running container (`check` prints `db.compose_config_matches_running_container=yes`; the integration test proves that `compose up` leaves such a container alone). If that line says `no`, a deploy would restart the database: rerun step 3 first.
6. Verify: `check` again; the application login works; as the runtime role `CREATE TABLE`, `DROP TABLE`, `ALTER TABLE` and `CREATE ROLE` are refused; and the roles and the slowest statements look right:

   ```bash
   docker exec -i sipad-db-1 sh -c 'exec psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<'SQL'
   select rolname, rolsuper, rolcreaterole, rolcreatedb from pg_roles where rolname like 'sipad\_%' or rolsuper;
   select s.query, s.calls, round(s.total_exec_time) as total_ms from pg_stat_statements s order by s.total_exec_time desc limit 10;
   SQL
   ```

**Downtime estimate.** Step 3: database down about 20-40 s. Step 4: none (the application still uses the bootstrap user; only brief table locks). Step 5: the usual deploy restart of backend and workers, with no extra downtime for the database.

**Supervised migrations and the deploy worker.** Nothing in `/usr/local/sbin/sipad-deploy` or in the `~/sipad-supervised-migrate-<name>` operators has to change: they call `deploy/scripts/migrate.sh` (same interface) and `compose up` for backend, app and workers, which no longer touches `db`. The one condition: a migration is never run as `docker compose ... run backend alembic upgrade head` (the backend runs as the runtime role and would fail with `permission denied`); always through `migrate.sh` or `docker compose ... run --rm --no-deps migrate`.

### New server

On an empty database the owner role must exist before Alembic builds the schema. After the first `docker compose ... up -d db` and before `deploy.sh`:

```bash
deploy/operators/db-roles-setup.sh apply --empty-database
```

It creates the roles, `pg_trgm` and `pg_stat_statements`, the privileges and the default privileges, and refuses a database that already has tables (`The database is not empty`; use `apply` without the flag). The first `deploy.sh` then migrates as the owner role. The db container of a new server already starts with the new command, so `apply-db-settings` is not needed there. One more step: Alembic creates `alembic_version` after the setup, and the default privileges give the runtime role write access to it; run `deploy/operators/db-roles-setup.sh apply` once after the first deploy (it reads the head from the image of `IMAGE_TAG`) and `check` shows `before.runtime_alembic_version_not_read_only=0`.

### Rotate a password, or go back

Change the password in the protected environment file, run `db-roles-setup.sh apply --reset-passwords`, then recreate the services that use it (`docker compose ... up -d backend notifications_worker official_whatsapp_worker`; the owner password is only read by the next migration).

To go back to the bootstrap superuser everywhere, in reverse order:

1. Redeploy the previous release with its previous compose file and environment (the bootstrap URLs work again; a superuser needs no ownership). `rollback.sh` of an image keeps the current compose file and therefore keeps the roles.
2. Optional, to remove the roles: `deploy/operators/db-roles-setup.sh rollback --dry-run`, then `rollback` (add `--drop-roles` to drop both roles). Every object returns to the bootstrap user and all privileges and default privileges of both roles are removed, in one transaction. Do not run it while the application still uses the runtime role.
3. The previous release's compose file has no preload command, so deploying it (`deploy/scripts/deploy.sh` runs `compose up --detach db`) **recreates `db`** without the preload, with its old configuration: the database is down for about 20-40 s at that moment, `shared_preload_libraries` is empty again, `log_min_duration_statement` goes back to the default, and `pg_stat_statements` stays installed but unusable (reading it fails with `pg_stat_statements must be loaded via shared_preload_libraries`; the monitor's slow-query summary reports it as unavailable until the preload is back). Only `rollback.sh` of an image keeps the current compose file and therefore the preload. Sequence when you do go back with the previous compose: take and copy a fresh backup; deploy the previous release at a quiet moment. To come back to the current release later, do it in this order, before its deploy: take and copy a fresh backup, run `apply-db-settings` (backup gate included; it recreates `db` with the preload) and then `db-roles-setup.sh apply` (it recreates the roles if step 2 removed them and gives the schema back to the owner role), and only then deploy the current release. Deploying the current release first fails: after step 2 the owner role cannot read `alembic_version`, so `migrate.sh` stops with `permission denied` while the app is already down; without step 2 the deploy itself recreates `db` as an unannounced restart.

### Slow queries

With `log_min_duration_statement=500`, every statement slower than 500 ms is written to the db container log (`docker logs sipad-db-1`) with timestamp, pid and `user@database`. `pg_stat_statements` keeps per-statement totals since the last restart or `SELECT pg_stat_statements_reset()` (bootstrap superuser only); the monitor reads it as the bootstrap user or as a role granted `pg_read_all_stats` (`apply --monitor-role NAME`).

## Database connections and timeouts

PostgreSQL runs with `max_connections=100` (3 are reserved for superusers). Every Python process that imports `app.database` owns its own pool, so the budget is the sum over processes of `pool_size + max_overflow` (`DB_POOL_SIZE` + `DB_MAX_OVERFLOW`, 10 + 5 by default):

| Consumer | Processes | Connections each (pool + overflow) | Worst case |
|---|---|---|---|
| `backend` (uvicorn `--workers ${BACKEND_WORKERS:-2}`) | 2 | 15 | 30 |
| `notifications_worker` | 1 | 15 | 15 |
| `official_whatsapp_worker` | 1 | 15 | 15 |
| Alembic during deploy (the `migrate` service, owner role), `backup-cron.sh`, `verify-restore.sh` | 1 each, never together | 1 | 3 |
| Operator `psql` sessions | a few | 1 | 4 |
| **Total** | | | **67** of 97 usable |

The settings reach the `backend` container and, through `extends`, both workers, from the `.env` next to `deploy/compose.production.yml`; unset, each takes its default:

| Variable | Default | Meaning |
|---|---|---|
| `DB_POOL_SIZE` | `10` | Pooled connections per process. |
| `DB_MAX_OVERFLOW` | `5` | Extra connections per process while the pool is busy. |
| `DB_POOL_TIMEOUT` | `10` | Seconds a request waits for a connection before it gets a 503 with `Retry-After`. |
| `DB_STATEMENT_TIMEOUT_MS` | `30000` | `statement_timeout` of the app connections; `0` disables it. |
| `DB_IDLE_IN_TRANSACTION_TIMEOUT_MS` | `60000` | `idle_in_transaction_session_timeout` of the app connections; `0` disables it. |

Changing any of them needs `docker compose ... up -d backend notifications_worker official_whatsapp_worker` so the processes restart with the new values.

Rule: `BACKEND_WORKERS x (DB_POOL_SIZE + DB_MAX_OVERFLOW) + 15 + 15 + ~7 <= 97` (with the defaults, `BACKEND_WORKERS x 15 + 15 + 15 + ~7`). Each extra uvicorn worker costs 15. Raise a pool size only after recomputing it; a bigger pool only postpones exhaustion (audit C2), and a request that cannot get a connection within `DB_POOL_TIMEOUT` (10 s) fails fast instead of holding a thread for 30 s. See what is in use:

```bash
docker exec -i sipad-db-1 sh -c 'exec psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<'SQL'
show max_connections;
select state, count(*) from pg_stat_activity where datname = current_database() group by state order by 2 desc;
SQL
```

### Role timeouts (SQL for you to run)

The app sets `statement_timeout` (30 s) and `idle_in_transaction_session_timeout` (60 s) on its own connections. `db-roles-setup.sh apply` already stores the same two defaults on the runtime role, so every other session of that role gets them too; nothing more is needed after [the switch](#the-switch-on-the-running-server). `deploy/sql/app-role-timeouts.sql` does only that part, for a role that was set up some other way. It only runs two `ALTER ROLE ... SET` statements, does not create a role or change privileges, and requires the role name (it never defaults to the bootstrap superuser):

```bash
docker exec -i sipad-db-1 sh -c 'exec psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 -v app_role=<DB_RUNTIME_USER>' \
  < deploy/sql/app-role-timeouts.sql
```

It prints the two settings it stored. Verify from a **new** session, then restart the backend and workers so pooled connections pick it up:

```bash
docker exec -i sipad-db-1 sh -c 'exec psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atq' <<'SQL'
select rolname, rolconfig from pg_roles where rolname = '<DB_RUNTIME_USER>';
SQL
# expected: {statement_timeout=30s,idle_in_transaction_session_timeout=60s}
```

Exempt, on purpose: `pg_dump` (it disables both limits itself, which the backup relies on) and Alembic (`deploy/scripts/migrate.sh` passes `PGOPTIONS` so an index build is not cancelled at 30 s). A manual `psql` maintenance session that needs longer must run `SET statement_timeout = 0;` first. To undo: `ALTER ROLE <role> RESET statement_timeout;` and the same for `idle_in_transaction_session_timeout`.

## Rollback

### Application-only rollback

Use only when the older application is proven compatible with the current database schema and both previous images remain locally available:

```bash
CONFIRM_SCHEMA_COMPATIBLE=YES deploy/scripts/rollback.sh <PREVIOUS_IMMUTABLE_TAG>
```

The script creates a current safety backup, changes only backend/app images, and checks readiness. It does not modify the database. Update the protected `IMAGE_TAG` after a successful rollback.

### Database restore boundary

Do **not** assume Alembic downgrade or image rollback reverses destructive data changes. If the previous application cannot start against the current schema:

1. Keep application traffic stopped.
2. Preserve a new backup of the failed state.
3. Select the exact externally verified pre-migration backup.
4. Obtain explicit authorization for the target release and acceptable data-loss window.
5. Restore into an isolated database first and verify it.
6. Replace the production database only through the approved database recovery procedure.

No bundled script automatically restores production.

**After any restore over production, reapply the database roles before starting the backend.** The dump is taken and restored with `--no-owner --no-acl` (`backup.sh`, `verify-restore.sh`), so the restored tables belong to the user that ran `pg_restore` and carry no grant for the runtime role: the backend refuses to start (it cannot read `alembic_version`) and any query would fail with `permission denied`. A restore also brings back whatever the old `alembic_version` said, so give the head explicitly when the backend image is not at hand; read it with `SELECT version_num FROM alembic_version;` as the bootstrap user. With the db container up and the backend still stopped:

```bash
deploy/operators/db-roles-setup.sh check                       # prints a line asking for `apply` when the roles are not in place
deploy/operators/db-roles-setup.sh apply --expected-head <REVISION_OF_THE_RESTORED_DATABASE>
deploy/operators/db-roles-setup.sh check                       # every line as in "The switch on the running server", step 4
```

`apply` is idempotent and moves ownership to the owner role, grants the runtime role and sets the default privileges again; the roles themselves (and their passwords) are not part of the dump of one database, so on a restore into a new database it creates them from the protected environment file first. Only then start `backend`, `notifications_worker` and `official_whatsapp_worker`.

## Security and data boundaries

- `.dockerignore` excludes environments, backups, databases, spreadsheets, PDFs, tests, local agents, runtime data, and external real-data fixtures from all image contexts.
- The repository uses a committed synthetic designation fixture for automated tests. Real-data E2E inputs are external and explicitly opt-in; never add operational datasets to version control or image contexts. Historical Git objects require a separate sanitation procedure if repository-history removal is ever required.
- Containers drop Linux capabilities, use `no-new-privileges`, bounded logs/resources, and read-only filesystems where practical.
- App Nginx runs non-root; its PID and all client/proxy/FastCGI/uWSGI/SCGI temporary paths are under the container's writable `/tmp` tmpfs.
- PostgreSQL remains internal-only. The app port is loopback-only; host Nginx is the public boundary.
- Generated files are operational records. Include their volumes in backup, retention, access-control, and deletion policies.

## Operator checklist

- [ ] Reviewed commit and immutable release tag exist.
- [ ] Working tree is clean.
- [ ] Production environment is `0600` and contains no placeholders/default credentials.
- [ ] DNS, TLS renewal, port availability, disk, memory, Nginx, Docker, firewall, and existing apps are verified live.
- [ ] Images build and packaged Nginx configuration passes.
- [ ] Fresh database backup and checksum exist externally.
- [ ] Alembic gate passes before API startup.
- [ ] Loopback and public readiness checks pass.
- [ ] Non-destructive application smoke checks pass.
- [ ] Restore drill and rollback owner are documented.
- [ ] Scheduled backups installed, the off-VPS command enabled, and `last_backup.status` / `last_verify.status` report `result=ok`.
- [ ] Edge checks pass: gzip, one `Cache-Control`, security headers and the login `429`.

## Official WhatsApp billing rollout and rollback

Keep both official flags `false` until the sender is `ONLINE`, every configured
Content SID is an approved Utility template, Advanced Opt-Out is active, and
canonical HTTPS callback/media URLs resolve through the new vhost. Put Twilio
keys, Auth Token, sender, Content SID, capacity limits, and URLs only in the
private `deploy/.env.production` file; never put them in Git or logs.

For a controlled validation, deploy the API and `official_whatsapp_worker`, run
only a consented small cohort, confirm signed callback and repeated opaque PDF
`HEAD`/`GET` behavior, then inspect bounded worker logs without secrets. Do not
send Sandbox, email, or broad payroll notifications as a substitute.

To roll back: set both official flags to `false`, stop
`official_whatsapp_worker`, then run `docker compose --env-file deploy/.env.production -f deploy/compose.production.yml run --rm backend python -m app.workers.official_whatsapp_runner --rollback-unleased`. This cancels only unleased queued WhatsApp jobs, revokes only their bound media tokens, and preserves batches/events
for audit. There is no email fallback for readiness, opt-out, blocked, pending,
or ambiguous outcomes. These migrations are additive: image rollback is allowed
only after schema compatibility is proven; database restore remains the separate
approved backup-and-restore boundary documented above.
