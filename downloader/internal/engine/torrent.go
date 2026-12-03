package engine

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	g "github.com/anacrolix/generics"
	"github.com/anacrolix/torrent"
	"github.com/anacrolix/torrent/metainfo"
	"github.com/anacrolix/torrent/storage"

	"github.com/bonaysoft/airkino/downloader/internal/protocol"
)

// Ported from zpan's streaming engine (cmd/pkg/downloaders/stream).

// TorrentConfig configures the BitTorrent engine.
type TorrentConfig struct {
	// DownloadDir holds the client's own state; each task's files go to the
	// task directory of its request.
	DownloadDir string
	// ListenPort is the peer port; 0 picks a free one.
	ListenPort int
	// Seed is what happens to a torrent after it was archived.
	Seed             SeedPolicy
	HTTPClient       *http.Client
	PollInterval     time.Duration
	ProgressInterval time.Duration
	NowFn            func() time.Time
	Logger           *slog.Logger
	// Configure adjusts the client before it starts; tests use it to stay
	// off the network.
	Configure func(*torrent.ClientConfig)
}

// TorrentEngine downloads magnets and torrent URLs with anacrolix/torrent.
type TorrentEngine struct {
	cfg        TorrentConfig
	log        *slog.Logger
	client     *torrent.Client
	completion storage.PieceCompletion

	mu    sync.Mutex
	tasks map[string]*torrentEntry
	// seeding counts the seeding goroutines, so Close waits for them.
	seeding sync.WaitGroup
	closed  chan struct{}
}

// torrentEntry is one torrent the engine holds for a task.
type torrentEntry struct {
	torrent *torrent.Torrent
	storage storage.ClientImplCloser
	dir     string

	mu          sync.Mutex
	prioritized map[int]bool
}

// NewTorrent starts the BitTorrent client.
func NewTorrent(cfg TorrentConfig) (*TorrentEngine, error) {
	if strings.TrimSpace(cfg.DownloadDir) == "" {
		return nil, errors.New("DownloadDir is required")
	}
	if cfg.PollInterval <= 0 {
		cfg.PollInterval = defaultPollInterval
	}
	if cfg.ProgressInterval <= 0 {
		cfg.ProgressInterval = defaultProgressInterval
	}
	if cfg.HTTPClient == nil {
		cfg.HTTPClient = &http.Client{Timeout: 30 * time.Second}
	}
	if cfg.NowFn == nil {
		cfg.NowFn = time.Now
	}
	logger := cfg.Logger
	if logger == nil {
		logger = slog.Default()
	}
	stateDir := filepath.Join(cfg.DownloadDir, ".torrent")
	if err := os.MkdirAll(stateDir, 0o755); err != nil {
		return nil, fmt.Errorf("create torrent state dir: %w", err)
	}
	// Task directories are removed when a task is let go, so piece completion
	// need not outlive the process.
	completion := storage.NewMapPieceCompletion()
	clientCfg := torrent.NewDefaultClientConfig()
	clientCfg.DataDir = stateDir
	clientCfg.DefaultStorage = storage.NewFileOpts(storage.NewFileClientOpts{
		ClientBaseDir:   stateDir,
		PieceCompletion: sharedCompletion{completion},
	})
	clientCfg.ListenPort = cfg.ListenPort
	clientCfg.Seed = cfg.Seed.Enabled()
	clientCfg.Slogger = logger.With("component", "torrent")
	if cfg.Configure != nil {
		cfg.Configure(clientCfg)
	}
	client, err := torrent.NewClient(clientCfg)
	if err != nil {
		return nil, fmt.Errorf("start torrent client: %w", err)
	}
	return &TorrentEngine{
		cfg:        cfg,
		log:        logger,
		client:     client,
		completion: completion,
		tasks:      map[string]*torrentEntry{},
		closed:     make(chan struct{}),
	}, nil
}

// Download adds the task's torrent, fetches every file and waits until it is
// complete. The torrent stays held until Release.
func (e *TorrentEngine) Download(ctx context.Context, req DownloadRequest, cb Callbacks) (*DownloadResult, error) {
	held, err := e.add(ctx, req)
	if err != nil {
		return nil, err
	}
	t := held.torrent
	progress := &torrentProgress{
		engine:   e,
		cb:       cb,
		throttle: throttle{interval: e.cfg.ProgressInterval, now: e.cfg.NowFn},
	}

	ticker := time.NewTicker(e.cfg.PollInterval)
	defer ticker.Stop()
	for waiting := true; waiting; {
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-t.GotInfo():
			waiting = false
		case <-ticker.C:
			progress.report(t, false)
		}
	}
	if req.Resume {
		// The pieces a paused task kept are hashed again and only the
		// missing or damaged ones are fetched.
		if err := t.VerifyDataContext(ctx); err != nil {
			return nil, fmt.Errorf("verify kept data: %w", err)
		}
	}
	if cb.OnMetadata != nil {
		cb.OnMetadata(torrentMetadata(t))
	}

	t.DownloadAll()
	progress.start(t)
	// Complete turns on once every piece is hashed and marked complete in
	// storage. BytesMissing would not do: it counts bytes written but not
	// yet verified as present.
	complete := t.Complete().On()
	for waiting := true; waiting; {
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-complete:
			waiting = false
		case <-ticker.C:
			progress.report(t, false)
		}
	}
	progress.report(t, true)

	files, err := completedFiles(t, held.dir)
	if err != nil {
		return nil, err
	}
	return &DownloadResult{InfoHash: t.InfoHash().HexString(), TotalBytes: t.Length(), Files: files}, nil
}

// add adds the task's torrent, or returns the one the engine holds already.
func (e *TorrentEngine) add(ctx context.Context, req DownloadRequest) (*torrentEntry, error) {
	if strings.TrimSpace(req.Dir) == "" {
		return nil, errors.New("download Dir is required")
	}
	e.mu.Lock()
	held := e.tasks[req.DownloadID]
	e.mu.Unlock()
	if held != nil {
		return held, nil
	}
	if err := os.MkdirAll(req.Dir, 0o755); err != nil {
		return nil, fmt.Errorf("create task dir: %w", err)
	}
	spec, err := e.spec(ctx, req)
	if err != nil {
		return nil, err
	}
	// The client holds a torrent once. Another task of it, from this or
	// another instance, would download into that task's directory and drop
	// the torrent under it when released.
	if _, held := e.client.Torrent(spec.InfoHash); held {
		return nil, fmt.Errorf("torrent %s is already held by another task on this node", spec.InfoHash.HexString())
	}
	files := storage.NewFileOpts(storage.NewFileClientOpts{
		ClientBaseDir:   req.Dir,
		PieceCompletion: sharedCompletion{e.completion},
		UsePartFiles:    g.Some(false),
	})
	spec.Storage = files
	t, _, err := e.client.AddTorrentSpec(spec)
	if err != nil {
		_ = files.Close()
		return nil, err
	}
	held = &torrentEntry{torrent: t, storage: files, dir: req.Dir, prioritized: map[int]bool{}}
	e.mu.Lock()
	e.tasks[req.DownloadID] = held
	e.mu.Unlock()
	return held, nil
}

// spec is what to add for the task: the magnet link, or the .torrent its URL
// serves (or the magnet link that URL redirects to).
func (e *TorrentEngine) spec(ctx context.Context, req DownloadRequest) (*torrent.TorrentSpec, error) {
	uri := strings.TrimSpace(req.URI)
	if uri == "" {
		return nil, errors.New("download URI is required")
	}
	if isMagnet(uri) {
		return torrent.TorrentSpecFromMagnetUri(uri)
	}
	if req.SourceType != protocol.SourceTypeTorrentURL {
		return nil, fmt.Errorf("%s source is not a magnet link", req.SourceType)
	}
	data, magnet, err := e.fetchTorrentURL(ctx, uri)
	if err != nil {
		return nil, fmt.Errorf("fetch torrent_url: %w", err)
	}
	if magnet != "" {
		return torrent.TorrentSpecFromMagnetUri(magnet)
	}
	mi, err := metainfo.Load(bytes.NewReader(data))
	if err != nil {
		return nil, fmt.Errorf("read torrent: %w", err)
	}
	return torrent.TorrentSpecFromMetaInfoErr(mi)
}

func (e *TorrentEngine) fetchTorrentURL(ctx context.Context, target string) (data []byte, magnet string, err error) {
	client := *e.cfg.HTTPClient
	client.CheckRedirect = func(r *http.Request, via []*http.Request) error {
		if isMagnet(r.URL.String()) {
			return http.ErrUseLastResponse
		}
		if len(via) >= 10 {
			return errors.New("stopped after 10 redirects")
		}
		return nil
	}
	httpReq, err := http.NewRequestWithContext(ctx, http.MethodGet, target, nil)
	if err != nil {
		return nil, "", err
	}
	resp, err := client.Do(httpReq)
	if err != nil {
		return nil, "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 && resp.StatusCode < 400 {
		if loc := resp.Header.Get("Location"); isMagnet(loc) {
			return nil, loc, nil
		}
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, "", fmt.Errorf("torrent URL returned HTTP %d", resp.StatusCode)
	}
	data, err = io.ReadAll(io.LimitReader(resp.Body, maxTorrentFetchBytes+1))
	if err != nil {
		return nil, "", err
	}
	if len(data) > maxTorrentFetchBytes {
		return nil, "", errors.New("torrent file exceeds 16 MiB limit")
	}
	return data, "", nil
}

func isMagnet(uri string) bool {
	return strings.HasPrefix(strings.ToLower(strings.TrimSpace(uri)), "magnet:")
}

func torrentMetadata(t *torrent.Torrent) Metadata {
	files := make([]TorrentFile, 0, len(t.Files()))
	for index, file := range t.Files() {
		files = append(files, TorrentFile{Index: index, Path: file.Path(), Offset: file.Offset(), Length: file.Length()})
	}
	return Metadata{
		InfoHash:    t.InfoHash().HexString(),
		TotalBytes:  t.Length(),
		Name:        t.Name(),
		PieceLength: t.Info().PieceLength,
		PieceCount:  t.NumPieces(),
		Files:       files,
	}
}

// completedFiles lists the torrent's files on disk, padding files left out.
func completedFiles(t *torrent.Torrent, dir string) ([]DownloadedFile, error) {
	var out []DownloadedFile
	for index, file := range t.Files() {
		if strings.Contains(file.FileInfo().Attr, "p") || file.Length() <= 0 {
			continue
		}
		path := filepath.Join(dir, filepath.FromSlash(file.Path()))
		info, err := os.Stat(path)
		if err != nil {
			return nil, fmt.Errorf("completed torrent file: %w", err)
		}
		out = append(out, DownloadedFile{Path: path, SizeBytes: info.Size(), FileIndex: &index})
	}
	return out, nil
}

// Release lets go of the task's torrent. A torrent that was archived seeds
// first when seeding is configured; either way it is then dropped and its
// directory removed.
func (e *TorrentEngine) Release(downloadID, dir string, archived bool) {
	e.mu.Lock()
	held := e.tasks[downloadID]
	if held == nil || !archived || !e.cfg.Seed.Enabled() || e.isClosed() {
		delete(e.tasks, downloadID)
		e.mu.Unlock()
		e.drop(held, dir)
		return
	}
	e.seeding.Add(1)
	e.mu.Unlock()
	go func() {
		defer e.seeding.Done()
		e.seed(downloadID, held)
		e.mu.Lock()
		delete(e.tasks, downloadID)
		e.mu.Unlock()
		e.drop(held, dir)
	}()
}

// Pause drops the task's torrent, so it no longer talks to peers, and keeps
// its directory.
func (e *TorrentEngine) Pause(downloadID, _ string) {
	e.mu.Lock()
	held := e.tasks[downloadID]
	delete(e.tasks, downloadID)
	e.mu.Unlock()
	e.drop(held, "")
}

func (e *TorrentEngine) drop(held *torrentEntry, dir string) {
	if held != nil {
		held.torrent.Drop()
		_ = held.storage.Close()
	}
	if dir != "" {
		_ = os.RemoveAll(dir)
	}
}

// Close stops seeding, drops every torrent with its directory and stops the
// client.
func (e *TorrentEngine) Close() error {
	e.mu.Lock()
	select {
	case <-e.closed:
		e.mu.Unlock()
		return nil
	default:
		close(e.closed)
	}
	e.mu.Unlock()
	e.seeding.Wait()

	e.mu.Lock()
	held := e.tasks
	e.tasks = map[string]*torrentEntry{}
	e.mu.Unlock()
	for _, entry := range held {
		e.drop(entry, entry.dir)
	}
	return errors.Join(e.client.Close()...)
}

func (e *TorrentEngine) isClosed() bool {
	select {
	case <-e.closed:
		return true
	default:
		return false
	}
}

// sharedCompletion is the engine's piece completion as one torrent's storage
// sees it: closing that storage leaves it open for every other torrent.
type sharedCompletion struct{ storage.PieceCompletion }

func (sharedCompletion) Close() error { return nil }

// torrentProgress reports a torrent's progress, throttled, with the download
// rate since the previous report.
type torrentProgress struct {
	engine   *TorrentEngine
	cb       Callbacks
	throttle throttle
	// total is the torrent's length, known once its info arrived.
	total       int64
	lastAt      time.Time
	lastBytes   int64
	hasBaseline bool
}

// start begins measuring the rate. It is called once the info arrived, the
// earliest Length may be read: anacrolix publishes the info before it caches
// the length.
func (p *torrentProgress) start(t *torrent.Torrent) {
	p.total = t.Length()
	p.lastAt, p.lastBytes, p.hasBaseline = p.engine.cfg.NowFn(), t.BytesCompleted(), true
}

func (p *torrentProgress) report(t *torrent.Torrent, final bool) {
	if p.cb.OnProgress == nil || (!p.throttle.due() && !final) {
		return
	}
	completed := t.BytesCompleted()
	out := Progress{DownloadedBytes: completed, TotalBytes: p.total}
	if final {
		out.DownloadedBytes = max(completed, p.total)
	} else if p.hasBaseline {
		now := p.engine.cfg.NowFn()
		if elapsed := now.Sub(p.lastAt).Seconds(); elapsed > 0 {
			out.DownloadBps = int64(float64(max(0, completed-p.lastBytes)) / elapsed)
		}
		p.lastAt, p.lastBytes = now, completed
	}
	p.cb.OnProgress(out)
}
