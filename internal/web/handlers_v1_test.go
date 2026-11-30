package web

import (
	"bytes"
	"encoding/json"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"teledrive/internal/app"
	"teledrive/internal/crypto"
	"teledrive/internal/db"
)

func TestWebServer_NoAuthV1AndRawAPI(t *testing.T) {
	tempDir := t.TempDir()
	dbPath := filepath.Join(tempDir, "test_v1.db")

	database, err := db.Open(dbPath)
	if err != nil {
		t.Fatalf("db.Open failed: %v", err)
	}
	defer database.Close()

	cfg := &app.Config{
		Port:          "8080",
		DBPath:        dbPath,
		SecretKey:     "test-secret-key-32bytes-for-v1api",
		AdminPassword: "adminpassword",
	}

	server, err := NewServer(cfg, database, nil)
	if err != nil {
		t.Fatalf("NewServer failed: %v", err)
	}

	// 1. Auth boundary check: Web UI & /api/files still require login cookie
	req := httptest.NewRequest("GET", "/api/files", nil)
	rec := httptest.NewRecorder()
	server.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("Expected /api/files to require auth (401), got %d", rec.Code)
	}

	// 2. POST /api/v1/files (No-Auth) with nested virtual path
	body := &bytes.Buffer{}
	writer := multipart.NewWriter(body)
	part, err := writer.CreateFormFile("file", "db.sql.gz")
	if err != nil {
		t.Fatalf("CreateFormFile failed: %v", err)
	}
	_, _ = part.Write([]byte("fake-gzip-payload-v1"))
	_ = writer.WriteField("path", "vps1/backups/db.sql.gz")
	_ = writer.Close()

	req = httptest.NewRequest("POST", "http://drive.test/api/v1/files", body)
	req.Header.Set("Content-Type", writer.FormDataContentType())
	rec = httptest.NewRecorder()
	server.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("Expected 201 Created for POST /api/v1/files, got %d: %s", rec.Code, rec.Body.String())
	}

	var uploadResp struct {
		Success bool       `json:"success"`
		Data    v1FileItem `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &uploadResp); err != nil {
		t.Fatalf("Decode upload response failed: %v", err)
	}
	if !uploadResp.Success || uploadResp.Data.Path != "vps1/backups/db.sql.gz" || uploadResp.Data.Status != "pending" {
		t.Fatalf("Unexpected upload response: %+v", uploadResp)
	}
	if !strings.HasSuffix(uploadResp.Data.RawURL, "/raw/vps1/backups/db.sql.gz") {
		t.Fatalf("Unexpected raw_url: %s", uploadResp.Data.RawURL)
	}
	fileID := uploadResp.Data.ID

	// 3. PUT /raw/{path...} (No-Auth) zero-buffering raw upload
	req = httptest.NewRequest("PUT", "http://drive.test/raw/vps2/deploy.tar.gz", strings.NewReader("raw-binary-content"))
	rec = httptest.NewRecorder()
	server.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("Expected 201 Created for PUT /raw/*, got %d: %s", rec.Code, rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), "vps2/deploy.tar.gz") {
		t.Fatalf("Expected vps2/deploy.tar.gz in raw upload response, got: %s", rec.Body.String())
	}

	// 4. PATCH /api/v1/files/{id}/status (No-Auth) pending -> done
	req = httptest.NewRequest("PATCH", "/api/v1/files/"+fileID+"/status", strings.NewReader(`{"status":"done"}`))
	req.Header.Set("Content-Type", "application/json")
	rec = httptest.NewRecorder()
	server.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("Expected 200 OK for PATCH status, got %d: %s", rec.Code, rec.Body.String())
	}

	// 5. GET /api/v1/files?status=done&q=backups (No-Auth)
	req = httptest.NewRequest("GET", "/api/v1/files?status=done&q=backups", nil)
	rec = httptest.NewRecorder()
	server.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("Expected 200 OK for GET /api/v1/files, got %d", rec.Code)
	}
	var listResp struct {
		Success bool            `json:"success"`
		Stats   db.StorageStats `json:"stats"`
		Data    []v1FileItem    `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &listResp); err != nil {
		t.Fatalf("Decode list response failed: %v", err)
	}
	if len(listResp.Data) != 1 || listResp.Data[0].ID != fileID || listResp.Data[0].Status != "done" {
		t.Fatalf("Expected 1 done file matching 'backups', got %+v", listResp.Data)
	}
	if listResp.Stats.TotalFiles != 2 || listResp.Stats.DoneCount != 1 || listResp.Stats.PendingCount != 1 {
		t.Fatalf("Unexpected stats: %+v", listResp.Stats)
	}

	// 6. DELETE /raw/vps2/deploy.tar.gz?permanent=true (No-Auth)
	req = httptest.NewRequest("DELETE", "/raw/vps2/deploy.tar.gz?permanent=true", nil)
	rec = httptest.NewRecorder()
	server.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"permanent":true`) {
		t.Fatalf("Expected permanent delete 200 OK, got %d: %s", rec.Code, rec.Body.String())
	}

	// 7. DELETE /api/v1/files/{id} (default soft-delete into Trash)
	req = httptest.NewRequest("DELETE", "/api/v1/files/"+fileID, nil)
	rec = httptest.NewRecorder()
	server.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"permanent":false`) {
		t.Fatalf("Expected soft-delete 200 OK, got %d: %s", rec.Code, rec.Body.String())
	}

	// 8. Authenticated /api/folders?all=true returns nested folders (vps1, backups, vps2)
	authCookie := &http.Cookie{Name: "teledrive_session", Value: crypto.GenerateSessionToken(cfg.SecretKey, time.Hour)}
	req = httptest.NewRequest("GET", "/api/folders?all=true", nil)
	req.AddCookie(authCookie)
	rec = httptest.NewRecorder()
	server.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("Expected 200 OK for /api/folders?all=true, got %d", rec.Code)
	}
	var allFolders []db.Folder
	_ = json.Unmarshal(rec.Body.Bytes(), &allFolders)
	if len(allFolders) < 3 {
		t.Fatalf("Expected at least 3 nested folders (vps1, backups, vps2), got %d", len(allFolders))
	}

	// 9. Local Offline QR generator (/api/qr?data=...)
	req = httptest.NewRequest("GET", "/api/qr?data=https://drive.test/s/abc123", nil)
	rec = httptest.NewRecorder()
	server.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || rec.Header().Get("Content-Type") != "image/png" {
		t.Fatalf("Expected 200 image/png from /api/qr, got %d (%s)", rec.Code, rec.Header().Get("Content-Type"))
	}
	if !bytes.HasPrefix(rec.Body.Bytes(), []byte{0x89, 'P', 'N', 'G'}) {
		t.Fatalf("Expected valid PNG signature from /api/qr")
	}
}
