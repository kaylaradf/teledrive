package telegram

import (
	"context"
	"errors"
	"fmt"
	"io"
	"strconv"
	"strings"
	"time"

	"github.com/gotd/td/telegram"
	"github.com/gotd/td/tg"
	"github.com/gotd/td/tgerr"
)

const downloadChunkSize = 512 * 1024 // 512 KB per MTProto upload.getFile part

// ParseRange parses an HTTP Range header (e.g. "bytes=0-1023", "bytes=100-", "bytes=-500").
// Returns start, end (inclusive), hasRange boolean, or an error if invalid.
func ParseRange(rangeHeader string, fileSize int64) (int64, int64, bool, error) {
	if rangeHeader == "" {
		if fileSize <= 0 {
			return 0, -1, false, nil
		}
		return 0, fileSize - 1, false, nil
	}

	if fileSize <= 0 {
		return 0, 0, false, errors.New("range not satisfiable for empty file")
	}

	if !strings.HasPrefix(rangeHeader, "bytes=") {
		return 0, 0, false, errors.New("invalid range unit")
	}

	raw := strings.TrimPrefix(rangeHeader, "bytes=")
	// If multiple ranges are requested, serve the first range cleanly
	if comma := strings.IndexByte(raw, ','); comma >= 0 {
		raw = strings.TrimSpace(raw[:comma])
	}
	parts := strings.Split(raw, "-")
	if len(parts) != 2 {
		return 0, 0, false, errors.New("invalid range format")
	}

	var start, end int64

	if parts[0] == "" {
		// Suffix range: bytes=-500
		suffixLen, err := strconv.ParseInt(parts[1], 10, 64)
		if err != nil || suffixLen <= 0 {
			return 0, 0, false, errors.New("invalid suffix range length")
		}
		if suffixLen > fileSize {
			suffixLen = fileSize
		}
		start = fileSize - suffixLen
		end = fileSize - 1
		return start, end, true, nil
	}

	s, err := strconv.ParseInt(parts[0], 10, 64)
	if err != nil || s < 0 || s >= fileSize {
		return 0, 0, false, errors.New("range start out of bounds")
	}
	start = s

	if parts[1] == "" {
		// Open-ended range: bytes=100-
		end = fileSize - 1
	} else {
		e, err := strconv.ParseInt(parts[1], 10, 64)
		if err != nil || e < start {
			return 0, 0, false, errors.New("invalid range end")
		}
		if e >= fileSize {
			e = fileSize - 1
		}
		end = e
	}

	return start, end, true, nil
}

// isFileReferenceError detects Telegram FILE_REFERENCE_EXPIRED / FILE_REFERENCE_EMPTY / FILE_REFERENCE_INVALID errors.
func isFileReferenceError(err error) bool {
	if err == nil {
		return false
	}
	if rpcErr, ok := tgerr.As(err); ok {
		if strings.HasPrefix(rpcErr.Type, "FILE_REFERENCE") || strings.Contains(rpcErr.Message, "FILE_REFERENCE") {
			return true
		}
	}
	return strings.Contains(err.Error(), "FILE_REFERENCE")
}

// asFileMigrateDC extracts the target DC ID from a Telegram FILE_MIGRATE_X RPC error.
func asFileMigrateDC(err error) (int, bool) {
	if err == nil {
		return 0, false
	}
	if rpcErr, ok := tgerr.As(err); ok {
		if rpcErr.Type == "FILE_MIGRATE" && rpcErr.Argument > 0 {
			return rpcErr.Argument, true
		}
	}
	return 0, false
}

// DecryptorFunc defines a transformer that decrypts a chunk of bytes fetched at a specific offset.
type DecryptorFunc func(data []byte, offset int64) ([]byte, error)

// DownloadFull streams the complete document from Telegram to an io.Writer with per-chunk retry and FloodWait protection.
func (m *ClientManager) DownloadFull(ctx context.Context, docID, accessHash int64, w io.Writer, limiters ...*SafeLimiter) error {
	var limiter *SafeLimiter
	if len(limiters) > 0 && limiters[0] != nil {
		limiter = limiters[0]
	}
	return m.DownloadFileFull(ctx, 0, docID, accessHash, w, limiter)
}

// DownloadFileFull streams the complete document from Telegram with automatic FileReference refresh (via msgID) and FILE_MIGRATE handling.
func (m *ClientManager) DownloadFileFull(ctx context.Context, msgID int, docID, accessHash int64, w io.Writer, limiter *SafeLimiter, decryptors ...DecryptorFunc) error {
	var dec DecryptorFunc
	if len(decryptors) > 0 {
		dec = decryptors[0]
	}
	return m.downloadStream(ctx, msgID, docID, accessHash, 0, -1, false, w, limiter, dec)
}

// DownloadRange streams a specific byte range [start, end] from Telegram using aligned chunks.
func (m *ClientManager) DownloadRange(ctx context.Context, docID, accessHash int64, start, end int64, w io.Writer, limiter *SafeLimiter, decryptors ...DecryptorFunc) error {
	var dec DecryptorFunc
	if len(decryptors) > 0 {
		dec = decryptors[0]
	}
	return m.DownloadFileRange(ctx, 0, docID, accessHash, start, end, w, limiter, dec)
}

// DownloadFileRange streams a specific byte range [start, end] with automatic FileReference refresh (via msgID) and FILE_MIGRATE handling.
func (m *ClientManager) DownloadFileRange(ctx context.Context, msgID int, docID, accessHash int64, start, end int64, w io.Writer, limiter *SafeLimiter, decryptors ...DecryptorFunc) error {
	if end < start {
		return nil
	}
	var dec DecryptorFunc
	if len(decryptors) > 0 {
		dec = decryptors[0]
	}
	return m.downloadStream(ctx, msgID, docID, accessHash, start, end, true, w, limiter, dec)
}

func (m *ClientManager) downloadStream(
	ctx context.Context,
	msgID int,
	docID, accessHash int64,
	start, end int64,
	bounded bool,
	w io.Writer,
	limiter *SafeLimiter,
	decryptor DecryptorFunc,
) error {
	if limiter == nil {
		limiter = NewSafeLimiter()
	}

	location := &tg.InputDocumentFileLocation{
		ID:         docID,
		AccessHash: accessHash,
	}

	// Reuse fresh cached file_reference when available
	if cached, ok := m.GetCachedFileReference(msgID); ok {
		location.ID = cached.DocID
		location.AccessHash = cached.AccessHash
		location.FileReference = cached.FileReference
	}

	var dcAPI *tg.Client
	var dcCloser telegram.CloseInvoker
	defer func() {
		if dcCloser != nil {
			_ = dcCloser.Close()
		}
	}()

	const chunkSize = int64(downloadChunkSize)
	alignedStart := (start / chunkSize) * chunkSize
	currOffset := alignedStart

	for {
		if bounded && currOffset > end {
			break
		}
		if err := ctx.Err(); err != nil {
			return err
		}

		res, err := m.fetchChunkWithRecovery(ctx, msgID, location, currOffset, downloadChunkSize, limiter, &dcAPI, &dcCloser)
		if err != nil {
			return fmt.Errorf("upload.getFile offset %d: %w", currOffset, err)
		}

		var bytesData []byte
		switch f := res.(type) {
		case *tg.UploadFile:
			bytesData = f.Bytes
		default:
			return fmt.Errorf("unsupported upload file response type: %T", res)
		}

		if len(bytesData) == 0 {
			break
		}

		if decryptor != nil {
			decrypted, dErr := decryptor(bytesData, currOffset)
			if dErr != nil {
				return fmt.Errorf("decrypt chunk offset %d: %w", currOffset, dErr)
			}
			bytesData = decrypted
		}

		sliceStart := int64(0)
		sliceEnd := int64(len(bytesData))
		if bounded {
			chunkEnd := currOffset + int64(len(bytesData)) - 1
			if start > currOffset {
				sliceStart = start - currOffset
			}
			if end < chunkEnd {
				sliceEnd = int64(len(bytesData)) - (chunkEnd - end)
			}
		}

		if sliceStart < sliceEnd {
			if _, err := w.Write(bytesData[sliceStart:sliceEnd]); err != nil {
				return err
			}
		}

		currOffset += int64(len(bytesData))
		if len(bytesData) < downloadChunkSize {
			break
		}
		if bounded && currOffset > end {
			break
		}

		if err := limiter.Pace(ctx); err != nil {
			return err
		}
	}

	return nil
}

func (m *ClientManager) fetchChunkWithRecovery(
	ctx context.Context,
	msgID int,
	location *tg.InputDocumentFileLocation,
	offset int64,
	limit int,
	limiter *SafeLimiter,
	dcAPI **tg.Client,
	dcCloser *telegram.CloseInvoker,
) (tg.UploadFileClass, error) {
	var res tg.UploadFileClass
	refreshedRef := false
	migratedDC := 0

	err := limiter.ExecuteWithFloodWait(ctx, func() error {
		for {
			release, semErr := limiter.AcquireDownload(ctx)
			if semErr != nil {
				return semErr
			}

			activeAPI := m.API()
			if *dcAPI != nil {
				activeAPI = *dcAPI
			}

			rpcCtx, cancel := context.WithTimeout(ctx, 30*time.Second)
			r, rErr := activeAPI.UploadGetFile(rpcCtx, &tg.UploadGetFileRequest{
				Location: location,
				Offset:   offset,
				Limit:    limit,
			})
			cancel()
			release()

			if rErr == nil {
				m.TouchActivity()
				res = r
				return nil
			}

			if ctx.Err() != nil {
				return ctx.Err()
			}

			// 1. Handle expired/empty/invalid FileReference transparently via channels.getMessages
			if isFileReferenceError(rErr) && msgID > 0 && !refreshedRef {
				refreshedRef = true
				m.InvalidateFileReference(msgID)
				newDocID, newAccessHash, newRef, refErr := m.RefreshFileReference(ctx, msgID)
				if refErr != nil {
					return fmt.Errorf("refresh file reference (msg %d): %w", msgID, refErr)
				}
				location.ID = newDocID
				location.AccessHash = newAccessHash
				location.FileReference = newRef
				continue
			}

			// 2. Handle cross-DC FILE_MIGRATE_X transparently via gotd DC invoker
			if dcID, ok := asFileMigrateDC(rErr); ok && dcID != migratedDC {
				migratedDC = dcID
				invoker, dcErr := m.Client().DC(ctx, dcID, 1)
				if dcErr != nil {
					return fmt.Errorf("connect to DC %d for file download: %w", dcID, dcErr)
				}
				if *dcCloser != nil {
					_ = (*dcCloser).Close()
				}
				*dcCloser = invoker
				*dcAPI = tg.NewClient(invoker)
				continue
			}

			// 3. If the underlying MTProto engine closed, kick supervisor reconnect & reset DC invoker
			low := strings.ToLower(rErr.Error())
			if strings.Contains(low, "engine was closed") || strings.Contains(low, "client is closed") {
				if *dcCloser != nil {
					_ = (*dcCloser).Close()
					*dcCloser = nil
					*dcAPI = nil
				}
				m.TriggerReconnect()
				_ = m.waitUntilConnected(ctx, 10*time.Second)
			}

			return rErr
		}
	})

	return res, err
}
