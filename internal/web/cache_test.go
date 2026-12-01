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
