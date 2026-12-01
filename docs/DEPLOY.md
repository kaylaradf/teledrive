# Panduan Deployment TeleDrive (VPS + Cloudflare Tunnel / Caddy / Nginx / Docker)

Panduan lengkap menjalankan **TeleDrive** di VPS Linux (Ubuntu/Debian) sebagai layanan persisten menggunakan **systemd**, diekspos melalui **Cloudflare Tunnel (`cloudflared`)**, **Caddy**, **Nginx**, maupun **Docker Compose**.

> **Catatan Arsitektur Hosting:**  
> TeleDrive menggunakan koneksi TCP persisten MTProto (`gotd/td`) dan SQLite WAL lokal, sehingga binary-nya **dijalankan di VPS** (VPS 512 MB–1 GB RAM sudah sangat cukup karena transfer bersifat *zero-spool streaming*).

---

## 1. Install Single Binary & Siapkan Direktori VPS

TeleDrive 100% Pure Go (`CGO_ENABLED=0`), sehingga menghasilkan satu binary statis tanpa dependensi library C maupun runtime tambahan.

### Opsi A — Download Binary Siap Pakai dari GitHub Releases (Tanpa Install Go, Recommended)
```bash
sudo mkdir -p /opt/teledrive /var/lib/teledrive

# Untuk VPS Linux x86_64 (amd64)
curl -fL "https://github.com/kaylaradf/teledrive/releases/latest/download/teledrive-v1.7.2-linux-amd64.tar.gz" \
  | sudo tar -xz -C /opt/teledrive

# Atau untuk VPS Linux ARM64 (aarch64: Oracle Cloud / Hetzner CAX / Raspberry Pi)
# curl -fL "https://github.com/kaylaradf/teledrive/releases/latest/download/teledrive-v1.7.2-linux-arm64.tar.gz" \
#   | sudo tar -xz -C /opt/teledrive

sudo chmod +x /opt/teledrive/teledrive
/opt/teledrive/teledrive --version
```

### Opsi B — Build Manual dari Source (jika punya Go)
```bash
# Untuk VPS Linux x86_64 (amd64)
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -ldflags="-s -w" -o teledrive ./cmd/teledrive

# Untuk VPS Linux ARM64 (aarch64)
CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -ldflags="-s -w" -o teledrive ./cmd/teledrive

sudo mkdir -p /opt/teledrive /var/lib/teledrive
sudo cp teledrive /opt/teledrive/teledrive
sudo chmod +x /opt/teledrive/teledrive
```

---

## 2. Konfigurasi Environment (`/etc/teledrive.env`)

Buat file konfigurasi environment:

```bash
sudo tee /etc/teledrive.env > /dev/null <<'EOF'
# Bind ke localhost saja jika menggunakan Cloudflare Tunnel / Caddy / Nginx
TELEDRIVE_HOST=127.0.0.1
TELEDRIVE_PORT=8080

# Lokasi database SQLite WAL
TELEDRIVE_DB_PATH=/var/lib/teledrive/teledrive.db

# Password login Web Dashboard (/) & WebDAV (/webdav)
# Endpoint /api/v1/files dan /raw/* tetap No-Auth
TELEDRIVE_ADMIN_PASSWORD=ganti-password-admin-yang-kuat

# Kunci enkripsi AES-256-GCM (session) & AES-CTR (file parts).
# PENTING: Simpan cadangan key ini! Tanpa key yang sama, file terenkripsi tidak bisa didekripsi saat pindah VPS.
TELEDRIVE_SECRET_KEY=ganti-dengan-random-32-karakter-atau-lebih

# Kredensial Telegram dari https://my.telegram.org (App type: Desktop)
TELEDRIVE_TG_APP_ID=12345678
TELEDRIVE_TG_APP_HASH=abcdef1234567890abcdef1234567890

# Opsional: interval auto-snapshot DB ke Telegram (default 24h)
TELEDRIVE_BACKUP_INTERVAL=24h
EOF

sudo chmod 600 /etc/teledrive.env
```

> Tip generate `TELEDRIVE_SECRET_KEY` acak:
> ```bash
> openssl rand -hex 32
> ```

---

## 3. Pairing Akun Telegram (Sekali Saja)

Jalankan wizard login **menggunakan env yang sama** agar session terenkripsi memakai `TELEDRIVE_SECRET_KEY` dan tersimpan di `TELEDRIVE_DB_PATH` yang benar:

```bash
sudo bash -c 'set -a && source /etc/teledrive.env && set +a && /opt/teledrive/teledrive login'
```

Ikuti prompt nomor telepon, kode OTP Telegram, dan 2FA (jika aktif). TeleDrive otomatis menemukan atau membuat private channel **`TeleDrive Vault`**.

---

## 4. Jalankan Sebagai Systemd Service

Buat unit systemd agar TeleDrive otomatis hidup saat VPS reboot dan melakukan graceful snapshot ketika dihentikan:

```bash
sudo tee /etc/systemd/system/teledrive.service > /dev/null <<'EOF'
[Unit]
Description=TeleDrive Personal Cloud Storage (Telegram MTProto)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
EnvironmentFile=/etc/teledrive.env
WorkingDirectory=/var/lib/teledrive
ExecStart=/opt/teledrive/teledrive server
Restart=always
RestartSec=5
TimeoutStopSec=20
LimitNOFILE=65536

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now teledrive
sudo systemctl status teledrive
```

Cek log live:
```bash
journalctl -u teledrive -f
```

---

## 5. Ekspos ke Domain

Pilih salah satu metode di bawah sesuai kebutuhan ukuran upload & setup firewall Anda.

| Metode | Buka Port VPS? | Limit Upload Web UI | Limit `curl` Single-Request (`/raw/*`, `/api/v1/files`) |
| :--- | :--- | :--- | :--- |
| **Cloudflare Tunnel (`cloudflared`)** | Tidak (zero open port) | **2 GB / 4 GB** (chunked 5 MB) | **100 MB** (limit HTTP body Cloudflare Free/Pro) |
| **Caddy / Nginx + DNS-Only (Grey Cloud)** | Ya (80 & 443) | **2 GB / 4 GB** | **2 GB / 4 GB** (tanpa batas 100 MB) |
| **Hybrid (CF Tunnel + Subdomain Grey Cloud)** | Opsional | **2 GB / 4 GB** | **2 GB / 4 GB** lewat subdomain/IP direct |

---

### Opsi A — Cloudflare Tunnel (`cloudflared`) [Zero Open Port]

#### Cara 1: Via Cloudflare Zero Trust Dashboard (Paling Cepat)
1. Buka **Cloudflare Zero Trust** → **Networks** → **Tunnels** → **Create a tunnel** → pilih **Cloudflared**.
2. Beri nama tunnel (misal `teledrive-vps`), lalu jalankan perintah instalasi connector yang diberikan Cloudflare di VPS:
   ```bash
   # Contoh install cloudflared di Ubuntu/Debian
   curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg | sudo tee /usr/share/keyrings/cloudflare-main.gpg >/dev/null
   echo 'deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main' | sudo tee /etc/apt/sources.list.d/cloudflared.list
   sudo apt-get update && sudo apt-get install -y cloudflared

   # Pasang sebagai systemd service memakai token dari dashboard Zero Trust
   sudo cloudflared service install <TUNNEL_TOKEN_DARI_CLOUDFLARE>
   ```
3. Di tab **Public Hostname** pada tunnel tersebut, klik **Add a public hostname**:
   - **Subdomain / Domain**: `drive.keala.web.id`
   - **Service Type**: `HTTP`
   - **URL**: `127.0.0.1:8080`
4. Klik **Save** — TeleDrive langsung live dengan HTTPS otomatis tanpa membuka port 80/443 di firewall VPS!

#### Cara 2: Via CLI Config File (`config.yml`)
Jika lebih suka konfigurasi deklaratif di VPS:

```bash
# 1. Login Cloudflare
cloudflared tunnel login

# 2. Buat tunnel baru (catat TUNNEL_UUID yang muncul)
cloudflared tunnel create teledrive

# 3. Buat DNS CNAME otomatis
cloudflared tunnel route dns teledrive drive.keala.web.id
```

Buat `/etc/cloudflared/config.yml`:
```yaml
tunnel: <TUNNEL_UUID>
credentials-file: /root/.cloudflared/<TUNNEL_UUID>.json

ingress:
  - hostname: drive.keala.web.id
    service: http://127.0.0.1:8080
    originRequest:
      noTLSVerify: true
      connectTimeout: 30s
      keepAliveTimeout: 90s
      httpHostHeader: drive.keala.web.id
  - service: http_status:404
```

Pasang dan jalankan sebagai service:
```bash
sudo cloudflared service install
sudo systemctl enable --now cloudflared
sudo systemctl status cloudflared
```

#### Rekomendasi Setting Cloudflare (Agar Streaming & Upload Lancar)
- **Cache Rules**: Tambahkan *Bypass Cache* untuk path `/api/*`, `/raw/*`, dan `/s/*` agar HTTP 206 Range streaming (MP4/MOV/MP3/PDF) dan status `pending`/`done` selalu fresh.
- **Speed → Optimization**: Matikan **Rocket Loader** untuk subdomain TeleDrive.
- **Catatan 100 MB di CF Tunnel**:
  - Upload lewat **Web UI** tidak terpengaruh limit 100 MB Cloudflare karena browser memecah file menjadi chunk **5 MB** per request (tetap bisa upload hingga 2 GB / 4 GB).
  - Download (`GET /raw/*` & `GET /api/v1/files/:id/download`) **tidak dibatasi 100 MB** dan mendukung resume `curl -C -`.
  - Jika perlu upload `curl -T` file **>100 MB** antar-VPS, pakai Opsi B/C pada subdomain **DNS-Only (Grey Cloud)** atau akses lewat IP/Tailscale VPS.

---

### Opsi B — Caddy Reverse Proxy (Auto HTTPS + Bebas Limit 100 MB)

Pastikan record DNS `drive.keala.web.id` mengarah ke IP VPS dengan status **DNS only (awan abu-abu)** jika ingin bebas limit 100 MB.

Install Caddy:
```bash
sudo apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt-get update && sudo apt-get install -y caddy
```

Edit `/etc/caddy/Caddyfile`:
```caddyfile
drive.keala.web.id {
    request_body {
        max_size 4GB
    }

    reverse_proxy 127.0.0.1:8080 {
        # Wajib -1 agar streaming video HTTP 206 & download besar langsung mengalir tanpa buffering
        flush_interval -1
        transport http {
            read_timeout 0
            write_timeout 0
        }
    }
}
```

Reload Caddy:
```bash
sudo systemctl reload caddy
```

---

### Opsi C — Nginx Reverse Proxy (Bebas Limit 100 MB)

```nginx
server {
    listen 80;
    server_name drive.keala.web.id;

    # Izinkan upload hingga 4 GB (Telegram Premium)
    client_max_body_size 4096M;

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        # KRITIS: matikan buffering agar PUT /raw/* & streaming 206 tidak memenuhi disk VPS
        proxy_request_buffering off;
        proxy_buffering off;
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
    }
}
```

Aktifkan HTTPS dengan Certbot:
```bash
sudo certbot --nginx -d drive.keala.web.id
```

---

### Opsi D — Docker Compose (+ Sidecar `cloudflared`)

#### `Dockerfile`
```dockerfile
FROM golang:1.26-alpine AS builder
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 GOOS=linux go build -ldflags="-s -w" -o /teledrive ./cmd/teledrive

FROM alpine:3.21
RUN apk add --no-cache ca-certificates tzdata
WORKDIR /data
COPY --from=builder /teledrive /usr/local/bin/teledrive
EXPOSE 8080
ENTRYPOINT ["teledrive"]
CMD ["server"]
```

#### `docker-compose.yml`
```yaml
services:
  teledrive:
    build: .
    container_name: teledrive
    restart: unless-stopped
    env_file:
      - ./teledrive.env
    environment:
      TELEDRIVE_HOST: 0.0.0.0
      TELEDRIVE_PORT: 8080
      TELEDRIVE_DB_PATH: /data/teledrive.db
    volumes:
      - ./data:/data
    # Opsional: uncomment jika ingin akses lokal/LAN tanpa CF Tunnel
    # ports:
    #   - "127.0.0.1:8080:8080"

  cloudflared:
    image: cloudflare/cloudflared:latest
    container_name: teledrive-tunnel
    restart: unless-stopped
    command: tunnel --no-autoupdate run
    environment:
      TUNNEL_TOKEN: ${CF_TUNNEL_TOKEN}
    depends_on:
      - teledrive
```

Pairing Telegram pertama kali di Docker:
```bash
docker compose run --rm -it teledrive login
docker compose up -d
```

> Di Dashboard Cloudflare Zero Trust, arahkan service URL public hostname ke **`http://teledrive:8080`** (nama service Docker).

---

## 6. Cheat Sheet Fast No-Auth VPS API

Semua endpoint `/api/v1/files` dan `/raw/*` aktif langsung tanpa login cookie (sementara Web UI `/` tetap terlindungi password admin):

```bash
BASE="https://drive.keala.web.id"

# 1. Zero-buffering raw streaming upload (otomatis buat folder virtual & overwrite jika path sama)
curl -T ./backup.tar.gz "$BASE/raw/vps1/backups/backup.tar.gz"

# 2. Multipart upload dengan custom virtual path
curl -X POST "$BASE/api/v1/files" \
  -F "file=@./data.tar.gz" \
  -F "path=vps1/data.tar.gz"

# 3. List & filter antrean VPS (pending / done / all) + search q
curl "$BASE/api/v1/files?status=pending&q=vps1"

# 4. Download resumable via virtual path (HTTP 206 Range)
curl -C - -O "$BASE/raw/vps1/backups/backup.tar.gz"

# 5. Download resumable via file ID
curl -C - -O -J "$BASE/api/v1/files/<FILE_ID>/download"

# 6. Tandai file sudah diproses VPS penerima (pending <-> done)
curl -X PATCH "$BASE/api/v1/files/<FILE_ID>/status" \
  -H "Content-Type: application/json" \
  -d '{"status":"done"}'

# 7. Hapus file (default masuk Trash; tambah ?permanent=true untuk hapus dari DB + Telegram sekaligus)
curl -X DELETE "$BASE/raw/vps1/backups/backup.tar.gz?permanent=true"
```

---

## 7. Backup, Restore & Migrasi VPS

1. **Snapshot Otomatis**: TeleDrive membuat snapshot terkompresi `.db.gz` setiap `TELEDRIVE_BACKUP_INTERVAL` (default 24 jam) dan saat shutdown, lalu men-pin di channel `TeleDrive Vault` (retensi 5 snapshot terbaru).
2. **Backup Manual via CLI**:
   ```bash
   sudo bash -c 'set -a && source /etc/teledrive.env && set +a && /opt/teledrive/teledrive backup'
   ```
3. **Pindah ke VPS Baru**:
   - Salin `/etc/teledrive.env` yang sama (**wajib `TELEDRIVE_SECRET_KEY` yang sama**).
   - Jalankan `teledrive login` di VPS baru → wizard akan auto-discover channel `TeleDrive Vault` dan menawarkan restore database terbaru langsung dari Telegram (atau jalankan `teledrive restore`).
   - Nyalakan service `systemd` + `cloudflared`.
