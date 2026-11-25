# Proxmox DMZ LXC Deployment Runbook (Release-Only)

TurfLedger **never builds source code on your server**. GitHub Actions builds and publishes multi-arch (`linux/amd64`, `linux/arm64`) distroless images to GitHub Container Registry (`ghcr.io/earmando29/turfledger`), and your Proxmox DMZ LXC only pulls pinned release tags.

---

## 1. One-Time Proxmox DMZ LXC Setup

Inside your isolated DMZ LXC (with Docker + Docker Compose installed):

```bash
mkdir -p /opt/turfledger/secrets
cd /opt/turfledger
```

### A. Copy `docker-compose.yml` to the Server
Download or copy just `docker-compose.yml` from the repo (no source code needed on the server).

### B. Create the 3 Docker Secret Files (chmod 600)
```bash
# 1. Strong PostgreSQL password
openssl rand -base64 32 > secrets/db_password.txt

# 2. 32-byte hex encryption key for TOTP 2FA secrets at rest
openssl rand -hex 32 > secrets/app_enc_key.txt

# 3. Cloudflare Tunnel token (from Cloudflare Zero Trust dashboard -> Tunnels)
#    Route public hostname turf.peanutdevs.com -> http://turfledger-app:8080
echo -n "YOUR_CLOUDFLARE_TUNNEL_TOKEN" > secrets/cf_tunnel_token.txt

chmod 600 secrets/*.txt
```

### C. Authenticate Docker to Private GHCR (Read-Only PAT)
Because `earmando29/turfledger` is a **private** repo, create a GitHub Classic PAT (or fine-grained token) with **only `read:packages`** scope and log in once on the LXC:

```bash
echo "YOUR_READ_PACKAGES_PAT" | docker login ghcr.io -u earmando29 --password-stdin
```

---

## 2. Deploy or Upgrade a Release

Pin the release version in `/opt/turfledger/.env`:

```bash
cat <<'EOF' > /opt/turfledger/.env
TURFLEDGER_VERSION=v0.2.0
EOF

docker compose pull app
docker compose up -d
```

Migrations run automatically on startup via embedded `goose` SQL files, and Docker verifies `/turfledger healthcheck` before marking the container healthy.

---

## 3. Roll Back to a Previous Release

```bash
sed -i 's/TURFLEDGER_VERSION=.*/TURFLEDGER_VERSION=v0.1.0/' /opt/turfledger/.env
docker compose pull app
docker compose up -d
```

---

## 4. 3-2-1 Nightly Backup Example (Host Cron / Systemd Timer)

```bash
# Dump PostgreSQL consistently + snapshot /data/media volume with restic
mkdir -p /var/backups/turfledger
docker exec turfledger-db pg_dump -U turfledger -Fc turfledger \
  > /var/backups/turfledger/turfledger.dump

restic backup /var/backups/turfledger/turfledger.dump \
  /var/lib/docker/volumes/turfledger_media_data/_data
```
