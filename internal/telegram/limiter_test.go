package telegram

import (
	"context"
	"errors"
	"io"
	"testing"
	"time"
)

func TestSafeLimiter_PaceAndAcquire(t *testing.T) {
	limiter := NewSafeLimiter()
	limiter.pacingDelay = 10 * time.Millisecond

	ctx := context.Background()

	// Verify pacing delay
	start := time.Now()
	if err := limiter.Pace(ctx); err != nil {
		t.Fatalf("Pace failed: %v", err)
	}
	elapsed := time.Since(start)
	if elapsed < 8*time.Millisecond {
		t.Fatalf("Pace completed too quickly: %v", elapsed)
	}

	// Verify sequential lock
	unlock1 := limiter.AcquireUpload()
	unlocked := false
	go func() {
		time.Sleep(20 * time.Millisecond)
		unlocked = true
		unlock1()
	}()

	unlock2 := limiter.AcquireUpload()
	defer unlock2()

	if !unlocked {
		t.Fatalf("AcquireUpload did not block until previous unlock!")
	}
}

func TestSafeLimiter_TransientRetryAndFailFast(t *testing.T) {
	limiter := NewSafeLimiter()
	limiter.retryBaseDelay = 2 * time.Millisecond
	limiter.retryMaxDelay = 10 * time.Millisecond
	limiter.maxRetries = 4

	ctx := context.Background()

	// 1. Transient io.EOF fails twice then succeeds on 3rd attempt
	attempts := 0
	err := limiter.ExecuteWithFloodWait(ctx, func() error {
		attempts++
		if attempts < 3 {
			return io.EOF
		}
		return nil
	})
	if err != nil {
		t.Fatalf("Expected transient retry to succeed, got: %v", err)
	}
	if attempts != 3 {
		t.Fatalf("Expected 3 attempts, got %d", attempts)
	}

	// 2. Non-transient error fails immediately on 1st attempt
	nonTransientAttempts := 0
	err = limiter.ExecuteWithFloodWait(ctx, func() error {
		nonTransientAttempts++
		return errors.New("FILE_REFERENCE_EXPIRED")
	})
	if err == nil {
		t.Fatalf("Expected non-transient error to be returned")
	}
	if nonTransientAttempts != 1 {
		t.Fatalf("Expected fail-fast (1 attempt) for non-transient error, got %d", nonTransientAttempts)
	}
}
