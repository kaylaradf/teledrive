package web

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"rsc.io/qr"
	"teledrive/internal/crypto"
	"teledrive/internal/db"
)

type v1FileItem struct {
	ID          string `json:"id"`
	FileName    string `json:"file_name"`
	Path        string `json:"path"`
	SizeBytes   int64  `json:"size_bytes"`
	MimeType    string `json:"mime_type"`
	Status      string `json:"status"`
	DownloadURL string `json:"download_url"`
	RawURL      string `json:"raw_url"`
	CreatedAt   string `json:"created_at"`
	UpdatedAt   string `json:"updated_at"`
}

func requestOrigin(r *http.Request) string {
	scheme := "http"
	if r.TLS != nil {
		scheme = "https"
	}
	if xfProto := r.Header.Get("X-Forwarded-Proto"); xfProto != "" {
		scheme = strings.TrimSpace(strings.Split(xfProto, ",")[0])
	}
	host := r.Host
	if xfHost := r.Header.Get("X-Forwarded-Host"); xfHost != "" {
		host = strings.TrimSpace(strings.Split(xfHost, ",")[0])
	}
	if host == "" {
		return ""
	}
	return scheme + "://" + host
}

func encodeRawPath(virtualPath string) string {
	segments := strings.Split(strings.TrimPrefix(virtualPath, "/"), "/")
	for i, seg := range segments {
		segments[i] = url.PathEscape(seg)
	}
	return strings.Join(segments, "/")
}

func toV1FileItem(r *http.Request, f db.File) v1FileItem {
	origin := requestOrigin(r)
	vPath := f.Path
	if vPath == "" {
		vPath = f.Name
	}
	status := f.Status
	if status == "" {
		status = "pending"
	}
	return v1FileItem{
		ID:          f.ID,
		FileName:    f.Name,
		Path:        vPath,
		SizeBytes:   f.Size,
		MimeType:    f.MimeType,
		Status:      status,
		DownloadURL: fmt.Sprintf("%s/api/v1/files/%s/download", origin, f.ID),
		RawURL:      fmt.Sprintf("%s/raw/%s", origin, encodeRawPath(vPath)),
		CreatedAt:   f.CreatedAt.UTC().Format(time.RFC3339),
		UpdatedAt:   f.UpdatedAt.UTC().Format(time.RFC3339),
	}
}

func splitVirtualPath(customPath, fallbackFileName string) (string, string) {
	cleaned := strings.TrimSpace(customPath)
	cleaned = strings.ReplaceAll(cleaned, "\\", "/")
	if cleaned == "" {
		return "", filepath.Base(fallbackFileName)
	}
	endsWithSlash := strings.HasSuffix(cleaned, "/")
	cleaned = strings.Trim(path.Clean("/"+cleaned), "/")
	if cleaned == "" || cleaned == "." {
		return "", filepath.Base(fallbackFileName)
	}
	if endsWithSlash {
		return cleaned, filepath.Base(fallbackFileName)
	}
	dir := path.Dir(cleaned)
	base := path.Base(cleaned)
	if dir == "." || dir == "/" {
		dir = ""
	}
	return dir, base
}

func (s *Server) storeStreamToTelegram(ctx context.Context, r io.Reader, size int64, dirPath, fileName, mimeType, status string) (*db.File, error) {
	if status != "done" {
		status = "pending"
	}
	if mimeType == "" {
		mimeType = mime.TypeByExtension(filepath.Ext(fileName))
		if mimeType == "" {
			mimeType = "application/octet-stream"
		}
	}

	s.dbMu.RLock()
	database := s.db
	s.dbMu.RUnlock()

	folderID, err := database.EnsureFolderPath(dirPath)
	if err != nil {
		return nil, fmt.Errorf("ensure folder path: %w", err)
	}

	// Upsert semantics: soft-delete any existing active file with the same name in the same folder
	if existing, fErr := database.FindFileByName(fileName, folderID); fErr == nil && existing != nil {
		_ = database.SoftDeleteFile(existing.ID)
		s.cache.Delete(existing.ID)
	}

	fileUID := db.GenerateID()

	// Offline/test mode when Telegram client is nil
	if s.tg == nil {
		_, _ = io.Copy(io.Discard, r)
		file, cErr := database.CreateFileWithID(fileUID, folderID, fileName, size, mimeType, 0, "mock_0", "mock_0", "", 0)
		if cErr != nil {
			return nil, cErr
		}
		if status != "pending" {
			_ = database.UpdateFileStatus(file.ID, status)
			file.Status = status
		}
		file.Path = database.BuildVirtualPath(file)
		return file, nil
	}

	encKey, encIV := crypto.DeriveFileStreamKeyAndIV(s.cfg.SecretKey, fileUID)
	encReader, encErr := crypto.EncryptStream(r, encKey, encIV, 0)
	if encErr != nil {
		return nil, fmt.Errorf("init encryption stream: %w", encErr)
	}

	var msgID int
	var docID, accessHash int64
	var shaHex string

	err = s.tg.WithClient(ctx, func(runCtx context.Context) error {
		if err := s.tg.EnsureStorageChannel(runCtx); err != nil {
			return err
		}
		var uErr error
		msgID, docID, accessHash, shaHex, uErr = s.tg.UploadFromReader(runCtx, encReader, size, fileName, mimeType, s.limiter, nil)
		return uErr
	})
	if err != nil {
		return nil, fmt.Errorf("upload to telegram: %w", err)
	}

	file, err := database.CreateFileWithID(
		fileUID,
		folderID,
		fileName,
		size,
		mimeType,
		msgID,
		strconv.FormatInt(docID, 10),
		strconv.FormatInt(accessHash, 10),
		shaHex,
		1,
	)
	if err != nil {
		return nil, fmt.Errorf("save file metadata: %w", err)
	}
	if status != "pending" {
		_ = database.UpdateFileStatus(file.ID, status)
		file.Status = status
	}
	file.Path = database.BuildVirtualPath(file)
	return file, nil
}

// handleV1ListFiles serves GET /api/v1/files (No-Auth) with search, status filter, pagination, and stats.
func (s *Server) handleV1ListFiles(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query().Get("q")
	status := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("status")))
	if status == "" {
		status = "all"
	}
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if limit <= 0 {
		limit = 100
	}
	offset, _ := strconv.Atoi(r.URL.Query().Get("offset"))

	s.dbMu.RLock()
	database := s.db
	s.dbMu.RUnlock()

	files, stats, err := database.ListFilesV1(q, status, limit, offset)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}

	items := make([]v1FileItem, 0, len(files))
	for _, f := range files {
		items = append(items, toV1FileItem(r, f))
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"success": true,
		"stats":   stats,
		"data":    items,
	})
}

// handleV1UploadFile serves POST /api/v1/files (No-Auth) using multipart/form-data (file + optional path & status).
func (s *Server) handleV1UploadFile(w http.ResponseWriter, r *http.Request) {
	if err := r.ParseMultipartForm(32 << 20); err != nil {
		http.Error(w, "invalid multipart form: "+err.Error(), http.StatusBadRequest)
		return
	}
	if r.MultipartForm != nil {
		defer r.MultipartForm.RemoveAll()
	}

	file, header, err := r.FormFile("file")
	if err != nil {
		http.Error(w, "missing required 'file' field", http.StatusBadRequest)
		return
	}
	defer file.Close()

	customPath := r.FormValue("path")
	status := strings.ToLower(strings.TrimSpace(r.FormValue("status")))
	dirPath, fileName := splitVirtualPath(customPath, header.Filename)
	if fileName == "" {
		http.Error(w, "invalid filename", http.StatusBadRequest)
		return
	}

	mimeType := header.Header.Get("Content-Type")
	if mimeType == "" || mimeType == "application/octet-stream" {
		if detected := mime.TypeByExtension(filepath.Ext(fileName)); detected != "" {
			mimeType = detected
		}
	}

	created, err := s.storeStreamToTelegram(r.Context(), file, header.Size, dirPath, fileName, mimeType, status)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"success": true,
		"data":    toV1FileItem(r, *created),
	})
}

// handleRawUpload serves PUT /raw/{path...} (No-Auth) for zero-buffering curl -T uploads directly into Telegram.
func (s *Server) handleRawUpload(w http.ResponseWriter, r *http.Request) {
	rawPath := r.PathValue("path")
	dirPath, fileName := splitVirtualPath(rawPath, "")
	if fileName == "" || fileName == "." || fileName == "/" {
		http.Error(w, "target file path required (e.g. PUT /raw/vps1/data.tar.gz)", http.StatusBadRequest)
		return
	}

	var reader io.Reader = r.Body
	size := r.ContentLength

	// If Content-Length is unknown (chunked transfer), spool briefly to temp file so MTProto knows exact totalParts
	if size < 0 {
		tmp, err := os.CreateTemp("", "teledrive-raw-*")
		if err != nil {
			http.Error(w, "failed to create temp buffer", http.StatusInternalServerError)
			return
		}
		defer func() {
			_ = tmp.Close()
			_ = os.Remove(tmp.Name())
		}()
		n, err := io.Copy(tmp, r.Body)
		if err != nil {
			http.Error(w, "failed reading upload body: "+err.Error(), http.StatusInternalServerError)
			return
		}
		if _, err := tmp.Seek(0, io.SeekStart); err != nil {
			http.Error(w, "failed rewinding upload body", http.StatusInternalServerError)
			return
		}
		reader = tmp
		size = n
	}

	mimeType := r.Header.Get("Content-Type")
	if mimeType == "" || mimeType == "application/octet-stream" {
		if detected := mime.TypeByExtension(filepath.Ext(fileName)); detected != "" {
			mimeType = detected
		}
	}
	status := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("status")))

	created, err := s.storeStreamToTelegram(r.Context(), reader, size, dirPath, fileName, mimeType, status)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"success": true,
		"data":    toV1FileItem(r, *created),
	})
}

// handleV1DownloadFile serves GET /api/v1/files/{id}/download (No-Auth) with HTTP 206 Range support.
func (s *Server) handleV1DownloadFile(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	s.dbMu.RLock()
	database := s.db
	s.dbMu.RUnlock()

	file, err := database.GetFile(id)
	if err != nil || file.DeletedAt != nil {
		http.Error(w, "file not found", http.StatusNotFound)
		return
	}
	s.serveFileDownload(w, r, file)
}

// handleRawDownload serves GET /raw/{path...} (No-Auth) resolving by virtual path with HTTP 206 Range support.
func (s *Server) handleRawDownload(w http.ResponseWriter, r *http.Request) {
	rawPath := r.PathValue("path")
	s.dbMu.RLock()
	database := s.db
	s.dbMu.RUnlock()

	_, file, err := database.ResolvePath(rawPath)
	if err != nil || file == nil {
		http.Error(w, "file not found", http.StatusNotFound)
		return
	}
	s.serveFileDownload(w, r, file)
}

// handleV1UpdateStatus serves PATCH /api/v1/files/{id}/status (No-Auth) and PATCH /api/files/{id}/status.
func (s *Server) handleV1UpdateStatus(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var body struct {
		Status string `json:"status"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		http.Error(w, "invalid json payload", http.StatusBadRequest)
		return
	}
	status := strings.ToLower(strings.TrimSpace(body.Status))
	if status != "pending" && status != "done" {
		http.Error(w, "status must be 'pending' or 'done'", http.StatusBadRequest)
		return
	}

	s.dbMu.RLock()
	database := s.db
	s.dbMu.RUnlock()

	if err := database.UpdateFileStatus(id, status); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			http.Error(w, "file not found", http.StatusNotFound)
			return
		}
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"success": true,
		"id":      id,
		"status":  status,
	})
}

func (s *Server) deleteFileForV1(w http.ResponseWriter, r *http.Request, file *db.File) {
	permanent := r.URL.Query().Get("permanent") == "true" || r.URL.Query().Get("hard") == "true"
	vPath := file.Path
	if vPath == "" {
		vPath = file.Name
	}

	s.dbMu.RLock()
	database := s.db
	s.dbMu.RUnlock()

	if permanent {
		if s.tg != nil && file.TelegramMessageID > 0 {
			_ = s.tg.WithClient(r.Context(), func(runCtx context.Context) error {
				_ = s.tg.EnsureStorageChannel(runCtx)
				return s.tg.DeleteMessages(runCtx, file.TelegramMessageID)
			})
		}
		if err := database.HardDeleteFile(file.ID); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
	} else {
		if err := database.SoftDeleteFile(file.ID); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
	}
	s.cache.Delete(file.ID)

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"success":      true,
		"deleted_id":   file.ID,
		"deleted_path": vPath,
		"permanent":    permanent,
	})
}

// handleV1DeleteFile serves DELETE /api/v1/files/{id} (No-Auth).
func (s *Server) handleV1DeleteFile(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	s.dbMu.RLock()
	database := s.db
	s.dbMu.RUnlock()

	file, err := database.GetFile(id)
	if err != nil {
		http.Error(w, "file not found", http.StatusNotFound)
		return
	}
	s.deleteFileForV1(w, r, file)
}

// handleRawDelete serves DELETE /raw/{path...} (No-Auth).
func (s *Server) handleRawDelete(w http.ResponseWriter, r *http.Request) {
	rawPath := r.PathValue("path")
	s.dbMu.RLock()
	database := s.db
	s.dbMu.RUnlock()

	_, file, err := database.ResolvePath(rawPath)
	if err != nil || file == nil {
		http.Error(w, "file not found", http.StatusNotFound)
		return
	}
	file.Path = database.BuildVirtualPath(file)
	s.deleteFileForV1(w, r, file)
}

// handleQRCode generates a PNG QR code completely locally using rsc.io/qr (zero external API leak).
func (s *Server) handleQRCode(w http.ResponseWriter, r *http.Request) {
	data := r.URL.Query().Get("data")
	if data == "" || len(data) > 2048 {
		http.Error(w, "invalid data parameter", http.StatusBadRequest)
		return
	}

	code, err := qr.Encode(data, qr.M)
	if err != nil {
		http.Error(w, "failed to encode qr: "+err.Error(), http.StatusInternalServerError)
		return
	}
	code.Scale = 6
	pngBytes := code.PNG()

	w.Header().Set("Content-Type", "image/png")
	w.Header().Set("Cache-Control", "public, max-age=3600")
	w.Header().Set("Content-Length", strconv.Itoa(len(pngBytes)))
	_, _ = w.Write(pngBytes)
}
