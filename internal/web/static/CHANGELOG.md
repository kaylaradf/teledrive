# Changelog

All notable changes to TeleDrive are documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [1.7.4] - 2026-12-01

### Changed
- **Cleaner Pure Cloud-Storage UI**:
  - Removed `Pending` / `Done` status filter chips, table status column, grid card status pills, Lightbox status pill, Details status row, and context-menu status actions for a cleaner Google Drive-style experience.
  - Replaced grid card status pills with last-modified dates and added a clean folder/file count in the workspace subbar.
  - Automatically versioned `/static/style.css` and `/static/app.js` URLs (`?v={{.Version}}`) so browsers always load fresh assets immediately after updates.

## [1.7.3] - 2026-12-01

### Added
- **Health Check Endpoint (`GET /healthz`)**: Lightweight unauthenticated health endpoint reporting SQLite DB readiness, version, and Telegram MTProto state for Cloudflare Tunnel, systemd, and Uptime Kuma monitoring.

### Fixed
- **Self-Update Restart Port Drift under `systemd` / Unix**:
  - Updated `RestartServer` to exit cleanly under `systemd` (`INVOCATION_ID`) so `systemd` restarts the updated binary on the exact same port (`8080`), and to use `syscall.Exec` on standalone Unix instead of spawning a second overlapping process that jumped to port `8081`.
  - Added 5-minute timeout and `User-Agent` header to update archive downloads.
- **Snapshot Hot-Restore Safety & Streaming**:
  - Downloaded snapshot `.db.gz` to a temporary file *before* locking and closing SQLite in `handleRestoreSnapshot`, eliminating DB-closed errors during restore.
  - Wrapped `handleDownloadSnapshot` with `lazyStreamWriter` + `Flush()` to prevent Cloudflare 502 on download errors.
- **Recursive Permanent Folder Delete & Stale Session Pruning**:
  - Permanently deleting a folder in Virtual Trash (`HardDeleteFolderWithFiles`) now deletes all nested child files, evicts their cache entries, and removes their Telegram storage messages instead of orphaning them.
  - Automatically prunes abandoned `upload_sessions` older than 24 hours on startup and daily.
- **Password-Protected Share Security & Share Preview**:
  - Upgraded share unlock cookies from unsigned `=1` to HMAC-SHA256 signed tokens with `SameSite=Lax` and automatic `Secure` flag behind HTTPS/Cloudflare (same `Secure` flag added for admin login cookie).
  - Fixed shared `.mov`/media previews by using `detectStreamMime` and direct `<video src>`/`<audio src>` elements in `share.html`.
- **Database, Upload & Frontend Edge Cases**:
  - Added `COALESCE(sha256, '')` and `COALESCE(is_encrypted, 0)` in `fileSelectCols` to prevent NULL scan failures on legacy rows; unified thread-safe `getDB()` reads across trash, share, batch, and WebDAV handlers.
  - Enabled 0-byte file uploads (e.g., `.gitkeep`, empty `.txt`) in Web UI.
  - Added HTTP `ReadHeaderTimeout: 30s` and `IdleTimeout: 120s` (keeping unlimited streaming reads/writes).
  - Fixed Lightbox race condition (`previewRequestSeq`) when flipping rapidly with `←`/`→`, fixed `escapeAttr` for filenames/folders containing apostrophes (`'`), fixed VPS API Snippet #5 Copy button, and added clipboard fallback for non-HTTPS LAN origins.

## [1.7.2] - 2026-12-01

### Fixed
- **Cloudflare Tunnel `502 Bad Gateway` on `/download` & `/stream`**:
  - Delayed writing HTTP `Content-Length` / status headers until the first Telegram chunk succeeds (`lazyStreamWriter`) and added per-chunk `http.Flusher.Flush()`, eliminating abrupt TCP connection resets (`502 Bad Gateway`) when MTProto returns an error or reconnects.
  - Added proper `HEAD` request handling (instant headers without pulling file bytes from Telegram), 0-byte file handling, RFC 5987 safe `Content-Disposition` headers, and HTTP panic recovery.
- **Previews & Downloads Failing After Some Time (`FILE_REFERENCE_EXPIRED` & `FILE_MIGRATE_X`)**:
  - Added automatic `FileReference` caching and transparent refresh via `channels.getMessages` whenever Telegram returns `FILE_REFERENCE_EMPTY` / `FILE_REFERENCE_EXPIRED` / `FILE_REFERENCE_INVALID`.
  - Added transparent cross-DC `FILE_MIGRATE_X` download support via `gotd/td` `Client.DC(...)`.
  - Upgraded background MTProto keepalive from `Auth().Status` to lightweight `client.Ping(ctx)` with activity-skipping and 2-strike tolerance so active streams and uploads are never prematurely killed.
  - Added per-chunk 30s RPC timeout, bounded 4-slot download concurrency semaphore (`AcquireDownload`), and wrapped all download/upload/WebDAV MTProto calls in `WithClient`.
- **Faster & More Reliable Previews**:
  - Added bounded on-disk LRU cache (<= 8 MB per item, 150 MB cap) with `ETag`, `Cache-Control`, and `http.ServeContent` Range/304 support so thumbnails and repeated previews load in milliseconds without flooding MTProto.
  - Fixed HTML5 `<video>` / `<audio>` `onerror` handling in Lightbox, added loading state + one-click Retry buttons for image/video/audio/text previews, and capped automatic Grid/Details inline thumbnails to <= 8 MB images.

## [1.7.1] - 2026-11-30

### Fixed
- **Legacy SQLite Schema Migration (`no such column: status`)**:
  - Removed premature `CREATE INDEX idx_files_status_created` from the base `schema` DDL so existing `teledrive.db` files created before `v1.7.0` run `ALTER TABLE files ADD COLUMN status` before creating the status index.

## [1.7.0] - 2026-11-30

### Added
- **Fast No-Auth VPS-to-VPS API & Queue Workflow**:
  - Added open No-Auth endpoints `POST /api/v1/files`, `PUT /raw/{path...}` (zero-buffering streaming upload), `GET /api/v1/files` (with `?q=`, `?status=pending|done`, pagination, and aggregate stats), `GET /api/v1/files/{id}/download` & `GET /raw/{path...}` (with HTTP 206 Range resume), `PATCH /api/v1/files/{id}/status`, and `DELETE /api/v1/files/{id}` / `DELETE /raw/{path...}` (`?permanent=true`).
  - Added `status` column (`pending` / `done`) to SQLite `files` table with automatic migration.
  - Added built-in **VPS API** modal with one-click copy `curl` snippets.
- **Google Drive-Inspired UI/UX Redesign & Full-Screen Lightbox Preview**:
  - Redesigned Web Dashboard, Login, and Public Share pages in clean Google Drive Light & Dark themes with elevated `+ New` dropdown, pill search bar, rounded workspace panel, horizontal folder cards, preview-first file cards with image thumbnails, right-click context menu, collapsible right Details panel (`i`), full-window drag-and-drop overlay, and full Virtual Trash tab.
  - Added full-screen dark Lightbox media viewer with Prev/Next navigation, keyboard shortcuts (`ArrowLeft`/`ArrowRight`, `+`/`-`, `Esc`), image zoom, smart `.mov`/media MIME streaming, and in-browser `.heic`/`.heif` decoding fallback.
  - Added offline local QR code generator (`GET /api/qr`) powered by `rsc.io/qr`.
- **Production Deployment Guide (`docs/DEPLOY.md`)**:
  - Added complete VPS deployment guide covering systemd, Cloudflare Tunnel (`cloudflared`), Caddy, Nginx, and Docker Compose sidecar setup.

### Fixed
- **MTProto Connection Stability & Transfer Reliability**:
  - Replaced one-shot background `mgr.Run` with a self-healing persistent MTProto supervisor (`StartBackground` + `WithClient`) with exponential backoff, keepalive, `NoUpdates: true`, and manual reconnect (`POST /api/system/telegram/reconnect`).
  - Eliminated concurrent `client.Run()` violations across snapshots, trash, and WebDAV handlers.
  - Upgraded `SafeLimiter` to retry transient network/RPC errors alongside `FLOOD_WAIT_X`, enforced upload lock in chunk uploads, added 512 KB WebDAV chunk read-ahead caching, fixed `SetDB` after snapshot hot-restore, and reused a single MTProto connection in CLI directory uploads.
- **Frontend UX Fixes**:
  - Fixed recursive folder upload query parameter (`folder_id`), full nested Move folder tree (`/api/folders?all=true`), URL hash routing, upload cancel/retry/speed/ETA, OS theme detection, and XSS escaping in `share.html`.

## [1.6.0] - 2026-09-21

### Added
- **Telegram MTProto Session Revocation & Disconnection**:
  - Terminal command `teledrive logout` to gracefully revoke MTProto session on Telegram and clear local session keys while preserving virtual filesystem metadata.
  - Optional flag `teledrive logout --clean` for full instance purges (wipes session credentials and all SQLite virtual files and folders).
  - API endpoint `POST /api/system/telegram/disconnect` and Web UI "Disconnect Telegram" action with confirmation modal.
  - Dynamic MTProto connection status widget in Web sidebar with live account information (phone number / username) and channel ID.
  - Warning banner notification in web dashboard when TeleDrive is unlinked from Telegram.
- **Account Switching & Re-Authentication**:
  - Terminal command `teledrive login --force` (or `-f`) to switch to a different Telegram account without manual logout.
  - Interactive account switch prompt in `teledrive login` when an active authenticated session already exists.
- **Architecture Decision Record (ADR 0017)**:
  - Documented Telegram account disconnection, account switching lifecycle, and rationale for deferring multi-account pooling.

### Changed
- **Decoupled Web Sign Out from Telegram Disconnect**:
  - Clarified header action as "Sign Out (Web)" for administrator HTTP cookie termination, keeping the background MTProto bridge intact.
- **Documentation & User Guide**:
  - Added Step 10 and dedicated FAQ sections in `docs/USER_GUIDE.md` (both English and Indonesian) for logout, account switching, and multi-account status.
  - Updated `README.md` and `CONTEXT.md`.

---

## [1.5.0] - 2026-09-21


### Added
- **Recursive Folder Upload (Web & CLI)**:
  - Upload entire directory trees and all contained files directly from the browser or terminal.
  - Web UI: Dedicated "Upload Folder" button in sidebar using HTML5 directory selection.
  - Dropzone: Recursive drag & drop folder traversal (`webkitGetAsEntry` / FileSystem API).
  - CLI: `teledrive upload <path>` automatically detects directories and recursively walks subfolders (`filepath.WalkDir`).
- **Upload Conflict Resolution Modal**:
  - Interactive conflict dialog when an uploaded item collides with an existing file or Virtual Folder.
  - Three resolution strategies: **Replace** (overwrite), **Keep Both** (auto-incremented `name (1).ext`), or **Skip**.
  - Includes an "Apply to all remaining conflicts" batch toggle.
- **In-App & CLI Self-Update**:
  - Auto-update checker querying GitHub Releases API (`herliansyah/teledrive`) via `/api/system/update`.
  - 1-click update in Web dashboard with seamless binary replacement and graceful restart.
  - Terminal command `teledrive update` for self-updating binary in place.
  - Update banner and indicator in Web dashboard when a newer version is detected.
- **In-App Changelog Viewer**:
  - Built-in "What's New / Changelog" interactive modal in Web UI, accessible via sidebar version link and Help dialog.
  - API endpoint `GET /api/changelog` delivering markdown-backed changelog directly to the dashboard.

### Changed
- **Share Link Expiration Label**:
  - Removed third-party brand reference ("like Google Drive") from the expiration dropdown. Cleaned up to pure `Never expires`.
- **Version Bump**:
  - Updated application and package metadata to `v1.5.0`.

---

## [1.4.0] - 2026-09-20

### Added
- **Virtual Folder Sharing & Jailed Guest Traversal**:
  - Share entire Virtual Folders via public or password-protected Share Links.
  - Jailed guest browsing: guests can navigate nested subfolders inside shared folders without leaking root or parent data.
- **Bulk Operations**:
  - Multi-select files and folders in list view for batched deletion to Virtual Trash or moving between folders.
- **Extended Link Expiration**:
  - Custom expiration dates and flexible presets (1 day, 7 days, 30 days, 90 days, 1 year, Never).
- **WebDAV Gateway**:
  - Embedded RFC 4918 WebDAV HTTP gateway allowing direct mounting as an OS network drive.
- **Zero-Knowledge Part Encryption**:
  - Client-side AES-256-GCM encryption of file parts before transfer to Telegram MTProto servers.
- **Virtual Trash**:
  - Staging area for deleted items with soft deletion and point-and-click restoration.

---

## [1.3.1] - 2026-09-18

### Changed
- Session stability improvements for MTProto client connections.
- Minor fixes in npm wrapper binary launcher.

---

## [1.3.0] - 2026-09-15

### Added
- **Storage Channel Auto-Discovery**:
  - Automated detection of existing TeleDrive storage channels during login onboarding.
  - Interactive channel binding and automatic database snapshot restoration on initial pairing.

---

## [1.2.0] - 2026-09-10

### Added
- **Database Snapshots & Rolling Retention**:
  - Automated point-in-time SQLite snapshot uploads to the Storage Channel.
  - Rolling retention policy preserving recent snapshots while pruning obsolete messages.
  - Snapshot history dashboard with 1-click point-in-time database restoration and file backup download.

---

## [1.1.0] - 2026-09-05

### Added
- UI attribution footer with creator profile, MIT license link, and GitHub repository reference.

---

## [1.0.2] - 2026-08-30

### Added
- LAN IP discovery and multi-interface network binding.
- Port auto-scanning to gracefully detect and avoid port collisions on startup.

---

## [1.0.1] - 2026-08-25

### Changed
- Streamlined GitHub Actions automated release pipeline for multi-architecture binary artifacts.

---

## [1.0.0] - 2026-08-20

### Added
- Initial public release of TeleDrive.
- High-capacity cloud storage using Telegram MTProto object storage.
- Chunked resumable HTTP upload pipeline with 512 KB MTProto part alignment.
- Zero-spool pass-through streaming with HTTP 206 Range requests for instant video seeking.
- Single-binary distribution with zero external runtime dependencies.
- Embedded modern dark-mode Web dashboard and full CLI toolset.
