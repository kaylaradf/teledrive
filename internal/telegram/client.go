package telegram

import (
	"context"
	"fmt"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/cenkalti/backoff/v4"
	"github.com/gotd/td/telegram"
	"github.com/gotd/td/tg"
	"teledrive/internal/db"
)

const (
	ConnStateDisconnected = "disconnected"
	ConnStateConnecting   = "connecting"
	ConnStateConnected    = "connected"
	ConnStateReconnecting = "reconnecting"

	fileRefCacheTTL = 25 * time.Minute
)

type cachedFileRef struct {
	DocID         int64
	AccessHash    int64
	FileReference []byte
	FetchedAt     time.Time
}

type ClientManager struct {
	mu                  sync.RWMutex
	client              *telegram.Client
	api                 *tg.Client
	db                  *db.DB
	appID               int
	appHash             string
	secretKey           string
	storage             *EncryptedSessionStorage
	channelID           int64
	accessHash          int64
	configuredChannelID int64

	// Supervisor & live connection tracking
	bgRunning     bool
	state         string
	lastError     string
	cachedAccount *AccountInfo
	readyCh       chan struct{}
	reconnectCh   chan struct{}
	lastActivity  atomic.Int64

	// File reference cache keyed by Telegram storage channel message ID
	fileRefMu sync.RWMutex
	fileRefs  map[int]cachedFileRef
}

func newGotdClient(appID int, appHash string, storage *EncryptedSessionStorage) (*telegram.Client, *tg.Client) {
	// Organic client fingerprinting per ToS safe mode
	device := telegram.DeviceConfig{
		DeviceModel:    "PC 64bit",
		SystemVersion:  "Linux/x86_64",
		AppVersion:     "5.0.0",
		LangCode:       "en",
		SystemLangCode: "en",
	}

	b := backoff.NewExponentialBackOff()
	b.InitialInterval = 1 * time.Second
	b.MaxInterval = 30 * time.Second
	b.MaxElapsedTime = 0 // Retry indefinitely while context is active

	client := telegram.NewClient(appID, appHash, telegram.Options{
		SessionStorage:      storage,
		Device:              device,
		NoUpdates:           true,
		ReconnectionBackoff: func() backoff.BackOff { return b },
		RetryInterval:       2 * time.Second,
		MaxRetries:          5,
		DialTimeout:         15 * time.Second,
		MigrationTimeout:    30 * time.Second,
	})
	return client, tg.NewClient(client)
}

// NewClientManager configures a new MTProto client instance with Safe Mode client headers and resilience options.
func NewClientManager(database *db.DB, appID int, appHash, secretKey string) *ClientManager {
	storage := NewEncryptedSessionStorage(database, secretKey)
	client, api := newGotdClient(appID, appHash, storage)

	return &ClientManager{
		client:      client,
		api:         api,
		db:          database,
		appID:       appID,
		appHash:     appHash,
		secretKey:   secretKey,
		storage:     storage,
		state:       ConnStateDisconnected,
		readyCh:     make(chan struct{}),
		reconnectCh: make(chan struct{}, 1),
		fileRefs:    make(map[int]cachedFileRef),
	}
}

// TouchActivity records recent successful MTProto RPC traffic so keepalive skips redundant pings.
func (m *ClientManager) TouchActivity() {
	m.lastActivity.Store(time.Now().UnixNano())
}

// Client returns the underlying gotd telegram.Client.
func (m *ClientManager) Client() *telegram.Client {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return m.client
}

// API returns the raw tg.Client for MTProto RPC calls.
func (m *ClientManager) API() *tg.Client {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return m.api
}

// Run executes the client event loop until ctx is canceled.
// Intended for short-lived CLI commands (login, logout, backup, restore, upload).
func (m *ClientManager) Run(ctx context.Context, f func(ctx context.Context) error) error {
	return m.Client().Run(ctx, f)
}

// StartBackground runs a self-healing MTProto connection supervisor until ctx is canceled.
// If the connection drops, it automatically reconnects with exponential backoff and refreshes the client.
func (m *ClientManager) StartBackground(ctx context.Context) {
	m.mu.Lock()
	if m.bgRunning {
		m.mu.Unlock()
		return
	}
	m.bgRunning = true
	m.mu.Unlock()

	go func() {
		defer func() {
			m.mu.Lock()
			m.bgRunning = false
			m.state = ConnStateDisconnected
			m.mu.Unlock()
		}()

		retryDelay := 2 * time.Second
		const maxRetryDelay = 30 * time.Second

		for {
			if ctx.Err() != nil {
				return
			}

			// Wait cleanly if no Telegram session is configured yet
			m.mu.RLock()
			database := m.db
			m.mu.RUnlock()
			sessionStr, err := database.GetSetting("telegram_session")
			if err != nil || sessionStr == "" {
				m.mu.Lock()
				m.state = ConnStateDisconnected
				m.lastError = ""
				m.cachedAccount = nil
				m.mu.Unlock()

				select {
				case <-ctx.Done():
					return
				case <-m.reconnectCh:
					continue
				case <-time.After(10 * time.Second):
					continue
				}
			}

			// Create a fresh gotd client instance for each supervisor cycle so no stale socket/engine remains
			m.mu.Lock()
			if m.state == ConnStateDisconnected {
				m.state = ConnStateConnecting
			} else {
				m.state = ConnStateReconnecting
			}
			m.client, m.api = newGotdClient(m.appID, m.appHash, m.storage)
			m.readyCh = make(chan struct{})
			client := m.client
			m.mu.Unlock()

			cycleCtx, cycleCancel := context.WithCancel(ctx)
			runErr := client.Run(cycleCtx, func(runCtx context.Context) error {
				statusCtx, sCancel := context.WithTimeout(runCtx, 15*time.Second)
				status, sErr := client.Auth().Status(statusCtx)
				sCancel()
				if sErr != nil {
					return fmt.Errorf("auth status check: %w", sErr)
				}
				if !status.Authorized {
					m.mu.Lock()
					m.state = ConnStateDisconnected
					m.cachedAccount = &AccountInfo{Authorized: false, State: ConnStateDisconnected}
					m.mu.Unlock()
					return fmt.Errorf("telegram session is not authorized")
				}

				if chErr := m.EnsureStorageChannel(runCtx); chErr != nil {
					fmt.Fprintf(os.Stderr, "[MTProto] Warning: ensure storage channel failed: %v\n", chErr)
				}

				info := &AccountInfo{
					Authorized: true,
					State:      ConnStateConnected,
				}
				if status.User != nil {
					info.ID = status.User.ID
					info.FirstName = status.User.FirstName
					info.LastName = status.User.LastName
					info.Username = status.User.Username
					info.Phone = status.User.Phone
				}

				m.mu.Lock()
				info.ChannelID = m.channelID
				m.cachedAccount = info
				m.state = ConnStateConnected
				m.lastError = ""
				select {
				case <-m.readyCh:
				default:
					close(m.readyCh)
				}
				m.mu.Unlock()

				retryDelay = 2 * time.Second
				m.TouchActivity()
				fmt.Println("✓ MTProto persistent connection established.")

				// Lightweight keepalive & manual reconnect listener:
				// Uses low-level MTProto Ping, skips when recent transfer traffic succeeded,
				// and requires 2 consecutive failures before recycling so heavy streams aren't interrupted.
				keepalive := time.NewTicker(45 * time.Second)
				defer keepalive.Stop()
				consecutivePingFails := 0

				for {
					select {
					case <-runCtx.Done():
						return runCtx.Err()
					case <-m.reconnectCh:
						fmt.Println("↻ MTProto manual reconnect triggered.")
						return fmt.Errorf("manual reconnect requested")
					case <-keepalive.C:
						lastAct := time.Unix(0, m.lastActivity.Load())
						if time.Since(lastAct) < 35*time.Second {
							consecutivePingFails = 0
							continue
						}
						pingCtx, pCancel := context.WithTimeout(runCtx, 20*time.Second)
						pErr := client.Ping(pingCtx)
						pCancel()
						if pErr == nil {
							consecutivePingFails = 0
							m.TouchActivity()
							continue
						}
						if runCtx.Err() != nil {
							return runCtx.Err()
						}
						consecutivePingFails++
						fmt.Fprintf(os.Stderr, "⚠️ MTProto keepalive ping failed (%d/2): %v\n", consecutivePingFails, pErr)
						if consecutivePingFails >= 2 {
							return fmt.Errorf("keepalive failed twice: %w", pErr)
						}
					}
				}
			})
			cycleCancel()

			if ctx.Err() != nil {
				return
			}

			m.mu.Lock()
			if runErr != nil {
				m.lastError = runErr.Error()
			}
			m.state = ConnStateReconnecting
			m.mu.Unlock()

			fmt.Fprintf(os.Stderr, "⚠️ MTProto runner interrupted (%v). Reconnecting in %v...\n", runErr, retryDelay)
			select {
			case <-ctx.Done():
				return
			case <-m.reconnectCh:
				retryDelay = 2 * time.Second
			case <-time.After(retryDelay):
				retryDelay *= 2
				if retryDelay > maxRetryDelay {
					retryDelay = maxRetryDelay
				}
			}
		}
	}()
}

// TriggerReconnect signals the background MTProto supervisor to recycle the connection immediately.
func (m *ClientManager) TriggerReconnect() {
	select {
	case m.reconnectCh <- struct{}{}:
	default:
	}
}

// waitUntilConnected waits for the background MTProto supervisor to reach ConnStateConnected.
func (m *ClientManager) waitUntilConnected(ctx context.Context, timeout time.Duration) error {
	waitCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	for {
		m.mu.RLock()
		state := m.state
		readyCh := m.readyCh
		lastErr := m.lastError
		m.mu.RUnlock()

		if state == ConnStateConnected {
			return nil
		}

		select {
		case <-readyCh:
			// Re-check state in case readyCh belonged to an older cycle
			continue
		case <-waitCtx.Done():
			m.mu.RLock()
			curState := m.state
			curErr := m.lastError
			m.mu.RUnlock()
			if curState == ConnStateConnected {
				return nil
			}
			if curErr != "" {
				return fmt.Errorf("telegram client not connected (%s): %s", curState, curErr)
			}
			if lastErr != "" {
				return fmt.Errorf("telegram client not connected (%s): %s", curState, lastErr)
			}
			return fmt.Errorf("telegram client not connected (%s)", curState)
		}
	}
}

// WithClient executes fn using the persistent background MTProto connection if active,
// avoiding concurrent client.Run() calls. Falls back to Run() for one-off CLI commands.
func (m *ClientManager) WithClient(ctx context.Context, fn func(ctx context.Context) error) error {
	m.mu.RLock()
	running := m.bgRunning
	m.mu.RUnlock()

	if !running {
		return m.Run(ctx, fn)
	}

	if err := m.waitUntilConnected(ctx, 15*time.Second); err != nil {
		return err
	}

	err := fn(ctx)
	if err != nil {
		low := strings.ToLower(err.Error())
		if strings.Contains(low, "engine was closed") || strings.Contains(low, "client is closed") {
			m.TriggerReconnect()
		}
	}
	return err
}

// GetCachedFileReference returns a cached document file_reference if fresh.
func (m *ClientManager) GetCachedFileReference(msgID int) (cachedFileRef, bool) {
	if msgID <= 0 {
		return cachedFileRef{}, false
	}
	m.fileRefMu.RLock()
	ref, ok := m.fileRefs[msgID]
	m.fileRefMu.RUnlock()
	if !ok || time.Since(ref.FetchedAt) > fileRefCacheTTL {
		return cachedFileRef{}, false
	}
	return ref, true
}

// CacheFileReference stores a fresh document file_reference in memory.
func (m *ClientManager) CacheFileReference(msgID int, docID, accessHash int64, fileRef []byte) {
	if msgID <= 0 || len(fileRef) == 0 {
		return
	}
	cp := make([]byte, len(fileRef))
	copy(cp, fileRef)

	m.fileRefMu.Lock()
	if m.fileRefs == nil {
		m.fileRefs = make(map[int]cachedFileRef)
	}
	// Cap cache size to prevent unbounded memory growth
	if len(m.fileRefs) > 4096 {
		m.fileRefs = make(map[int]cachedFileRef)
	}
	m.fileRefs[msgID] = cachedFileRef{
		DocID:         docID,
		AccessHash:    accessHash,
		FileReference: cp,
		FetchedAt:     time.Now(),
	}
	m.fileRefMu.Unlock()
}

// InvalidateFileReference removes a cached file_reference entry.
func (m *ClientManager) InvalidateFileReference(msgID int) {
	if msgID <= 0 {
		return
	}
	m.fileRefMu.Lock()
	delete(m.fileRefs, msgID)
	m.fileRefMu.Unlock()
}

// RefreshFileReference refetches a message from the Storage Channel via channels.getMessages
// to obtain a fresh, non-expired Telegram FileReference (and updated document ID/access hash).
func (m *ClientManager) RefreshFileReference(ctx context.Context, msgID int) (int64, int64, []byte, error) {
	if msgID <= 0 {
		return 0, 0, nil, fmt.Errorf("invalid telegram message id %d", msgID)
	}

	channelID, accessHash, err := m.StorageChannel()
	if err != nil {
		if ensureErr := m.EnsureStorageChannel(ctx); ensureErr != nil {
			return 0, 0, nil, fmt.Errorf("ensure storage channel: %w", ensureErr)
		}
		channelID, accessHash, err = m.StorageChannel()
		if err != nil {
			return 0, 0, nil, err
		}
	}

	rpcCtx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()

	res, err := m.API().ChannelsGetMessages(rpcCtx, &tg.ChannelsGetMessagesRequest{
		Channel: &tg.InputChannel{
			ChannelID:  channelID,
			AccessHash: accessHash,
		},
		ID: []tg.InputMessageClass{&tg.InputMessageID{ID: msgID}},
	})
	if err != nil {
		return 0, 0, nil, fmt.Errorf("channels.getMessages(%d): %w", msgID, err)
	}
	m.TouchActivity()

	var messages []tg.MessageClass
	switch r := res.(type) {
	case *tg.MessagesChannelMessages:
		messages = r.Messages
	case *tg.MessagesMessages:
		messages = r.Messages
	case *tg.MessagesMessagesSlice:
		messages = r.Messages
	}

	for _, msgClass := range messages {
		msg, ok := msgClass.(*tg.Message)
		if !ok || msg.ID != msgID {
			continue
		}
		if media, ok := msg.Media.(*tg.MessageMediaDocument); ok {
			if doc, ok := media.Document.(*tg.Document); ok {
				m.CacheFileReference(msgID, doc.ID, doc.AccessHash, doc.FileReference)
				return doc.ID, doc.AccessHash, doc.FileReference, nil
			}
		}
	}

	return 0, 0, nil, fmt.Errorf("telegram message %d not found or contains no document", msgID)
}

// SetStorageChannel caches the active storage channel credentials.
func (m *ClientManager) SetStorageChannel(channelID, accessHash int64) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.channelID = channelID
	m.accessHash = accessHash
	if m.cachedAccount != nil {
		m.cachedAccount.ChannelID = channelID
	}
}

// SetConfiguredChannelID sets an explicit storage channel ID from configuration or env var.
func (m *ClientManager) SetConfiguredChannelID(channelID int64) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.configuredChannelID = channelID
}

// SetDB updates the database reference (e.g. after snapshot restoration) including the session storage.
func (m *ClientManager) SetDB(database *db.DB) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.db = database
	if m.storage != nil {
		m.storage.SetDB(database)
	}
}

// StorageChannel returns the active storage channel channel_id and access_hash.
func (m *ClientManager) StorageChannel() (int64, int64, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	if m.channelID == 0 {
		return 0, 0, fmt.Errorf("storage channel not initialized")
	}
	return m.channelID, m.accessHash, nil
}

// AccountInfo holds metadata about the connected Telegram user and active storage channel.
type AccountInfo struct {
	Authorized bool   `json:"authorized"`
	State      string `json:"state"`
	LastError  string `json:"last_error,omitempty"`
	ID         int64  `json:"id,omitempty"`
	FirstName  string `json:"first_name,omitempty"`
	LastName   string `json:"last_name,omitempty"`
	Username   string `json:"username,omitempty"`
	Phone      string `json:"phone,omitempty"`
	ChannelID  int64  `json:"channel_id,omitempty"`
}

// GetAccountInfo returns the authorization status, connection state, and user profile of the current Telegram session.
func (m *ClientManager) GetAccountInfo(ctx context.Context) (*AccountInfo, error) {
	m.mu.RLock()
	database := m.db
	bgRunning := m.bgRunning
	state := m.state
	lastErr := m.lastError
	cached := m.cachedAccount
	channelID := m.channelID
	client := m.client
	m.mu.RUnlock()

	if database == nil {
		return &AccountInfo{Authorized: false, State: ConnStateDisconnected}, nil
	}

	sessionStr, err := database.GetSetting("telegram_session")
	if err != nil || sessionStr == "" {
		return &AccountInfo{Authorized: false, State: ConnStateDisconnected}, nil
	}

	// If background supervisor is running and already authenticated, return cached state
	// so heavy uploads/downloads never trigger false disconnect banners.
	if bgRunning && cached != nil && cached.Authorized {
		cp := *cached
		cp.State = state
		cp.LastError = lastErr
		cp.ChannelID = channelID
		return &cp, nil
	}

	// If supervisor is actively connecting/reconnecting, report that honestly instead of claiming disconnected.
	if bgRunning && (state == ConnStateConnecting || state == ConnStateReconnecting) {
		return &AccountInfo{
			Authorized: false,
			State:      state,
			LastError:  lastErr,
			ChannelID:  channelID,
		}, nil
	}

	timeoutCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()

	status, err := client.Auth().Status(timeoutCtx)
	if err != nil || !status.Authorized {
		return &AccountInfo{
			Authorized: false,
			State:      state,
			LastError:  lastErr,
		}, nil
	}

	info := &AccountInfo{
		Authorized: true,
		State:      ConnStateConnected,
		ChannelID:  channelID,
	}
	if status.User != nil {
		info.ID = status.User.ID
		info.FirstName = status.User.FirstName
		info.LastName = status.User.LastName
		info.Username = status.User.Username
		info.Phone = status.User.Phone
	}

	m.mu.Lock()
	m.cachedAccount = info
	m.mu.Unlock()

	return info, nil
}

// Disconnect revokes the active MTProto session on Telegram and clears local session credentials.
func (m *ClientManager) Disconnect(ctx context.Context) error {
	m.mu.Lock()
	database := m.db
	client := m.client
	api := m.api
	m.mu.Unlock()

	// 1. Attempt graceful remote MTProto session revocation if session exists
	if database != nil {
		if sessionStr, err := database.GetSetting("telegram_session"); err == nil && sessionStr != "" {
			timeoutCtx, cancel := context.WithTimeout(ctx, 3*time.Second)
			defer cancel()
			if status, err := client.Auth().Status(timeoutCtx); err == nil && status.Authorized {
				_, _ = api.AuthLogOut(timeoutCtx)
			}
		}

		// 2. Wipe local session and storage channel settings from SQLite
		_ = database.DeleteSetting("telegram_session")
		_ = database.DeleteSetting("storage_channel_id")
		_ = database.DeleteSetting("storage_channel_hash")
	}

	// 3. Clear in-memory active channel state
	m.mu.Lock()
	m.channelID = 0
	m.accessHash = 0
	m.cachedAccount = nil
	m.state = ConnStateDisconnected
	m.lastError = ""
	m.mu.Unlock()

	// Wake background supervisor so it transitions cleanly to disconnected
	m.TriggerReconnect()
	return nil
}


