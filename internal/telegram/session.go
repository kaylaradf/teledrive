package telegram

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"sync"

	"github.com/gotd/td/session"
	"teledrive/internal/crypto"
	"teledrive/internal/db"
)

// EncryptedSessionStorage implements session.Storage using SQLite and AES-256-GCM.
type EncryptedSessionStorage struct {
	mu        sync.RWMutex
	db        *db.DB
	secretKey []byte
}

func NewEncryptedSessionStorage(database *db.DB, secretKey string) *EncryptedSessionStorage {
	return &EncryptedSessionStorage{
		db:        database,
		secretKey: crypto.DeriveKey(secretKey),
	}
}

// SetDB updates the underlying database reference safely (e.g. after snapshot hot-restore).
func (s *EncryptedSessionStorage) SetDB(database *db.DB) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.db = database
}

func (s *EncryptedSessionStorage) getDB() *db.DB {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.db
}

func (s *EncryptedSessionStorage) LoadSession(ctx context.Context) ([]byte, error) {
	database := s.getDB()
	if database == nil {
		return nil, session.ErrNotFound
	}
	val, err := database.GetSetting("telegram_session")
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, session.ErrNotFound
		}
		return nil, fmt.Errorf("load session from db: %w", err)
	}
	if val == "" {
		return nil, session.ErrNotFound
	}

	decrypted, err := crypto.Decrypt(val, s.secretKey)
	if err != nil {
		return nil, fmt.Errorf("decrypt session: %w", err)
	}
	return decrypted, nil
}

func (s *EncryptedSessionStorage) StoreSession(ctx context.Context, data []byte) error {
	database := s.getDB()
	if database == nil {
		return fmt.Errorf("session storage db is nil")
	}
	encrypted, err := crypto.Encrypt(data, s.secretKey)
	if err != nil {
		return fmt.Errorf("encrypt session: %w", err)
	}
	return database.SetSetting("telegram_session", encrypted)
}
