// Package sessions runs one hub session per attachment of the node (ADR 0007,
// Contract 2). Each session has its own runner, so its tasks and working
// directory belong to one instance; the download engines and the uploader are
// shared by all of them.
package sessions

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/bonaysoft/airkino/downloader/internal/node"
	"github.com/bonaysoft/airkino/downloader/internal/runner"
	"github.com/bonaysoft/airkino/downloader/internal/wsclient"
)

const defaultPollInterval = 2 * time.Second

// Target is the session of one saved attachment.
type Target struct {
	// Key names the session: its working directory under the download
	// directory and its scope in the shared engines.
	Key         string
	SessionURL  string
	InstanceURL string
	Source      string
	// Authorize returns the headers of one session request.
	Authorize  func(ctx context.Context) (http.Header, error)
	Attachment node.Attachment
}

// Config configures the Manager.
type Config struct {
	Key           *node.Key
	Attachments   *node.Attachments
	DownloadDir   string
	PartSizeBytes int64
	Engine        runner.DownloadEngine
	Stream        runner.StreamEngine
	Uploader      runner.DirectUploader

	AgentVersion string
	PingInterval time.Duration
	// PollInterval is how often attachments.json is read for attachments
	// another process saved or removed.
	PollInterval time.Duration
	Logger       *slog.Logger

	// OnRevoked is called after an attachment whose session the instance
	// refused (HTTP 401 or 403) was dropped. The cloud channel reports it as
	// attachment.revoked.
	OnRevoked func(attachment node.Attachment, status int)

	// Client adjusts each session's wsclient configuration; tests use it.
	Client func(*wsclient.Config)
}

// Manager keeps one session per attachment and follows attachments.json.
type Manager struct {
	cfg    Config
	logger *slog.Logger

	mu      sync.Mutex
	running map[string]*session
	// refused holds sessions their instance refused; they are not started
	// again until their attachment changes or is gone.
	refused map[string]string
	wg      sync.WaitGroup
}

type session struct {
	target   Target
	identity string
	cancel   context.CancelFunc
	done     chan struct{}
}

// New creates a Manager.
func New(cfg Config) (*Manager, error) {
	if cfg.Key == nil || cfg.Attachments == nil {
		return nil, errors.New("Key and Attachments are required")
	}
	if cfg.Engine == nil || cfg.Uploader == nil {
		return nil, errors.New("Engine and Uploader are required")
	}
	if strings.TrimSpace(cfg.DownloadDir) == "" {
		return nil, errors.New("DownloadDir is required")
	}
	if cfg.PollInterval <= 0 {
		cfg.PollInterval = defaultPollInterval
	}
	logger := cfg.Logger
	if logger == nil {
		logger = slog.Default()
	}
	return &Manager{
		cfg:     cfg,
		logger:  logger,
		running: map[string]*session{},
		refused: map[string]string{},
	}, nil
}

// Run keeps the sessions in step with attachments.json until ctx is
// canceled, then waits for every session and its tasks to stop.
func (m *Manager) Run(ctx context.Context) error {
	defer m.wg.Wait()
	ticker := time.NewTicker(m.cfg.PollInterval)
	defer ticker.Stop()
	waiting := false
	for {
		count, err := m.reconcile(ctx)
		if err != nil {
			m.logger.Error("failed to read attachments", "error", err)
		} else if count == 0 && !waiting {
			m.logger.Info("not joined to any instance yet; waiting for `airkino-downloader join` or AIRKINO_JOIN")
			waiting = true
		} else if count > 0 {
			waiting = false
		}
		select {
		case <-ctx.Done():
			return nil
		case <-ticker.C:
		}
	}
}

// Running lists the keys of the sessions that run now.
func (m *Manager) Running() []string {
	m.mu.Lock()
	defer m.mu.Unlock()
	keys := make([]string, 0, len(m.running))
	for key, s := range m.running {
		select {
		case <-s.done:
		default:
			keys = append(keys, key)
		}
	}
	return keys
}

// reconcile starts a session for each new or changed target and stops the
// session of each target that is gone. It returns how many targets there are.
func (m *Manager) reconcile(ctx context.Context) (int, error) {
	targets, err := m.targets()
	if err != nil {
		return 0, err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	for key, s := range m.running {
		select {
		case <-s.done:
			delete(m.running, key)
			continue
		default:
		}
		if target, ok := targets[key]; !ok || identity(target) != s.identity {
			m.logger.Info("attachment removed or replaced; stopping its session", "instance", s.target.InstanceURL, "session", key)
			s.cancel()
			delete(m.running, key)
		}
	}
	for key, refusedIdentity := range m.refused {
		if target, ok := targets[key]; !ok || identity(target) != refusedIdentity {
			delete(m.refused, key)
		}
	}
	for key, target := range targets {
		if _, ok := m.running[key]; ok {
			continue
		}
		if _, ok := m.refused[key]; ok {
			continue
		}
		m.start(ctx, target)
	}
	return len(targets), nil
}

func (m *Manager) targets() (map[string]Target, error) {
	items, err := m.cfg.Attachments.List()
	if err != nil {
		return nil, err
	}
	targets := make(map[string]Target, len(items))
	for _, item := range items {
		target := AttachmentTarget(m.cfg.Key, item)
		targets[target.Key] = target
	}
	return targets, nil
}

// start runs the target's session; m.mu is held.
func (m *Manager) start(parent context.Context, target Target) {
	ctx, cancel := context.WithCancel(parent)
	s := &session{target: target, identity: identity(target), cancel: cancel, done: make(chan struct{})}
	m.running[target.Key] = s
	m.wg.Add(1)
	go func() {
		defer m.wg.Done()
		defer close(s.done)
		defer cancel()
		m.serve(ctx, s)
	}()
}

// serve runs one session until it is stopped or refused.
func (m *Manager) serve(ctx context.Context, s *session) {
	target := s.target
	log := m.logger.With("instance", target.InstanceURL, "session", target.Key)
	taskRunner := runner.New(runner.Config{
		DownloadDir:   filepath.Join(m.cfg.DownloadDir, target.Key),
		Scope:         target.Key,
		PartSizeBytes: m.cfg.PartSizeBytes,
		Logger:        log,
		Stream:        m.cfg.Stream,
	}, m.cfg.Engine, m.cfg.Uploader)
	defer taskRunner.Wait()

	clientCfg := wsclient.Config{
		SessionURL:   target.SessionURL,
		Authorize:    target.Authorize,
		AgentVersion: m.cfg.AgentVersion,
		PingInterval: m.cfg.PingInterval,
		Logger:       log,
	}
	if m.cfg.Client != nil {
		m.cfg.Client(&clientCfg)
	}
	client, err := wsclient.New(clientCfg, taskRunner)
	if err != nil {
		log.Error("failed to initialize wsclient", "error", err)
		return
	}
	taskRunner.SetSender(client)
	log.Info("connecting", "sessionUrl", target.SessionURL, "source", target.Source)

	err = client.Run(ctx)
	if ctx.Err() != nil {
		return
	}
	if errors.Is(err, wsclient.ErrSessionRefused) {
		m.refuse(s, wsclient.RefusedStatus(err), log)
		return
	}
	log.Error("session stopped", "error", err)
}

// refuse drops an attachment whose session the instance refused (ADR 0007).
func (m *Manager) refuse(s *session, status int, log *slog.Logger) {
	// Marked first, so a reconcile that read attachments.json before the drop
	// does not start it again.
	m.markRefused(s)
	attachment := s.target.Attachment
	log.Error("the instance refused this node; dropping the attachment", "downloaderId", attachment.DownloaderID, "status", status)
	if err := m.cfg.Attachments.Drop(attachment); err != nil {
		log.Error("failed to drop the attachment", "error", err)
		return
	}
	if m.cfg.OnRevoked != nil {
		m.cfg.OnRevoked(attachment, status)
	}
}

func (m *Manager) markRefused(s *session) {
	m.mu.Lock()
	m.refused[s.target.Key] = s.identity
	m.mu.Unlock()
}

// AttachmentTarget is the session of a saved attachment, authorized by a
// fresh DPoP proof from the node key on every connect.
func AttachmentTarget(key *node.Key, attachment node.Attachment) Target {
	return Target{
		Key:         AttachmentKey(attachment.InstanceURL, attachment.DownloaderID),
		SessionURL:  attachment.SessionURL,
		InstanceURL: attachment.InstanceURL,
		Source:      attachment.Source,
		Attachment:  attachment,
		Authorize: func(context.Context) (http.Header, error) {
			proof, err := key.Proof(http.MethodGet, attachment.SessionURL, time.Now())
			if err != nil {
				return nil, err
			}
			header := http.Header{}
			header.Set("DPoP", proof)
			return header, nil
		},
	}
}

// AttachmentKey names an attachment's session and working directory, e.g.
// `airkino.example-8787_<downloaderId>`.
func AttachmentKey(instanceURL, downloaderID string) string {
	return safeName(instanceKey(instanceURL)) + "_" + safeName(downloaderID)
}

func identity(target Target) string {
	return target.SessionURL + "\n" + target.Attachment.DownloaderID
}

// instanceKey is an instance URL without its scheme or trailing slash.
func instanceKey(instanceURL string) string {
	u := strings.ToLower(strings.TrimSpace(instanceURL))
	if _, rest, ok := strings.Cut(u, "://"); ok {
		u = rest
	}
	return strings.TrimRight(u, "/")
}

func safeName(s string) string {
	var b strings.Builder
	for _, r := range s {
		switch {
		case r >= 'a' && r <= 'z', r >= 'A' && r <= 'Z', r >= '0' && r <= '9', r == '-', r == '.':
			b.WriteRune(r)
		default:
			b.WriteByte('-')
		}
	}
	name := strings.TrimLeft(b.String(), ".")
	if name == "" {
		return "-"
	}
	return name
}
