package telegram

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"strings"
	"sync"
	"time"

	"github.com/gotd/td/tgerr"
)

// SafeLimiter coordinates single-worker upload concurrency, bounded download concurrency, pacing, and flood wait/transient error backoff.
type SafeLimiter struct {
	uploadMu       sync.Mutex
	downloadSem    chan struct{}
	pacingDelay    time.Duration
	maxRetries     int
	retryBaseDelay time.Duration
	retryMaxDelay  time.Duration
}

func NewSafeLimiter() *SafeLimiter {
	return &SafeLimiter{
		downloadSem:    make(chan struct{}, 4),
		pacingDelay:    30 * time.Millisecond,
		maxRetries:     5,
		retryBaseDelay: 500 * time.Millisecond,
		retryMaxDelay:  10 * time.Second,
	}
}

// AcquireUpload locks the single-worker upload mutex to prevent concurrent uploads in Safe Mode.
func (l *SafeLimiter) AcquireUpload() func() {
	l.uploadMu.Lock()
	return func() {
		l.uploadMu.Unlock()
	}
}

// AcquireDownload acquires a bounded concurrency slot for a single MTProto download chunk RPC.
// Respects context cancellation so aborted HTTP requests never block or leak slots.
func (l *SafeLimiter) AcquireDownload(ctx context.Context) (func(), error) {
	if l == nil || l.downloadSem == nil {
		return func() {}, nil
	}
	select {
	case l.downloadSem <- struct{}{}:
		return func() { <-l.downloadSem }, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

// Pace introduces a slight human-like delay between consecutive MTProto parts.
func (l *SafeLimiter) Pace(ctx context.Context) error {
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-time.After(l.pacingDelay):
		return nil
	}
}

// isTransientError classifies network glitches and temporary Telegram server errors that are safe to retry.
func isTransientError(err error) bool {
	if err == nil {
		return false
	}
	if errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) {
		return true
	}
	var netErr net.Error
	if errors.As(err, &netErr) {
		return true
	}
	if rpcErr, ok := tgerr.As(err); ok {
		if rpcErr.Code >= 500 {
			return true
		}
		switch rpcErr.Type {
		case "TIMEOUT", "INTERNAL", "RPC_CALL_FAIL", "RPC_MCGET_FAIL",
			"WORKER_BUSY_TOO_LONG_RETRY", "FILE_PART_MISSING":
			return true
		}
	}
	msg := strings.ToLower(err.Error())
	transientSubstrings := []string{
		"connection reset",
		"broken pipe",
		"use of closed network connection",
		"engine was closed",
		"client is closed",
		"i/o timeout",
		"tls handshake timeout",
		"rpc_call_fail",
		"timeout",
		"eof",
	}
	for _, s := range transientSubstrings {
		if strings.Contains(msg, s) {
			return true
		}
	}
	return false
}

// ExecuteWithFloodWait executes an MTProto call, retrying on FLOOD_WAIT_X and transient network/RPC errors.
func (l *SafeLimiter) ExecuteWithFloodWait(ctx context.Context, fn func() error) error {
	maxRetries := l.maxRetries
	if maxRetries <= 0 {
		maxRetries = 5
	}
	baseDelay := l.retryBaseDelay
	if baseDelay <= 0 {
		baseDelay = 500 * time.Millisecond
	}
	maxDelay := l.retryMaxDelay
	if maxDelay <= 0 {
		maxDelay = 10 * time.Second
	}

	var lastErr error
	for attempt := 0; attempt < maxRetries; attempt++ {
		if ctx.Err() != nil {
			return ctx.Err()
		}

		err := fn()
		if err == nil {
			return nil
		}
		lastErr = err

		// Do not retry if caller context was canceled or timed out
		if ctx.Err() != nil {
			return ctx.Err()
		}

		if d, ok := tgerr.AsFloodWait(err); ok {
			cooldown := d + 3*time.Second
			fmt.Printf("⚠️ Telegram FLOOD_WAIT encountered: pausing for %v (attempt %d/%d)...\n", cooldown, attempt+1, maxRetries)
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-time.After(cooldown):
				continue
			}
		}

		if isTransientError(err) && attempt < maxRetries-1 {
			backoff := baseDelay << attempt
			if backoff > maxDelay {
				backoff = maxDelay
			}
			fmt.Printf("⚠️ Transient MTProto error (%v): retrying in %v (attempt %d/%d)...\n", err, backoff, attempt+1, maxRetries)
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-time.After(backoff):
				continue
			}
		}

		return err
	}
	return fmt.Errorf("exceeded maximum retries (%d): %w", maxRetries, lastErr)
}
