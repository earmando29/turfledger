# Proxmox DMZ LXC Deployment Runbook (Release-Only)

TurfLedger **never builds source code on your server**. GitHub Actions builds and publishes multi-arch (`linux/amd64`, `linux/arm64`) non-root distroless images to GitHub Container Registry (`ghcr.io/earmando29/turfledger`), and your Proxmox DMZ LXC only pulls pinned release tags.

---

## 1. One-Time Proxmox DMZ LXC Setup

Inside your isolated DMZ LXC (with Docker, Docker Compose, and `restic` installed):

```bash
mkdir -p /opt/turfledger/secrets /opt/turfledger/ops
cd /opt/turfledger
```

### A. Copy `docker-compose.yml` and `ops/` to the Server
Copy `docker-compose.yml` and the `ops/` backup scripts from the repo (no source code needed on the server).

### B. Create the 3 Docker Secret Files (`chmod 600`)
```bash
# 1. Strong PostgreSQL password
openssl rand -base64 32 > secrets/db_password.txt

# 2. 32-byte hex encryption key for TOTP 2FA secrets at rest
openssl rand -hex 32 > secrets/app_enc_key.txt

# 3. Cloudflare Tunnel token (Cloudflare Zero Trust -> Tunnels)
#    Route public hostname turf.peanutdevs.com -> http://turfledger-app:8080
echo -n "YOUR_CLOUDFLARE_TUNNEL_TOKEN" > secrets/cf_tunnel_token.txt

# Lock the secrets directory to root-only (700) and allow non-root containers (UID 70 / 65532) read-only access to their own mounted secret files
chmod 700 secrets
chmod 444 secrets/*.txt
```

### C. Public GHCR Pull (No Auth Required)
Because `earmando29/turfledger` and its GHCR package are public, `docker compose pull` works without `docker login`. *(If you ever switch the package back to private, log in once with a read-only `read:packages` PAT.)*

---

## 2. Deploy or Upgrade a Release

Pin the release version in `/opt/turfledger/.env`:

```bash
cat <<'EOF' > /opt/turfledger/.env
TURFLEDGER_VERSION=1.0.0
EOF

docker compose pull app
docker compose up -d
```

- Embedded `goose` SQL migrations run automatically on startup.
- Docker checks `/turfledger healthcheck` before marking the container healthy.
- The nightly demo reset scheduler automatically resets the isolated demo sandbox daily at `03:00 UTC` (`DEMO_RESET_CRON="0 3 * * *"`).

### Optional: Flip Media Storage to Cloudflare R2 / S3
By default, photos are stored on the local `media_data` Docker volume (`STORAGE_DRIVER=local`, zero extra RAM). To store photos in Cloudflare R2, MinIO, or Backblaze B2 instead, set these environment variables on the `app` service:
```env
STORAGE_DRIVER=s3
S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
S3_REGION=auto
S3_BUCKET=turfledger-media
S3_ACCESS_KEY_ID=...
S3_SECRET_ACCESS_KEY=...
```

---

## 3. Built-In Admin CLI Commands (Inside Running Container)

```bash
# Reset a forgotten owner/admin password (hashes with Argon2id + revokes old sessions + writes audit log)
docker compose exec app /turfledger reset-password --email owner@example.com --password "NewStrongPassword!"

# Reset and re-seed the isolated Portfolio Demo sandbox on demand (never touches real accounts)
docker compose exec app /turfledger reset-demo
```

---

## 4. Roll Back to a Previous Release

```bash
sed -i 's/TURFLEDGER_VERSION=.*/TURFLEDGER_VERSION=v0.5.5/' /opt/turfledger/.env
docker compose pull app
docker compose up -d
```

---

## 5. Automated 3-2-1 Nightly Backups & Monthly Restore Drill

1. Create `/opt/turfledger/secrets/restic_password.txt` (`chmod 600`) and `/opt/turfledger/backup.env` (`chmod 600`):
   ```bash
   RESTIC_REPOSITORY="sftp:backup@your-nas.lan:/backups/turfledger"
   RESTIC_PASSWORD_FILE="/opt/turfledger/secrets/restic_password.txt"
   # Optional Copy 3 (Offsite Cloud - Cloudflare R2 or Backblaze B2):
   # OFFSITE_RESTIC_REPOSITORY="s3:https://<account>.r2.cloudflarestorage.com/turfledger-backups"
   # AWS_ACCESS_KEY_ID="..."
   # AWS_SECRET_ACCESS_KEY="..."
   ```
2. Initialize the restic repository once (`source /opt/turfledger/backup.env && restic init`).
3. Install the systemd timer:
   ```bash
   chmod +x /opt/turfledger/ops/backup.sh /opt/turfledger/ops/restore-drill.sh
   cp /opt/turfledger/ops/turfledger-backup.service /etc/systemd/system/
   cp /opt/turfledger/ops/turfledger-backup.timer /etc/systemd/system/
   systemctl daemon-reload
   systemctl enable --now turfledger-backup.timer
   ```
4. Verify backups anytime with the automated restore drill (restores into an ephemeral PostgreSQL 17 container and verifies row counts + `audit_logs` immutability trigger):
   ```bash
   /opt/turfledger/ops/restore-drill.sh /var/backups/turfledger/turfledger.dump
   ```
