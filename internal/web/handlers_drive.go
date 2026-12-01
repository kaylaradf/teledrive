package web

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"path/filepath"
	"strconv"
	"strings"

	"teledrive/internal/crypto"
	"teledrive/internal/db"
	"teledrive/internal/telegram"
)

func (s *Server) handleListFolders(w http.ResponseWriter, r *http.Request) {
	database := s.getDB()
	if r.URL.Query().Get("all") == "true" {
		folders, err := database.ListAllFolders()
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		if folders == nil {
			folders = []db.Folder{}
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(folders)
		return
	}

	var parentID *string
	if p := r.URL.Query().Get("folder_id"); p != "" {
		parentID = &p
	} else if p := r.URL.Query().Get("parent_id"); p != "" {
		parentID = &p
	}

	folders, err := database.ListFolders(parentID)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	if folders == nil {
		folders = []db.Folder{}
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(folders)
}

func (s *Server) handleCreateFolder(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Name     string  `json:"name"`
		ParentID *string `json:"parent_id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.Name == "" {
		http.Error(w, "invalid folder data", http.StatusBadRequest)
		return
	}

	folder, err := s.getDB().CreateFolder(body.Name, body.ParentID)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	_ = json.NewEncoder(w).Encode(folder)
}

func (s *Server) handleUpdateFolder(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var body struct {
		Name     *string `json:"name"`
		ParentID *string `json:"parent_id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		http.Error(w, "invalid payload", http.StatusBadRequest)
		return
	}

	database := s.getDB()
	if body.Name != nil && *body.Name != "" {
		if err := database.RenameFolder(id, *body.Name); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
	}
	if body.ParentID != nil {
		if err := database.MoveFolder(id, body.ParentID); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
	}
	w.WriteHeader(http.StatusOK)
}

func (s *Server) handleDeleteFolder(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if err := s.getDB().DeleteFolder(id); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleListFiles(w http.ResponseWriter, r *http.Request) {
	database := s.getDB()
	search := r.URL.Query().Get("search")
	status := r.URL.Query().Get("status")
	if search != "" || status == "pending" || status == "done" {
		if status == "" {
			status = "all"
		}
		files, _, err := database.ListFilesV1(search, status, 250, 0)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		if files == nil {
			files = []db.File{}
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(files)
		return
	}

	var folderID *string
	if f := r.URL.Query().Get("folder_id"); f != "" {
		folderID = &f
	}

	files, err := database.ListFiles(folderID)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	if files == nil {
		files = []db.File{}
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(files)
}

func (s *Server) handleGetStats(w http.ResponseWriter, r *http.Request) {
	stats, err := s.getDB().GetStorageStats()
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(stats)
}

func (s *Server) handleUpdateFile(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var body struct {
		Name     *string `json:"name"`
		FolderID *string `json:"folder_id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		http.Error(w, "invalid payload", http.StatusBadRequest)
		return
	}

	database := s.getDB()
	if body.Name != nil && *body.Name != "" {
		if err := database.RenameFile(id, *body.Name); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
	}
	if body.FolderID != nil {
		if err := database.MoveFile(id, body.FolderID); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
	}
	w.WriteHeader(http.StatusOK)
}

func (s *Server) handleDeleteFile(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if err := s.getDB().DeleteFile(id); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	s.cache.Delete(id)
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleFileStream(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	file, err := s.getDB().GetFile(id)
	if err != nil {
		http.Error(w, "file not found", http.StatusNotFound)
		return
	}
	s.serveFileStream(w, r, file)
}

func (s *Server) handleFileDownload(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	file, err := s.getDB().GetFile(id)
	if err != nil {
		http.Error(w, "file not found", http.StatusNotFound)
		return
	}
	s.serveFileDownload(w, r, file)
}

func detectStreamMime(mimeType, fileName string) string {
	ext := strings.ToLower(filepath.Ext(fileName))
	if mimeType == "" || mimeType == "application/octet-stream" {
		switch ext {
		case ".mp4", ".m4v":
			return "video/mp4"
		case ".mov":
			return "video/mp4" // H.264/AAC MOV plays smoothly in Chrome/Edge/Safari as video/mp4
		case ".webm":
			return "video/webm"
		case ".mkv":
			return "video/x-matroska"
		case ".mp3":
			return "audio/mpeg"
		case ".m4a", ".aac":
			return "audio/mp4"
		case ".wav":
			return "audio/wav"
		case ".flac":
			return "audio/flac"
		case ".ogg", ".opus":
			return "audio/ogg"
		case ".pdf":
			return "application/pdf"
		case ".jpg", ".jpeg":
			return "image/jpeg"
		case ".png":
			return "image/png"
		case ".gif":
			return "image/gif"
		case ".webp":
			return "image/webp"
		case ".avif":
			return "image/avif"
		case ".heic":
			return "image/heic"
		case ".heif":
			return "image/heif"
		case ".svg":
			return "image/svg+xml"
		}
	}
	if mimeType == "video/quicktime" {
		return "video/mp4"
	}
	if mimeType == "" {
		return "application/octet-stream"
	}
	return mimeType
}

// buildContentDisposition builds an RFC 5987 safe Content-Disposition header for ASCII and Unicode filenames.
func buildContentDisposition(disposition, fileName string) string {
	safeASCII := strings.Map(func(r rune) rune {
		if r == '"' || r == '\\' || r == '\r' || r == '\n' || r < 0x20 || r > 0x7e {
			return '_'
		}
		return r
	}, fileName)
	if safeASCII == "" {
		safeASCII = "download"
	}
	return fmt.Sprintf(`%s; filename="%s"; filename*=UTF-8''%s`, disposition, safeASCII, url.PathEscape(fileName))
}

// lazyStreamWriter delays writing HTTP headers and Content-Length until the first chunk is ready,
// preventing premature Content-Length mismatches (which reverse proxies like Cloudflare turn into 502 Bad Gateway).
type lazyStreamWriter struct {
	w            http.ResponseWriter
	flusher      http.Flusher
	onFirstWrite func()
	wroteHeaders bool
	teeBuf       *bytes.Buffer
}

func (lw *lazyStreamWriter) Write(p []byte) (int, error) {
	if !lw.wroteHeaders {
		lw.wroteHeaders = true
		if lw.onFirstWrite != nil {
			lw.onFirstWrite()
		}
	}
	if lw.teeBuf != nil && len(p) > 0 {
		_, _ = lw.teeBuf.Write(p)
	}
	n, err := lw.w.Write(p)
	if lw.flusher != nil {
		lw.flusher.Flush()
	}
	return n, err
}

func (s *Server) serveFileStream(w http.ResponseWriter, r *http.Request, file *db.File) {
	contentType := detectStreamMime(file.MimeType, file.Name)
	s.serveTelegramFile(w, r, file, contentType, "inline", true)
}

func (s *Server) serveFileDownload(w http.ResponseWriter, r *http.Request, file *db.File) {
	contentType := file.MimeType
	if contentType == "" {
		contentType = detectStreamMime(file.MimeType, file.Name)
	}
	disposition := "attachment"
	if r.URL.Query().Get("inline") == "1" {
		disposition = "inline"
		contentType = detectStreamMime(file.MimeType, file.Name)
	}
	s.serveTelegramFile(w, r, file, contentType, disposition, disposition == "inline")
}

func (s *Server) serveTelegramFile(w http.ResponseWriter, r *http.Request, file *db.File, contentType, disposition string, allowBrowserCache bool) {
	etag := fmt.Sprintf(`"%s-%d"`, file.ID, file.Size)
	dispHeader := buildContentDisposition(disposition, file.Name)

	// 1. Handle 0-byte files cleanly without calling Telegram
	if file.Size <= 0 {
		w.Header().Set("Content-Type", contentType)
		w.Header().Set("Content-Disposition", dispHeader)
		w.Header().Set("ETag", etag)
		w.Header().Set("Content-Length", "0")
		w.WriteHeader(http.StatusOK)
		return
	}

	// 2. Serve instantaneously from bounded disk cache for small files/previews (<= 8 MB)
	if s.cache != nil {
		if cf, info, ok := s.cache.Open(file.ID, file.Size); ok {
			defer cf.Close()
			w.Header().Set("Content-Type", contentType)
			w.Header().Set("Content-Disposition", dispHeader)
			w.Header().Set("ETag", etag)
			if allowBrowserCache {
				w.Header().Set("Cache-Control", "private, max-age=3600")
			}
			http.ServeContent(w, r, file.Name, info.ModTime(), cf)
			return
		}
	}

	// 3. Handle HEAD requests immediately without pulling bytes from Telegram
	if r.Method == http.MethodHead {
		w.Header().Set("Content-Type", contentType)
		w.Header().Set("Content-Disposition", dispHeader)
		w.Header().Set("Accept-Ranges", "bytes")
		w.Header().Set("ETag", etag)
		w.Header().Set("Content-Length", strconv.FormatInt(file.Size, 10))
		if allowBrowserCache {
			w.Header().Set("Cache-Control", "private, max-age=3600")
		}
		w.WriteHeader(http.StatusOK)
		return
	}

	if s.tg == nil {
		http.Error(w, "Telegram storage client is not connected", http.StatusServiceUnavailable)
		return
	}

	rangeHeader := r.Header.Get("Range")
	start, end, hasRange, err := telegram.ParseRange(rangeHeader, file.Size)
	if err != nil {
		w.Header().Set("Content-Range", fmt.Sprintf("bytes */%d", file.Size))
		http.Error(w, "invalid range", http.StatusRequestedRangeNotSatisfiable)
		return
	}

	docID, _ := strconv.ParseInt(file.TelegramFileID, 10, 64)
	docHash, _ := strconv.ParseInt(file.TelegramAccessHash, 10, 64)

	flusher, _ := w.(http.Flusher)
	var cacheBuf *bytes.Buffer
	if !hasRange && s.cache != nil && file.Size <= s.cache.maxItemBytes {
		cacheBuf = bytes.NewBuffer(make([]byte, 0, file.Size))
	}

	lw := &lazyStreamWriter{
		w:       w,
		flusher: flusher,
		teeBuf:  cacheBuf,
		onFirstWrite: func() {
			w.Header().Set("Content-Type", contentType)
			w.Header().Set("Content-Disposition", dispHeader)
			w.Header().Set("Accept-Ranges", "bytes")
			w.Header().Set("ETag", etag)
			if allowBrowserCache {
				w.Header().Set("Cache-Control", "private, max-age=3600")
			}
			if hasRange {
				w.Header().Set("Content-Range", fmt.Sprintf("bytes %d-%d/%d", start, end, file.Size))
				w.Header().Set("Content-Length", strconv.FormatInt(end-start+1, 10))
				w.WriteHeader(http.StatusPartialContent)
			} else {
				w.Header().Set("Content-Length", strconv.FormatInt(file.Size, 10))
				w.WriteHeader(http.StatusOK)
			}
		},
	}

	var decryptor telegram.DecryptorFunc
	if file.IsEncrypted == 1 {
		key, iv := crypto.DeriveFileStreamKeyAndIV(s.cfg.SecretKey, file.ID)
		decryptor = func(data []byte, offset int64) ([]byte, error) {
			return crypto.TransformBytes(data, key, iv, offset)
		}
	}

	streamErr := s.tg.WithClient(r.Context(), func(runCtx context.Context) error {
		if hasRange {
			return s.tg.DownloadFileRange(runCtx, file.TelegramMessageID, docID, docHash, start, end, lw, s.limiter, decryptor)
		}
		return s.tg.DownloadFileFull(runCtx, file.TelegramMessageID, docID, docHash, lw, s.limiter, decryptor)
	})

	if streamErr != nil {
		if r.Context().Err() != nil {
			// Client closed the browser tab / aborted range request cleanly
			return
		}
		fmt.Printf("[Stream/%s] error for %s (%s, msg %d): %v\n", disposition, file.Name, file.ID, file.TelegramMessageID, streamErr)
		if !lw.wroteHeaders {
			low := strings.ToLower(streamErr.Error())
			switch {
			case strings.Contains(low, "not connected") || strings.Contains(low, "reconnecting") || strings.Contains(low, "connecting"):
				w.Header().Set("Retry-After", "3")
				http.Error(w, "Telegram storage is reconnecting, please retry in a moment: "+streamErr.Error(), http.StatusServiceUnavailable)
			case strings.Contains(low, "not found") || strings.Contains(low, "msg_id_invalid"):
				http.Error(w, "File message not found in Telegram storage channel", http.StatusNotFound)
			default:
				http.Error(w, "Failed to stream file from Telegram: "+streamErr.Error(), http.StatusBadGateway)
			}
		}
		return
	}

	// Cache completed full downloads/streams of small files for instant subsequent previews
	if cacheBuf != nil && int64(cacheBuf.Len()) == file.Size {
		s.cache.Put(file.ID, cacheBuf.Bytes())
	}
}

func (s *Server) handleBatchTrash(w http.ResponseWriter, r *http.Request) {
	var body struct {
		FileIDs   []string `json:"file_ids"`
		FolderIDs []string `json:"folder_ids"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		http.Error(w, "invalid payload", http.StatusBadRequest)
		return
	}
	if err := s.getDB().BatchTrash(body.FileIDs, body.FolderIDs); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	for _, id := range body.FileIDs {
		s.cache.Delete(id)
	}
	w.WriteHeader(http.StatusOK)
}

func (s *Server) handleBatchMove(w http.ResponseWriter, r *http.Request) {
	var body struct {
		FileIDs        []string `json:"file_ids"`
		FolderIDs      []string `json:"folder_ids"`
		TargetFolderID *string  `json:"target_folder_id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		http.Error(w, "invalid payload", http.StatusBadRequest)
		return
	}
	if err := s.getDB().BatchMove(body.FileIDs, body.FolderIDs, body.TargetFolderID); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusOK)
}

