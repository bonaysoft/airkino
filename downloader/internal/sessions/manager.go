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
	// OnTaskEnd, when set, receives each task's usage once it stopped,
	// paused or ended. The cloud channel reports it as a paused or final
	// usage.report.
	OnTaskEnd func(attachment node.Attachment, end runner.TaskEnd)
	// OnReleased, when set, receives a claimed task of a hosted attachment
	// that will not run. The cloud channel reports it as task.released.
	OnReleased func(attachment node.Attachment, downloadID, reason string)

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
	nudge   chan struct{}
}

type session struct {
	target   Target
	identity string
	runner   *runner.Runner
	cancel   context.CancelFunc
	done     chan struct{}
}

// TaskUsage is the usage of a task that runs now, with its attachment.
type TaskUsage struct {
	Attachment node.Attachment
	runner.TaskUsage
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
		nudge:   make(chan struct{}, 1),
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
		case <-m.nudge:
		}
	}
}

// Nudge has Run read attachments.json now rather than at its next poll.
func (m *Manager) Nudge() {
	select {
	case m.nudge <- struct{}{}:
	default:
	}
}

// Usage returns the counters of every task that runs now.
func (m *Manager) Usage() []TaskUsage {
	m.mu.Lock()
	running := make([]*session, 0, len(m.running))
	for _, s := range m.running {
		running = append(running, s)
	}
	m.mu.Unlock()
	var out []TaskUsage
	for _, s := range running {
		for _, task := range s.runner.Usage() {
			out = append(out, TaskUsage{Attachment: s.target.Attachment, TaskUsage: task})
		}
	}
	return out
}

// ErrUnknownAttachment is a claim for an attachment the node does not run.
var ErrUnknownAttachment = errors.New("no session for this attachment")

// Claim asks the instance of the hosted attachment with this attachment id
// for a task the hosted-download service started. It fails with
// ErrUnknownAttachment, or when the claim cannot reach the instance.
func (m *Manager) Claim(ctx context.Context, attachmentID, downloadID string) error {
	s := m.byAttachmentID(attachmentID)
	if s == nil {
		return ErrUnknownAttachment
	}
	return s.runner.Claim(ctx, downloadID)
}

// Abort stops a task of the attachment with this attachment id and tells its
// instance with task.abort and the reason. It reports whether the task ran.
func (m *Manager) Abort(attachmentID, downloadID, reason string) bool {
	s := m.byAttachmentID(attachmentID)
	if s == nil {
		return false
	}
	return s.runner.Abort(downloadID, reason)
}

// Detach forgets the attachment with this attachment id: its tasks stop
// without a word to the instance, its session closes, and it is removed from
// attachments.json. It reports whether there was such an attachment.
func (m *Manager) Detach(attachmentID string) (bool, error) {
	// The session stays in m.running until the attachment is gone, so a
	// reconcile in between does not start it again.
	s := m.byAttachmentID(attachmentID)
	if s != nil {
		s.runner.Detach()
	}
	found := false
	items, err := m.cfg.Attachments.List()
	if err != nil {
		return false, err
	}
	for _, item := range items {
		if attachmentID != "" && item.AttachmentID == attachmentID && item.Source == node.SourceCloud {
			found = true
			if err := m.cfg.Attachments.Drop(item); err != nil {
				return true, err
			}
		}
	}
	if s != nil {
		s.cancel()
	}
	return found || s != nil, nil
}

func (m *Manager) byAttachmentID(attachmentID string) *session {
	if attachmentID == "" {
		return nil
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, s := range m.running {
		if a := s.target.Attachment; a.Source == node.SourceCloud && a.AttachmentID == attachmentID {
			return s
		}
	}
	return nil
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
	log := m.logger.With("instance", target.InstanceURL, "session", target.Key)
	runnerCfg := runner.Config{
		DownloadDir:   filepath.Join(m.cfg.DownloadDir, target.Key),
		Scope:         target.Key,
		PartSizeBytes: m.cfg.PartSizeBytes,
		Logger:        log,
		Stream:        m.cfg.Stream,
		// A hosted node runs only the tasks the service started (ADR 0014).
		ClaimsOnly: target.Source == node.SourceCloud,
	}
	attachment := target.Attachment
	if m.cfg.OnTaskEnd != nil {
		runnerCfg.OnTaskEnd = func(end runner.TaskEnd) { m.cfg.OnTaskEnd(attachment, end) }
	}
	if m.cfg.OnReleased != nil {
		runnerCfg.OnReleased = func(downloadID, reason string) { m.cfg.OnReleased(attachment, downloadID, reason) }
	}
	s := &session{
		target:   target,
		identity: identity(target),
		runner:   runner.New(runnerCfg, m.cfg.Engine, m.cfg.Uploader),
		cancel:   cancel,
		done:     make(chan struct{}),
	}
	m.running[target.Key] = s
	m.wg.Add(1)
	go func() {
		defer m.wg.Done()
		defer close(s.done)
		defer cancel()
		m.serve(ctx, s, log)
	}()
}

// serve runs one session until it is stopped or refused.
func (m *Manager) serve(ctx context.Context, s *session, log *slog.Logger) {
	target := s.target
	taskRunner := s.runner
	// Paused tasks are kept only while their session runs.
	defer taskRunner.DropPaused()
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
