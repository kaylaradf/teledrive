package web

import (
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"teledrive/internal/app"
	"teledrive/internal/db"
)

func TestFileCache_PutOpenDeleteAndEvict(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "cache")
	c := newFileCache(dir, 1024, 200)

	c.Put("f1", []byte("hello world"))
	f, info, ok := c.Open("f1", 11)
	if !ok || info.Size() != 11 {
		t.Fatalf("expected cache hit for f1, got ok=%v", ok)
	}
	_ = f.Close()

	// Size mismatch should miss and purge
	if _, _, ok := c.Open("f1", 99); ok {
		t.Fatalf("expected cache miss on size mismatch")
	}

	c.Put("f2", []byte("abcdef"))
	c.Delete("f2")
	if _, _, ok := c.Open("f2", 6); ok {
		t.Fatalf("expected cache miss after delete")
	}
}

func TestBuildContentDisposition(t *testing.T) {
	got := buildContentDisposition("attachment", `report "2026" café.pdf`)
	if !strings.HasPrefix(got, `attachment; filename="report _2026_ caf_.pdf"; filename*=UTF-8''`) {
		t.Fatalf("unexpected Content-Disposition: %s", got)
	}
}

func TestServeTelegramFile_HeadZeroByteAndCacheHit(t *testing.T) {
	database, err := db.Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer database.Close()

	cfg := &app.Config{AdminPassword: "secret", SecretKey: "0123456789abcdef0123456789abcdef"}
	srv, err := NewServer(cfg, database, nil)
	if err != nil {
		t.Fatalf("new server: %v", err)
	}
	srv.cache = newFileCache(filepath.Join(t.TempDir(), "cache"), 1024*1024, 10*1024*1024)

	// 1. Seed a cached file and verify instant 200 & 206 Range serving even when s.tg == nil
	payload := []byte("0123456789abcdef")
	f, err := database.CreateFile(nil, "photo.jpg", int64(len(payload)), "image/jpeg", 10, "100", "200", "", 1)
	if err != nil {
		t.Fatalf("create file: %v", err)
	}
	srv.cache.Put(f.ID, payload)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/files/"+f.ID+"/download", nil)
	req.Header.Set("Range", "bytes=0-3")
	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusPartialContent || rec.Body.String() != "0123" {
		t.Fatalf("expected 206 '0123' from cache, got %d %q", rec.Code, rec.Body.String())
	}

	// 2. HEAD request on uncached file should return 200 without requiring Telegram
	uncached, err := database.CreateFile(nil, "video.mp4", 4096, "video/mp4", 11, "101", "201", "", 1)
	if err != nil {
		t.Fatalf("create uncached file: %v", err)
	}
	headReq := httptest.NewRequest(http.MethodHead, "/api/v1/files/"+uncached.ID+"/download", nil)
	headRec := httptest.NewRecorder()
	srv.ServeHTTP(headRec, headReq)
	if headRec.Code != http.StatusOK || headRec.Header().Get("Content-Length") != "4096" {
		t.Fatalf("expected HEAD 200 Content-Length=4096, got %d len=%q", headRec.Code, headRec.Header().Get("Content-Length"))
	}

	// 3. Zero-byte file returns 200 cleanly
	emptyFile, err := database.CreateFile(nil, "empty.txt", 0, "text/plain", 12, "102", "202", "", 1)
	if err != nil {
		t.Fatalf("create empty file: %v", err)
	}
	emptyReq := httptest.NewRequest(http.MethodGet, "/api/v1/files/"+emptyFile.ID+"/download", nil)
	emptyRec := httptest.NewRecorder()
	srv.ServeHTTP(emptyRec, emptyReq)
	if emptyRec.Code != http.StatusOK || emptyRec.Header().Get("Content-Length") != "0" {
		t.Fatalf("expected empty file 200 len=0, got %d len=%q", emptyRec.Code, emptyRec.Header().Get("Content-Length"))
	}
}

func TestHealthzAndSignedShareCookieAndZeroByteUpload(t *testing.T) {
	database, err := db.Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer database.Close()

	cfg := &app.Config{AdminPassword: "secret", SecretKey: "0123456789abcdef0123456789abcdef"}
	srv, err := NewServer(cfg, database, nil)
	if err != nil {
		t.Fatalf("new server: %v", err)
	}

	// 1. GET /healthz returns 200 OK with ok=true
	hRec := httptest.NewRecorder()
	srv.ServeHTTP(hRec, httptest.NewRequest(http.MethodGet, "/healthz", nil))
	if hRec.Code != http.StatusOK || !strings.Contains(hRec.Body.String(), `"ok":true`) {
		t.Fatalf("unexpected /healthz response: %d %s", hRec.Code, hRec.Body.String())
	}

	// 2. Forged unsigned cookie td_unlocked_<token>=1 must NOT unlock password-protected share
	f, err := database.CreateFile(nil, "secret.txt", 5, "text/plain", 1, "1", "2", "", 0)
	if err != nil {
		t.Fatalf("create file: %v", err)
	}
	pwdHash := "$2a$10$abcdefghijklmnopqrstuv" // dummy bcrypt-like non-nil hash
	share, err := database.CreateShareLink(&f.ID, nil, &pwdHash, nil, nil)
	if err != nil {
		t.Fatalf("create share: %v", err)
	}
	forgedReq := httptest.NewRequest(http.MethodGet, "/s/"+share.Token+"/download", nil)
	forgedReq.AddCookie(&http.Cookie{Name: "td_unlocked_" + share.Token, Value: "1"})
	forgedRec := httptest.NewRecorder()
	srv.ServeHTTP(forgedRec, forgedReq)
	if forgedRec.Code != http.StatusForbidden {
		t.Fatalf("expected forged share cookie to be rejected with 403, got %d", forgedRec.Code)
	}

	// 3. Zero-byte upload via /api/upload/init + /api/upload/complete
	loginReq := httptest.NewRequest(http.MethodPost, "/login", strings.NewReader("password=secret"))
	loginReq.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	loginRec := httptest.NewRecorder()
	srv.ServeHTTP(loginRec, loginReq)
	sessionCookie := loginRec.Result().Cookies()[0]

	initReq := httptest.NewRequest(http.MethodPost, "/api/upload/init", strings.NewReader(`{"name":".gitkeep","size":0,"mime_type":"text/plain"}`))
	initReq.AddCookie(sessionCookie)
	initRec := httptest.NewRecorder()
	srv.ServeHTTP(initRec, initReq)
	if initRec.Code != http.StatusOK {
		t.Fatalf("expected 0-byte upload init 200, got %d: %s", initRec.Code, initRec.Body.String())
	}
	// Extract session id
	body := initRec.Body.String()
	idStart := strings.Index(body, `"id":"`) + 6
	idEnd := strings.Index(body[idStart:], `"`) + idStart
	sessID := body[idStart:idEnd]

	compReq := httptest.NewRequest(http.MethodPost, "/api/upload/complete", strings.NewReader(`{"session_id":"`+sessID+`"}`))
	compReq.AddCookie(sessionCookie)
	compRec := httptest.NewRecorder()
	srv.ServeHTTP(compRec, compReq)
	if compRec.Code != http.StatusCreated {
		t.Fatalf("expected 0-byte upload complete 201, got %d: %s", compRec.Code, compRec.Body.String())
	}
}
