package telegram

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/gotd/td/tgerr"
)

func TestParseRange(t *testing.T) {
	fileSize := int64(1000)

	// 1. Empty range -> full file
	start, end, hasRange, err := ParseRange("", fileSize)
	if err != nil || hasRange || start != 0 || end != 999 {
		t.Fatalf("Empty range test failed: start=%d end=%d hasRange=%v err=%v", start, end, hasRange, err)
	}

	// 2. Explicit range
	start, end, hasRange, err = ParseRange("bytes=100-200", fileSize)
	if err != nil || !hasRange || start != 100 || end != 200 {
		t.Fatalf("Explicit range failed: start=%d end=%d hasRange=%v err=%v", start, end, hasRange, err)
	}

	// 3. Open-ended range
	start, end, hasRange, err = ParseRange("bytes=500-", fileSize)
	if err != nil || !hasRange || start != 500 || end != 999 {
		t.Fatalf("Open-ended range failed: start=%d end=%d hasRange=%v err=%v", start, end, hasRange, err)
	}

	// 4. Suffix range
	start, end, hasRange, err = ParseRange("bytes=-200", fileSize)
	if err != nil || !hasRange || start != 800 || end != 999 {
		t.Fatalf("Suffix range failed: start=%d end=%d hasRange=%v err=%v", start, end, hasRange, err)
	}

	// 5. Invalid ranges
	_, _, _, err = ParseRange("bytes=800-200", fileSize)
	if err == nil {
		t.Fatalf("Expected error for inverted range 800-200, got nil")
	}

	_, _, _, err = ParseRange("bytes=2000-", fileSize)
	if err == nil {
		t.Fatalf("Expected error for out-of-bounds start, got nil")
	}

	// 6. Zero-byte file edge cases
	start, end, hasRange, err = ParseRange("", 0)
	if err != nil || hasRange || start != 0 || end != -1 {
		t.Fatalf("Zero-byte empty range failed: start=%d end=%d hasRange=%v err=%v", start, end, hasRange, err)
	}
	if _, _, _, err = ParseRange("bytes=0-0", 0); err == nil {
		t.Fatalf("Expected range error for zero-byte file")
	}
}

func TestDownloadErrorClassifiers(t *testing.T) {
	if !isFileReferenceError(tgerr.New(400, "FILE_REFERENCE_EXPIRED")) {
		t.Fatalf("expected FILE_REFERENCE_EXPIRED to be detected")
	}
	if !isFileReferenceError(tgerr.New(400, "FILE_REFERENCE_EMPTY")) {
		t.Fatalf("expected FILE_REFERENCE_EMPTY to be detected")
	}
	if !isFileReferenceError(tgerr.New(400, "FILE_REFERENCE_0_EXPIRED")) {
		t.Fatalf("expected FILE_REFERENCE_0_EXPIRED to be detected")
	}
	if isFileReferenceError(errors.New("some unrelated error")) {
		t.Fatalf("did not expect unrelated error to match FILE_REFERENCE")
	}

	dcID, ok := asFileMigrateDC(tgerr.New(303, "FILE_MIGRATE_5"))
	if !ok || dcID != 5 {
		t.Fatalf("expected FILE_MIGRATE_5 -> dc 5, got ok=%v dc=%d", ok, dcID)
	}
	if _, ok := asFileMigrateDC(tgerr.New(400, "MSG_ID_INVALID")); ok {
		t.Fatalf("did not expect MSG_ID_INVALID to match FILE_MIGRATE")
	}
}

func TestClientManager_FileRefCache(t *testing.T) {
	m := &ClientManager{fileRefs: make(map[int]cachedFileRef)}
	ref := []byte{1, 2, 3, 4}
	m.CacheFileReference(42, 1001, 2002, ref)

	got, ok := m.GetCachedFileReference(42)
	if !ok || got.DocID != 1001 || got.AccessHash != 2002 || len(got.FileReference) != 4 {
		t.Fatalf("unexpected cached file ref: ok=%v got=%+v", ok, got)
	}
	m.InvalidateFileReference(42)
	if _, ok := m.GetCachedFileReference(42); ok {
		t.Fatalf("expected invalidated file ref to miss")
	}
}

func TestSafeLimiter_AcquireDownload(t *testing.T) {
	l := &SafeLimiter{downloadSem: make(chan struct{}, 2)}
	rel1, err := l.AcquireDownload(context.Background())
	if err != nil {
		t.Fatalf("slot 1 failed: %v", err)
	}
	rel2, err := l.AcquireDownload(context.Background())
	if err != nil {
		t.Fatalf("slot 2 failed: %v", err)
	}

	shortCtx, cancel := context.WithTimeout(context.Background(), 40*time.Millisecond)
	defer cancel()
	if _, err := l.AcquireDownload(shortCtx); err == nil {
		t.Fatalf("expected slot 3 to block and time out")
	}

	rel1()
	rel3, err := l.AcquireDownload(context.Background())
	if err != nil {
		t.Fatalf("slot 3 after release failed: %v", err)
	}
	rel2()
	rel3()
}
