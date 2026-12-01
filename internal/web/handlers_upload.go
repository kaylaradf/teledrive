package web

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strconv"

	"teledrive/internal/crypto"
	"teledrive/internal/telegram"
)

const ClientChunkSize = 5 * 1024 * 1024 // 5 MB per client HTTP chunk

func (s *Server) handleUploadInit(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Name     string  `json:"name"`
		Size     int64   `json:"size"`
		MimeType string  `json:"mime_type"`
		FolderID *string `json:"folder_id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.Name == "" || body.Size < 0 {
		http.Error(w, "invalid upload init payload", http.StatusBadRequest)
		return
	}

	totalParts := 0
	if body.Size > 0 {
		totalParts = int((body.Size + telegram.PartSize - 1) / telegram.PartSize)
		if totalParts == 0 {
			totalParts = 1
		}
	}

	tgFileID := telegram.GenerateRandomID()
	session, err := s.getDB().CreateUploadSession(body.FolderID, body.Name, body.Size, body.MimeType, totalParts, tgFileID)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"id":          session.ID,
		"chunk_size":  ClientChunkSize,
		"total_parts": totalParts,
	})
}

func (s *Server) handleUploadChunk(w http.ResponseWriter, r *http.Request) {
	if s.tg == nil {
		http.Error(w, "Telegram storage client is not connected", http.StatusServiceUnavailable)
		return
	}

	// Parse 10 MB max memory for chunk
	if err := r.ParseMultipartForm(10 << 20); err != nil {
		http.Error(w, "parse multipart form error", http.StatusBadRequest)
		return
	}
	if r.MultipartForm != nil {
		defer r.MultipartForm.RemoveAll()
	}

	sessionID := r.FormValue("session_id")
	chunkIndex, err := strconv.Atoi(r.FormValue("chunk_index"))
	if err != nil {
		http.Error(w, "invalid chunk_index", http.StatusBadRequest)
		return
	}

	database := s.getDB()
	session, err := database.GetUploadSession(sessionID)
	if err != nil {
		http.Error(w, "upload session not found", http.StatusNotFound)
		return
	}
	if session.Size == 0 {
		w.WriteHeader(http.StatusOK)
		return
	}

	file, _, err := r.FormFile("chunk")
	if err != nil {
		http.Error(w, "chunk payload missing", http.StatusBadRequest)
		return
	}
	defer file.Close()

	chunkData, err := io.ReadAll(file)
	if err != nil {
		http.Error(w, "read chunk data failed", http.StatusInternalServerError)
		return
	}

	// Slices 5MB chunk into 512KB MTProto parts
	partsPerChunk := ClientChunkSize / telegram.PartSize // 10
	basePartIndex := chunkIndex * partsPerChunk

	// Derive file stream encryption key and IV using session.ID
	encKey, encIV := crypto.DeriveFileStreamKeyAndIV(s.cfg.SecretKey, session.ID)

	ctx := r.Context()
	unlock := s.limiter.AcquireUpload()
	defer unlock()

	err = s.tg.WithClient(ctx, func(runCtx context.Context) error {
		for offset := 0; offset < len(chunkData); offset += telegram.PartSize {
			end := offset + telegram.PartSize
			if end > len(chunkData) {
				end = len(chunkData)
			}
			partSlice := chunkData[offset:end]
			currentPartIndex := basePartIndex + (offset / telegram.PartSize)

			if currentPartIndex >= session.TotalParts {
				break
			}

			// Encrypt part slice at exact byte offset in file
			fileByteOffset := int64(currentPartIndex) * int64(telegram.PartSize)
			encSlice, encErr := crypto.TransformBytes(partSlice, encKey, encIV, fileByteOffset)
			if encErr != nil {
				return fmt.Errorf("encrypt part %d: %w", currentPartIndex, encErr)
			}

			if err := s.tg.UploadPart(runCtx, session.TelegramFileID, currentPartIndex, session.TotalParts, encSlice, s.limiter); err != nil {
				return fmt.Errorf("upload MTProto part %d: %w", currentPartIndex, err)
			}

			_, _ = database.IncrementUploadPart(session.ID)
			if err := s.limiter.Pace(runCtx); err != nil {
				return fmt.Errorf("upload canceled: %w", err)
			}
		}
		return nil
	})
	if err != nil {
		if ctx.Err() != nil {
			http.Error(w, err.Error(), http.StatusRequestTimeout)
			return
		}
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}

	w.WriteHeader(http.StatusOK)
}

func (s *Server) handleUploadComplete(w http.ResponseWriter, r *http.Request) {
	var body struct {
		SessionID string `json:"session_id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.SessionID == "" {
		http.Error(w, "invalid payload", http.StatusBadRequest)
		return
	}

	database := s.getDB()
	session, err := database.GetUploadSession(body.SessionID)
	if err != nil {
		http.Error(w, "upload session not found", http.StatusNotFound)
		return
	}

	var msgID int
	var docID, accessHash int64
	isEncrypted := 1
	if session.Size == 0 {
		isEncrypted = 0
	} else {
		if s.tg == nil {
			http.Error(w, "Telegram storage client is not connected", http.StatusServiceUnavailable)
			return
		}
		err = s.tg.WithClient(r.Context(), func(runCtx context.Context) error {
			if err := s.tg.EnsureStorageChannel(runCtx); err != nil {
				return err
			}
			var cErr error
			msgID, docID, accessHash, cErr = s.tg.CompleteUpload(runCtx, session.TelegramFileID, session.TotalParts, session.Name, session.MimeType, s.limiter)
			return cErr
		})
		if err != nil {
			http.Error(w, fmt.Sprintf("finalize upload on Telegram: %v", err), http.StatusInternalServerError)
			return
		}
	}

	file, err := database.CreateFileWithID(
		session.ID,
		session.FolderID,
		session.Name,
		session.Size,
		session.MimeType,
		msgID,
		strconv.FormatInt(docID, 10),
		strconv.FormatInt(accessHash, 10),
		"",
		isEncrypted,
	)
	if err != nil {
		http.Error(w, fmt.Sprintf("save file metadata: %v", err), http.StatusInternalServerError)
		return
	}

	_ = database.DeleteUploadSession(session.ID)

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	_ = json.NewEncoder(w).Encode(file)
}
