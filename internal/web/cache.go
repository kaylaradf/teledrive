package web

import (
	"crypto/sha256"
	"encoding/hex"
	"os"
	"path/filepath"
	"sort"
	"sync"
	"time"
)

const (
	// cacheMaxFileSize caps individual cached preview/stream files to 8 MB.
	cacheMaxFileSize = 8 * 1024 * 1024
	// cacheMaxTotalSize caps total on-disk cache usage to 150 MB.
	cacheMaxTotalSize = 150 * 1024 * 1024
)

type fileCache struct {
	dir           string
	maxItemBytes  int64
	maxTotalBytes int64
	mu            sync.Mutex
}

func newFileCache(dir string, maxItemBytes, maxTotalBytes int64) *fileCache {
	if dir == "" {
		dir = filepath.Join(os.TempDir(), "teledrive-cache")
	}
	if maxItemBytes <= 0 {
		maxItemBytes = cacheMaxFileSize
	}
	if maxTotalBytes <= 0 {
		maxTotalBytes = cacheMaxTotalSize
	}
	_ = os.MkdirAll(dir, 0700)
	return &fileCache{
		dir:           dir,
		maxItemBytes:  maxItemBytes,
		maxTotalBytes: maxTotalBytes,
	}
}

func (c *fileCache) keyPath(fileID string) string {
	sum := sha256.Sum256([]byte(fileID))
	return filepath.Join(c.dir, hex.EncodeToString(sum[:])+".bin")
}

// Open returns an open read handle and FileInfo if the file is cached and matches expectedSize.
func (c *fileCache) Open(fileID string, expectedSize int64) (*os.File, os.FileInfo, bool) {
	if c == nil || fileID == "" || expectedSize <= 0 || expectedSize > c.maxItemBytes {
		return nil, nil, false
	}
	p := c.keyPath(fileID)
	f, err := os.Open(p)
	if err != nil {
		return nil, nil, false
	}
	info, err := f.Stat()
	if err != nil || info.Size() != expectedSize {
		_ = f.Close()
		_ = os.Remove(p)
		return nil, nil, false
	}
	now := time.Now()
	_ = os.Chtimes(p, now, now)
	return f, info, true
}

// Put atomically writes decrypted file bytes to the cache and enforces the total size cap.
func (c *fileCache) Put(fileID string, data []byte) {
	if c == nil || fileID == "" || len(data) == 0 || int64(len(data)) > c.maxItemBytes {
		return
	}
	if err := os.MkdirAll(c.dir, 0700); err != nil {
		return
	}
	tmp, err := os.CreateTemp(c.dir, ".tmp-*")
	if err != nil {
		return
	}
	tmpName := tmp.Name()
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
		return
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpName)
		return
	}
	target := c.keyPath(fileID)
	if err := os.Rename(tmpName, target); err != nil {
		_ = os.Remove(tmpName)
		return
	}
	go c.evictIfNeeded()
}

// Delete removes a file's cached bytes (e.g. on delete or upsert).
func (c *fileCache) Delete(fileID string) {
	if c == nil || fileID == "" {
		return
	}
	_ = os.Remove(c.keyPath(fileID))
}

func (c *fileCache) evictIfNeeded() {
	c.mu.Lock()
	defer c.mu.Unlock()

	entries, err := os.ReadDir(c.dir)
	if err != nil {
		return
	}

	type cachedEntry struct {
		path    string
		size    int64
		modTime time.Time
	}

	var items []cachedEntry
	var total int64
	for _, e := range entries {
		if e.IsDir() || filepath.Ext(e.Name()) != ".bin" {
			continue
		}
		info, err := e.Info()
		if err != nil {
			continue
		}
		items = append(items, cachedEntry{
			path:    filepath.Join(c.dir, e.Name()),
			size:    info.Size(),
			modTime: info.ModTime(),
		})
		total += info.Size()
	}

	if total <= c.maxTotalBytes {
		return
	}

	// Evict least-recently-used entries first until under 80% of cap
	sort.Slice(items, func(i, j int) bool {
		return items[i].modTime.Before(items[j].modTime)
	})
	targetCap := (c.maxTotalBytes * 8) / 10
	for _, item := range items {
		if total <= targetCap {
			break
		}
		if err := os.Remove(item.path); err == nil {
			total -= item.size
		}
	}
}
