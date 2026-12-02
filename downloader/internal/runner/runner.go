package runner

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"path/filepath"
	"sync"
	"time"

	"github.com/bonaysoft/airkino/downloader/internal/engine"
	"github.com/bonaysoft/airkino/downloader/internal/protocol"
	"github.com/bonaysoft/airkino/downloader/internal/uploader"
)

// Sender sends protocol messages back to DownloaderHub.
type Sender interface {
	SendJSON(ctx context.Context, msg any) error
}

// DownloadEngine abstracts the download engines for testing.
type DownloadEngine interface {
	Download(ctx context.Context, req engine.DownloadRequest, cb engine.Callbacks) (*engine.DownloadResult, error)
	// Release lets go of the task and removes its directory; an archived
	// torrent may seed first.
	Release(sourceType, downloadID, dir string, archived bool)
}

// DirectUploader abstracts the multipart HTTP uploader for testing.
type DirectUploader interface {
	SubmitManifest(ctx context.Context, manifestURL, token string, files []protocol.ManifestFile) ([]protocol.ManifestEntry, error)
	Transfer(ctx context.Context, req uploader.UploadRequest, session *protocol.UploadSession) (*uploader.UploadResult, error)
}

// Config configures the task runner.
type Config struct {
	// DownloadDir holds a working directory per task. A node serving several
	// instances gives each runner its own.
	DownloadDir string
	// Scope names the instance this runner serves within the shared engines,
	// so two instances' tasks never share an engine entry even when their
	// download ids collide. Empty uses the download id as is.
	Scope         string
	PartSizeBytes int64
	Logger        *slog.Logger
	// Stream is the BitTorrent engine's streaming side; nil streams nothing.
	Stream StreamEngine
	// HTTPClient uploads stream pieces; nil uses a client with a timeout.
	HTTPClient *http.Client
	// OnTaskEnd, when set, receives a task's final usage once it stopped,
	// whatever the outcome.
	OnTaskEnd func(downloadID string, usage Usage)
}

// Usage is a task's cumulative byte counters, as the hosted-download service
// meters them (ADR 0008, Contract 3): DownloadedBytes came from the swarm or
// the HTTP source, UploadedBytes went to storage and to the stream buffer.
type Usage struct {
	DownloadedBytes int64
	UploadedBytes   int64
	// TotalBytes is the task's size, or 0 while it is not known.
	TotalBytes int64
}

// TaskUsage is the usage of one running task.
type TaskUsage struct {
	DownloadID string
	Usage      Usage
}

// meter counts a task's bytes. Every counter only grows.
type meter struct {
	mu          sync.Mutex
	downloaded  int64
	total       int64
	storageDone int64
	storageFile int64
	stream      int64
}

func (m *meter) observeDownload(downloaded, total int64) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.downloaded = max(m.downloaded, downloaded)
	if total > 0 {
		m.total = total
	}
}

// observeStorageFile records how much of the current file went to storage.
func (m *meter) observeStorageFile(uploaded int64) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.storageFile = max(m.storageFile, uploaded)
}

// finishStorageFile counts the current file as sent: sent is its size, or 0
// for an instant upload, which sends nothing.
func (m *meter) finishStorageFile(sent int64) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.storageDone += max(sent, m.storageFile)
	m.storageFile = 0
}

func (m *meter) addStream(n int64) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.stream += n
}

func (m *meter) snapshot() Usage {
	m.mu.Lock()
	defer m.mu.Unlock()
	return Usage{
		DownloadedBytes: m.downloaded,
		UploadedBytes:   m.storageDone + m.storageFile + m.stream,
		TotalBytes:      m.total,
	}
}

type activeTask struct {
	cancel   context.CancelFunc
	canceled bool
	aborted  bool
	reason   string
	// stream uploads the pieces players want, once the torrent's metadata
	// arrived; want is the latest position asked for before that.
	stream *streamer
	want   *streamWant
	usage  meter
}

// Runner implements wsclient.Handler and orchestrates download -> organize -> direct upload.
type Runner struct {
	cfg      Config
	engine   DownloadEngine
	uploader DirectUploader
	sender   Sender
	logger   *slog.Logger

	mu     sync.Mutex
	active map[string]*activeTask
	// detached drops every message to the hub: the node forgot the
	// attachment without telling its instance.
	detached bool
	wg       sync.WaitGroup
}

// New creates a Runner. Call SetSender once the wsclient is constructed.
func New(cfg Config, eng DownloadEngine, up DirectUploader) *Runner {
	logger := cfg.Logger
	if logger == nil {
		logger = slog.Default()
	}
	if cfg.HTTPClient == nil {
		cfg.HTTPClient = &http.Client{Timeout: 2 * time.Minute}
	}
	return &Runner{
		cfg:      cfg,
		engine:   eng,
		uploader: up,
		logger:   logger,
		active:   make(map[string]*activeTask),
	}
}

// SetSender binds the outbound WebSocket sender.
func (r *Runner) SetSender(sender Sender) {
	r.mu.Lock()
	r.sender = sender
	r.mu.Unlock()
}

// Wait blocks until all in-flight task goroutines exit.
func (r *Runner) Wait() {
	r.wg.Wait()
}

// OnWelcome logs the hub handshake.
func (r *Runner) OnWelcome(_ context.Context, msg protocol.HubWelcome) {
	r.logger.Info("session active", "downloaderId", msg.DownloaderID)
}

// OnTaskAssign starts a background goroutine to download, organize, and upload a task.
func (r *Runner) OnTaskAssign(ctx context.Context, assign protocol.TaskAssign) {
	if assign.DownloadID == "" {
		return
	}

	r.mu.Lock()
	if _, exists := r.active[assign.DownloadID]; exists {
		r.mu.Unlock()
		r.logger.Info("ignoring duplicate task.assign for active download", "downloadId", assign.DownloadID)
		return
	}
	taskCtx, cancel := context.WithCancel(ctx)
	state := &activeTask{cancel: cancel}
	r.active[assign.DownloadID] = state
	r.wg.Add(1)
	r.mu.Unlock()

	go func() {
		defer r.wg.Done()
		defer func() {
			cancel()
			r.mu.Lock()
			delete(r.active, assign.DownloadID)
			r.mu.Unlock()
			if r.cfg.OnTaskEnd != nil {
				r.cfg.OnTaskEnd(assign.DownloadID, state.usage.snapshot())
			}
		}()
		r.execute(taskCtx, assign, state)
	}()
}

// OnTaskCancel cancels an active download and triggers cleanup.
func (r *Runner) OnTaskCancel(_ context.Context, ctrl protocol.TaskControl) {
	r.cancelTask(ctrl.DownloadID, false, ctrl.Reason)
}

// OnTaskAbort aborts an active download and triggers cleanup.
func (r *Runner) OnTaskAbort(_ context.Context, ctrl protocol.TaskControl) {
	r.cancelTask(ctrl.DownloadID, true, ctrl.Reason)
}

// Usage returns the counters of the tasks that run now.
func (r *Runner) Usage() []TaskUsage {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := make([]TaskUsage, 0, len(r.active))
	for id, state := range r.active {
		out = append(out, TaskUsage{DownloadID: id, Usage: state.usage.snapshot()})
	}
	return out
}

// Abort stops a running task as a task.abort from the hub would, and tells
// the hub so with the reason. It reports whether the task was running.
func (r *Runner) Abort(downloadID, reason string) bool {
	return r.cancelTask(downloadID, true, reason)
}

// Detach stops every task without telling the hub anything more.
func (r *Runner) Detach() {
	r.mu.Lock()
	r.detached = true
	cancels := make([]context.CancelFunc, 0, len(r.active))
	for _, state := range r.active {
		cancels = append(cancels, state.cancel)
	}
	r.mu.Unlock()
	for _, cancel := range cancels {
		cancel()
	}
}

// OnStreamWant has the task's streamer fetch and upload the pieces from the
// wanted position on, or keeps the position until the torrent's metadata
// arrives.
func (r *Runner) OnStreamWant(_ context.Context, msg protocol.StreamWant) {
	want := streamWant{fileIdx: msg.FileIdx, offset: msg.Offset, length: msg.Length}
	r.mu.Lock()
	state, ok := r.active[msg.DownloadID]
	var s *streamer
	if ok {
		s = state.stream
		if s == nil {
			state.want = &want
		}
	}
	r.mu.Unlock()
	if s == nil {
		return
	}
	if err := s.want(want); err != nil {
		r.logger.Warn("cannot stream the wanted range", "downloadId", msg.DownloadID, "error", err)
	}
}

// startStream starts uploading the wanted pieces of the task's torrent once
// its metadata arrived.
func (r *Runner) startStream(ctx context.Context, assign protocol.TaskAssign, state *activeTask) {
	if r.cfg.Stream == nil {
		return
	}
	uploadBaseURL, err := protocol.ResolveUploadBaseURL(assign)
	if err != nil {
		r.logger.Warn("cannot stream the task", "downloadId", assign.DownloadID, "error", err)
		return
	}
	log := r.logger.With("downloadId", assign.DownloadID, "stream", true)
	put := pieceUploader(r.cfg.HTTPClient, uploadBaseURL, assign.UploadToken)
	metered := func(ctx context.Context, piece int, data []byte) error {
		if err := put(ctx, piece, data); err != nil {
			return err
		}
		state.usage.addStream(int64(len(data)))
		return nil
	}
	s := newStreamer(r.engineID(assign.DownloadID), r.cfg.Stream, metered, log)
	r.mu.Lock()
	state.stream = s
	want := state.want
	state.want = nil
	r.mu.Unlock()
	if want == nil && assign.Stream != nil {
		want = &streamWant{fileIdx: assign.Stream.FileIdx}
	}
	go s.run(ctx)
	if want != nil {
		if err := s.want(*want); err != nil {
			log.Warn("cannot stream the wanted range", "error", err)
		}
	}
}

func (r *Runner) cancelTask(downloadID string, abort bool, reason string) bool {
	r.mu.Lock()
	state, ok := r.active[downloadID]
	if ok {
		if abort {
			state.aborted = true
		} else {
			state.canceled = true
		}
		state.reason = reason
	}
	r.mu.Unlock()

	if ok {
		r.logger.Info("stopping task", "downloadId", downloadID, "abort", abort, "reason", reason)
		state.cancel()
	}
	return ok
}

// engineID is the task's key in the engines shared by every runner.
func (r *Runner) engineID(downloadID string) string {
	if r.cfg.Scope == "" {
		return downloadID
	}
	return r.cfg.Scope + "/" + downloadID
}

func (r *Runner) execute(ctx context.Context, assign protocol.TaskAssign, state *activeTask) {
	taskDir := filepath.Join(r.cfg.DownloadDir, assign.DownloadID)
	engineID := r.engineID(assign.DownloadID)
	archived := false
	defer func() {
		r.engine.Release(assign.Resource.SourceType, engineID, taskDir, archived)
	}()
	// Streaming goes on while the files are archived and stops before the
	// engine lets the torrent go.
	streamCtx, stopStream := context.WithCancel(ctx)
	defer stopStream()

	r.logger.Info("starting task",
		"downloadId", assign.DownloadID,
		"sourceType", assign.Resource.SourceType,
	)

	dlResult, err := r.engine.Download(ctx, engine.DownloadRequest{
		DownloadID: engineID,
		SourceType: assign.Resource.SourceType,
		URI:        assign.Resource.URI,
		Dir:        taskDir,
	}, engine.Callbacks{
		OnMetadata: func(meta engine.Metadata) {
			files := make([]protocol.TorrentFile, 0, len(meta.Files))
			for _, f := range meta.Files {
				files = append(files, protocol.TorrentFile{Index: f.Index, Path: f.Path, Offset: f.Offset, Length: f.Length})
			}
			state.usage.observeDownload(0, meta.TotalBytes)
			r.emit(ctx, protocol.TaskMetadata{
				Type:        protocol.TypeTaskMetadata,
				DownloadID:  assign.DownloadID,
				InfoHash:    meta.InfoHash,
				TotalBytes:  meta.TotalBytes,
				Name:        meta.Name,
				PieceLength: meta.PieceLength,
				PieceCount:  meta.PieceCount,
				Files:       files,
			})
			if meta.PieceCount > 0 {
				r.startStream(streamCtx, assign, state)
			}
		},
		OnProgress: func(p engine.Progress) {
			state.usage.observeDownload(p.DownloadedBytes, p.TotalBytes)
			r.emit(ctx, protocol.TaskProgress{
				Type:            protocol.TypeTaskProgress,
				DownloadID:      assign.DownloadID,
				Stage:           protocol.StageDownloading,
				DownloadedBytes: p.DownloadedBytes,
				TotalBytes:      p.TotalBytes,
				DownloadBps:     p.DownloadBps,
			})
		},
	})
	if err != nil {
		r.handleTaskError(assign.DownloadID, state, fmt.Errorf("download: %w", err))
		return
	}
	state.usage.observeDownload(dlResult.TotalBytes, dlResult.TotalBytes)

	uploadBaseURL, err := protocol.ResolveUploadBaseURL(assign)
	if err != nil {
		r.handleTaskError(assign.DownloadID, state, err)
		return
	}
	if err := r.archive(ctx, assign, uploadBaseURL, taskDir, dlResult, &state.usage); err != nil {
		r.handleTaskError(assign.DownloadID, state, fmt.Errorf("upload: %w", err))
		return
	}
	archived = true
	r.logger.Info("task completed", "downloadId", assign.DownloadID)
}

// archive reports every downloaded file to Airkino and uploads the ones it
// archives to the sessions it opened for them. Airkino decides which files
// are kept and where they go in the storage.
func (r *Runner) archive(ctx context.Context, assign protocol.TaskAssign, uploadBaseURL, taskDir string, result *engine.DownloadResult, usage *meter) error {
	local := make(map[string]string, len(result.Files))
	files := make([]protocol.ManifestFile, 0, len(result.Files))
	for _, f := range result.Files {
		rel, err := filepath.Rel(taskDir, f.Path)
		if err != nil || !filepath.IsLocal(rel) {
			rel = filepath.Base(f.Path)
		}
		rel = filepath.ToSlash(rel)
		local[rel] = f.Path
		files = append(files, protocol.ManifestFile{Path: rel, SizeBytes: f.SizeBytes, FileIdx: f.FileIndex})
	}
	entries, err := r.uploader.SubmitManifest(ctx, assign.ManifestURL, assign.UploadToken, files)
	if err != nil {
		return err
	}

	var totalBytes, doneBytes int64
	for _, entry := range entries {
		totalBytes += entry.Upload.TotalBytes
	}
	for _, entry := range entries {
		path, ok := local[entry.SourcePath]
		if !ok {
			return fmt.Errorf("airkino archives %q, which the task did not download", entry.SourcePath)
		}
		r.logger.Info("uploading file",
			"downloadId", assign.DownloadID,
			"sourcePath", entry.SourcePath,
			"objectKey", entry.Upload.ObjectKey,
			"sizeBytes", entry.Upload.TotalBytes,
		)
		base := doneBytes
		// An instant upload sends no bytes, so it is not metered.
		instant := entry.Upload.IsInstantUpload()
		res, err := r.uploader.Transfer(ctx, uploader.UploadRequest{
			UploadBaseURL: uploadBaseURL,
			UploadToken:   assign.UploadToken,
			FilePath:      path,
			OnProgress: func(uploadedBytes, _, uploadBps int64) {
				if !instant {
					usage.observeStorageFile(uploadedBytes)
				}
				r.emit(ctx, protocol.TaskProgress{
					Type:                 protocol.TypeTaskProgress,
					DownloadID:           assign.DownloadID,
					Stage:                protocol.StageUploading,
					DownloadedBytes:      result.TotalBytes,
					StorageUploadedBytes: base + uploadedBytes,
					TotalBytes:           totalBytes,
					StorageUploadBps:     uploadBps,
				})
			},
		}, &entry.Upload)
		if err != nil {
			return fmt.Errorf("%s: %w", entry.SourcePath, err)
		}
		doneBytes += entry.Upload.TotalBytes
		if instant {
			usage.finishStorageFile(0)
		} else {
			usage.finishStorageFile(entry.Upload.TotalBytes)
		}
		r.logger.Info("archived file",
			"downloadId", assign.DownloadID,
			"uploadId", res.UploadID,
			"objectKey", res.ObjectKey,
			"instantUpload", res.Skipped,
		)
	}
	return nil
}

func (r *Runner) handleTaskError(downloadID string, state *activeTask, err error) {
	r.mu.Lock()
	canceled := state.canceled
	aborted := state.aborted
	reason := state.reason
	r.mu.Unlock()

	if aborted {
		r.emit(context.Background(), protocol.TaskControl{
			Type:       protocol.TypeTaskAbort,
			DownloadID: downloadID,
			Reason:     reason,
		})
		return
	}
	if canceled {
		r.emit(context.Background(), protocol.TaskControl{
			Type:       protocol.TypeTaskCancel,
			DownloadID: downloadID,
			Reason:     reason,
		})
		return
	}
	if errors.Is(err, context.Canceled) {
		return
	}

	r.logger.Error("task failed", "downloadId", downloadID, "error", err)
	r.emit(context.Background(), protocol.TaskFailed{
		Type:       protocol.TypeTaskFailed,
		DownloadID: downloadID,
		Error:      err.Error(),
	})
}

func (r *Runner) emit(ctx context.Context, msg any) {
	r.mu.Lock()
	sender := r.sender
	detached := r.detached
	r.mu.Unlock()
	if sender == nil || detached {
		return
	}
	if err := sender.SendJSON(ctx, msg); err != nil {
		r.logger.Warn("failed to send hub event", "error", err)
	}
}
