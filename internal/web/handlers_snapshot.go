package web

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"

	"teledrive/internal/db"
	"teledrive/internal/telegram"
)

func (s *Server) handleListSnapshots(w http.ResponseWriter, r *http.Request) {
	if s.tg == nil {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode([]telegram.SnapshotInfo{})
		return
	}

	var snapshots []telegram.SnapshotInfo
	err := s.tg.WithClient(r.Context(), func(runCtx context.Context) error {
		if err := s.tg.EnsureStorageChannel(runCtx); err != nil {
			return err
		}
		var err error
		snapshots, err = s.tg.ListSnapshots(runCtx)
		return err
	})

	if err != nil {
		http.Error(w, fmt.Sprintf("Failed to list snapshots: %v", err), http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	if snapshots == nil {
		snapshots = []telegram.SnapshotInfo{}
	}
	_ = json.NewEncoder(w).Encode(snapshots)
}

func (s *Server) handleCreateSnapshot(w http.ResponseWriter, r *http.Request) {
	s.snapshotMu.Lock()
	defer s.snapshotMu.Unlock()

	s.dbMu.RLock()
	gzPath, err := s.db.CreateSnapshot()
	s.dbMu.RUnlock()
	if err != nil {
		http.Error(w, fmt.Sprintf("Failed to create snapshot: %v", err), http.StatusInternalServerError)
		return
	}
	defer os.Remove(gzPath)

	if s.tg == nil {
		http.Error(w, "Telegram MTProto client is not configured", http.StatusBadRequest)
		return
	}

	var msgID int
	err = s.tg.WithClient(r.Context(), func(runCtx context.Context) error {
		if err := s.tg.EnsureStorageChannel(runCtx); err != nil {
			return err
		}
		var err error
		msgID, err = s.tg.UploadSnapshot(runCtx, gzPath, s.limiter)
		return err
	})

	if err != nil {
		http.Error(w, fmt.Sprintf("Failed to upload snapshot: %v", err), http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"message_id": msgID,
		"message":    "Snapshot created, uploaded to Storage Channel, and retention applied",
	})
}

func (s *Server) handleRestoreSnapshot(w http.ResponseWriter, r *http.Request) {
	idStr := r.PathValue("id")
	msgID, err := strconv.Atoi(idStr)
	if err != nil || msgID <= 0 {
		http.Error(w, "Invalid snapshot ID", http.StatusBadRequest)
		return
	}

	if s.tg == nil {
		http.Error(w, "Telegram MTProto client is not configured", http.StatusBadRequest)
		return
	}

	s.snapshotMu.Lock()
	defer s.snapshotMu.Unlock()

	// Step 1: Download snapshot archive to temp file while current SQLite DB is still open
	// (avoids closing DB while MTProto session storage / channel lookup may still read it).
	tempGz := filepath.Join(os.TempDir(), fmt.Sprintf("teledrive-restore-%d-%d.db.gz", msgID, os.Getpid()))
	defer os.Remove(tempGz)

	err = s.tg.WithClient(r.Context(), func(runCtx context.Context) error {
		if err := s.tg.EnsureStorageChannel(runCtx); err != nil {
			return err
		}
		return s.tg.DownloadSnapshotToFile(runCtx, msgID, tempGz)
	})
	if err != nil {
		http.Error(w, fmt.Sprintf("Failed to download snapshot: %v", err), http.StatusBadGateway)
		return
	}

	// Step 2: Exclusively lock DB, close handle, decompress snapshot over DBPath, and reopen
	s.dbMu.Lock()
	defer s.dbMu.Unlock()

	if s.db != nil {
		_ = s.db.Close()
	}

	restoreErr := db.RestoreFromGzip(tempGz, s.cfg.DBPath)

	newDB, openErr := db.Open(s.cfg.DBPath)
	if openErr != nil {
		http.Error(w, fmt.Sprintf("Restore finished (err=%v) but failed to reopen DB: %v", restoreErr, openErr), http.StatusInternalServerError)
		return
	}
	s.db = newDB
	if s.tg != nil {
		s.tg.SetDB(newDB)
	}

	if restoreErr != nil {
		http.Error(w, fmt.Sprintf("Failed to restore snapshot: %v", restoreErr), http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"success": true,
		"message": fmt.Sprintf("Database successfully restored from snapshot message %d", msgID),
	})
}

func (s *Server) handleDownloadSnapshot(w http.ResponseWriter, r *http.Request) {
	idStr := r.PathValue("id")
	msgID, err := strconv.Atoi(idStr)
	if err != nil || msgID <= 0 {
		http.Error(w, "Invalid snapshot ID", http.StatusBadRequest)
		return
	}

	if s.tg == nil {
		http.Error(w, "Telegram MTProto client is not configured", http.StatusBadRequest)
		return
	}

	flusher, _ := w.(http.Flusher)
	lw := &lazyStreamWriter{
		w:       w,
		flusher: flusher,
		onFirstWrite: func() {
			w.Header().Set("Content-Type", "application/gzip")
			w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="teledrive-snapshot-%d.db.gz"`, msgID))
			w.WriteHeader(http.StatusOK)
		},
	}

	err = s.tg.WithClient(r.Context(), func(runCtx context.Context) error {
		if err := s.tg.EnsureStorageChannel(runCtx); err != nil {
			return err
		}
		return s.tg.DownloadSnapshotByID(runCtx, msgID, lw)
	})

	if err != nil && r.Context().Err() == nil {
		fmt.Printf("Error downloading snapshot %d: %v\n", msgID, err)
		if !lw.wroteHeaders {
			http.Error(w, fmt.Sprintf("Failed to download snapshot: %v", err), http.StatusBadGateway)
		}
	}
}

func (s *Server) handleDeleteSnapshot(w http.ResponseWriter, r *http.Request) {
	idStr := r.PathValue("id")
	msgID, err := strconv.Atoi(idStr)
	if err != nil || msgID <= 0 {
		http.Error(w, "Invalid snapshot ID", http.StatusBadRequest)
		return
	}

	if s.tg == nil {
		http.Error(w, "Telegram MTProto client is not configured", http.StatusBadRequest)
		return
	}

	err = s.tg.WithClient(r.Context(), func(runCtx context.Context) error {
		if err := s.tg.EnsureStorageChannel(runCtx); err != nil {
			return err
		}
		return s.tg.DeleteSnapshotByID(runCtx, msgID)
	})

	if err != nil {
		http.Error(w, fmt.Sprintf("Failed to delete snapshot: %v", err), http.StatusInternalServerError)
		return
	}

	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleUploadRestoreSnapshot(w http.ResponseWriter, r *http.Request) {
	// 50 MB max
	if err := r.ParseMultipartForm(50 << 20); err != nil {
		http.Error(w, "File too large or invalid multipart form", http.StatusBadRequest)
		return
	}

	file, _, err := r.FormFile("snapshot")
	if err != nil {
		http.Error(w, "Missing 'snapshot' file field", http.StatusBadRequest)
		return
	}
	defer file.Close()

	tempGz := filepath.Join(os.TempDir(), fmt.Sprintf("uploaded-restore-%d.db.gz", os.Getpid()))
	defer os.Remove(tempGz)

	dst, err := os.Create(tempGz)
	if err != nil {
		http.Error(w, "Failed to create temp file", http.StatusInternalServerError)
		return
	}
	if _, err := io.Copy(dst, file); err != nil {
		dst.Close()
		http.Error(w, "Failed to save uploaded snapshot", http.StatusInternalServerError)
		return
	}
	dst.Close()

	s.snapshotMu.Lock()
	defer s.snapshotMu.Unlock()

	s.dbMu.Lock()
	defer s.dbMu.Unlock()

	if s.db != nil {
		_ = s.db.Close()
	}

	if err := db.RestoreFromGzip(tempGz, s.cfg.DBPath); err != nil {
		// Attempt recover
		s.db, _ = db.Open(s.cfg.DBPath)
		if s.tg != nil && s.db != nil {
			s.tg.SetDB(s.db)
		}
		http.Error(w, fmt.Sprintf("Decompress and restore failed: %v", err), http.StatusInternalServerError)
		return
	}

	newDB, err := db.Open(s.cfg.DBPath)
	if err != nil {
		http.Error(w, fmt.Sprintf("Failed to reopen restored database: %v", err), http.StatusInternalServerError)
		return
	}
	s.db = newDB
	if s.tg != nil {
		s.tg.SetDB(newDB)
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"success": true,
		"message": "Local database snapshot restored successfully",
	})
}
