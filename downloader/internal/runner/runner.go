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
	// Pause lets go of the task and keeps its directory.
	Pause(sourceType, downloadID, dir string)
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
	// OnTaskEnd, when set, receives a task's usage once it stopped: paused,
	// with its data kept, or ended, whatever the outcome.
	OnTaskEnd func(end TaskEnd)

	// ClaimsOnly is set for a hosted attachment: the runner takes a
	// task.assign or task.resume only as the answer to a claim of its own
	// (ADR 0014).
	ClaimsOnly bool
	// OnReleased, when set, receives a claimed task that will not run: the
	// instance refused the claim or did not answer it in ClaimTimeout.
	OnReleased func(downloadID, reason string)
	// ClaimTimeout bounds the wait for the answer to a claim.
	ClaimTimeout time.Duration
}

const defaultClaimTimeout = 30 * time.Second

// TaskEnd is how a task stopped.
type TaskEnd struct {
	DownloadID string
	Usage      Usage
	// Paused is set when the task stopped for a task.pause and its data is
	// kept; otherwise the task ended.
	Paused bool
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

// meterFrom continues the counters of a paused task.
func meterFrom(u Usage) *meter {
	return &meter{downloaded: u.DownloadedBytes, total: u.TotalBytes, storageDone: u.UploadedBytes}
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
	paused   bool
	reason   string
	// stream uploads the pieces players want, once the torrent's metadata
	// arrived; want is the latest position asked for before that.
	stream *streamer
	want   *streamWant
	usage  *meter
}

// pausedTask is a task stopped by task.pause whose data the node keeps.
type pausedTask struct {
	assign protocol.TaskAssign
	usage  Usage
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
	paused map[string]*pausedTask
	// claims holds the claims waiting for the instance's answer, each with
	// the timer that gives it up.
	claims map[string]*time.Timer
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
	if cfg.ClaimTimeout <= 0 {
		cfg.ClaimTimeout = defaultClaimTimeout
	}
	return &Runner{
		cfg:      cfg,
		engine:   eng,
		uploader: up,
		logger:   logger,
		active:   make(map[string]*activeTask),
		paused:   make(map[string]*pausedTask),
		claims:   make(map[string]*time.Timer),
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
	if assign.DownloadID == "" || !r.takeClaim(ctx, assign.DownloadID) {
		return
	}
	r.mu.Lock()
	kept := r.paused[assign.DownloadID]
	delete(r.paused, assign.DownloadID)
	r.mu.Unlock()
	usage := Usage{}
	if kept != nil {
		usage = kept.usage
	}
	r.start(ctx, assign, usage, kept != nil)
}

// OnTaskResume continues a paused task from the data the node kept.
func (r *Runner) OnTaskResume(ctx context.Context, msg protocol.TaskControl) {
	if msg.DownloadID == "" || !r.takeClaim(ctx, msg.DownloadID) {
		return
	}
	r.mu.Lock()
	kept := r.paused[msg.DownloadID]
	delete(r.paused, msg.DownloadID)
	_, running := r.active[msg.DownloadID]
	r.mu.Unlock()
	if running {
		return
	}
	if kept == nil {
		r.emit(ctx, protocol.TaskFailed{Type: protocol.TypeTaskFailed, DownloadID: msg.DownloadID, Error: "this node holds no paused task to resume"})
		return
	}
	r.start(ctx, kept.assign, kept.usage, true)
}

// start runs a task, continuing the counters and the data of a paused one
// when resume is set.
func (r *Runner) start(ctx context.Context, assign protocol.TaskAssign, usage Usage, resume bool) {
	r.mu.Lock()
	if _, exists := r.active[assign.DownloadID]; exists {
		r.mu.Unlock()
		r.logger.Info("ignoring duplicate task.assign for active download", "downloadId", assign.DownloadID)
		return
	}
	taskCtx, cancel := context.WithCancel(ctx)
	state := &activeTask{cancel: cancel, usage: meterFrom(usage)}
	r.active[assign.DownloadID] = state
	r.wg.Add(1)
	r.mu.Unlock()

	go func() {
		defer r.wg.Done()
		paused := r.execute(taskCtx, assign, state, resume)
		cancel()
		end := TaskEnd{DownloadID: assign.DownloadID, Usage: state.usage.snapshot(), Paused: paused}
		r.mu.Lock()
		delete(r.active, assign.DownloadID)
		if paused {
			r.paused[assign.DownloadID] = &pausedTask{assign: assign, usage: end.Usage}
		}
		r.mu.Unlock()
		if paused {
			r.logger.Info("task paused", "downloadId", assign.DownloadID)
			r.emit(context.Background(), protocol.TaskControl{Type: protocol.TypeTaskPaused, DownloadID: assign.DownloadID})
		}
		if r.cfg.OnTaskEnd != nil {
			r.cfg.OnTaskEnd(end)
		}
	}()
}

// Claim asks the instance for a task the hosted-download service started. It
// fails when the claim cannot be sent; otherwise the instance answers with
// task.assign, task.resume or task.refused, or OnReleased is told after
// ClaimTimeout.
func (r *Runner) Claim(ctx context.Context, downloadID string) error {
	r.mu.Lock()
	if _, running := r.active[downloadID]; running {
		r.mu.Unlock()
		return nil
	}
	if previous := r.claims[downloadID]; previous != nil {
		previous.Stop()
	}
	r.claims[downloadID] = time.AfterFunc(r.cfg.ClaimTimeout, func() {
		if r.dropClaim(downloadID) {
			r.logger.Warn("the instance did not answer a claim", "downloadId", downloadID)
			r.released(downloadID, protocol.ReleasedClaimTimeout)
		}
	})
	sender := r.sender
	r.mu.Unlock()
	err := errors.New("no session")
	if sender != nil {
		err = sender.SendJSON(ctx, protocol.TaskControl{Type: protocol.TypeTaskClaim, DownloadID: downloadID})
	}
	if err != nil {
		r.dropClaim(downloadID)
		return err
	}
	return nil
}

// OnTaskRefused gives up a claim the instance refused.
func (r *Runner) OnTaskRefused(_ context.Context, msg protocol.TaskControl) {
	if !r.dropClaim(msg.DownloadID) {
		return
	}
	// The cloud drops a task the instance refused only when told "refused";
	// the instance's own reason is for the log.
	r.logger.Info("the instance refused a claim", "downloadId", msg.DownloadID, "reason", msg.Reason)
	r.released(msg.DownloadID, protocol.ReleasedRefused)
}

func (r *Runner) released(downloadID, reason string) {
	if r.cfg.OnReleased != nil {
		r.cfg.OnReleased(downloadID, reason)
	}
}

// dropClaim forgets a waiting claim and reports whether there was one.
func (r *Runner) dropClaim(downloadID string) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	timer := r.claims[downloadID]
	if timer == nil {
		return false
	}
	timer.Stop()
	delete(r.claims, downloadID)
	return true
}

// takeClaim reports whether a task.assign or task.resume may run: always for
// a self-hosted attachment, and for a hosted one only as the answer to a
// claim, which it uses up. An unclaimed one is refused with task.failed.
func (r *Runner) takeClaim(ctx context.Context, downloadID string) bool {
	if !r.cfg.ClaimsOnly || r.dropClaim(downloadID) {
		return true
	}
	r.logger.Warn("refusing a task this node did not claim", "downloadId", downloadID)
	r.emit(ctx, protocol.TaskFailed{
		Type:       protocol.TypeTaskFailed,
		DownloadID: downloadID,
		Error:      protocol.FailedNotClaimed,
		Reason:     protocol.FailedNotClaimed,
	})
	return false
}

// OnTaskPause stops a running task and keeps its data; task.paused follows
// once it stopped. A task paused already is confirmed again.
func (r *Runner) OnTaskPause(ctx context.Context, msg protocol.TaskControl) {
	r.mu.Lock()
	state, running := r.active[msg.DownloadID]
	if running {
		state.paused = true
	}
	_, kept := r.paused[msg.DownloadID]
	r.mu.Unlock()
	switch {
	case running:
		r.logger.Info("pausing task", "downloadId", msg.DownloadID)
		state.cancel()
	case kept:
		r.emit(ctx, protocol.TaskControl{Type: protocol.TypeTaskPaused, DownloadID: msg.DownloadID})
	}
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
	r.DropPaused()
}

// OnStreamWant has the task's streamer fetch and upload the pieces from the
// wanted position on, or keeps the position until the torrent's metadata
// arrives.
func (r *Runner) OnStreamWant(_ context.Context, msg protocol.StreamWant) {
	want := streamWant{readerID: msg.ReaderID, fileIdx: msg.FileIdx, offset: msg.Offset, length: msg.Length}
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
	if r.dropPaused(downloadID, abort, reason) {
		return true
	}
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

// dropPaused ends a paused task: its data is deleted and the hub told as a
// running task's cancel or abort would be. It reports whether it was paused.
func (r *Runner) dropPaused(downloadID string, abort bool, reason string) bool {
	r.mu.Lock()
	kept := r.paused[downloadID]
	delete(r.paused, downloadID)
	r.mu.Unlock()
	if kept == nil {
		return false
	}
	r.logger.Info("ending paused task", "downloadId", downloadID, "abort", abort, "reason", reason)
	r.release(kept.assign, false)
	frame := protocol.TypeTaskCancel
	if abort {
		frame = protocol.TypeTaskAbort
	}
	r.emit(context.Background(), protocol.TaskControl{Type: frame, DownloadID: downloadID, Reason: reason})
	if r.cfg.OnTaskEnd != nil {
		r.cfg.OnTaskEnd(TaskEnd{DownloadID: downloadID, Usage: kept.usage})
	}
	return true
}

// DropPaused deletes the data of every paused task without a word to the
// hub, as the session ends.
func (r *Runner) DropPaused() {
	r.mu.Lock()
	kept := r.paused
	r.paused = make(map[string]*pausedTask)
	r.mu.Unlock()
	for id, task := range kept {
		r.release(task.assign, false)
		if r.cfg.OnTaskEnd != nil {
			r.cfg.OnTaskEnd(TaskEnd{DownloadID: id, Usage: task.usage})
		}
	}
}

func (r *Runner) taskDir(downloadID string) string {
	return filepath.Join(r.cfg.DownloadDir, downloadID)
}

func (r *Runner) release(assign protocol.TaskAssign, archived bool) {
	r.engine.Release(assign.Resource.SourceType, r.engineID(assign.DownloadID), r.taskDir(assign.DownloadID), archived)
}

// engineID is the task's key in the engines shared by every runner.
func (r *Runner) engineID(downloadID string) string {
	if r.cfg.Scope == "" {
		return downloadID
	}
	return r.cfg.Scope + "/" + downloadID
}

// execute runs the task until it ends or is paused, and reports whether it
// was paused with its data kept.
func (r *Runner) execute(ctx context.Context, assign protocol.TaskAssign, state *activeTask, resume bool) (paused bool) {
	taskDir := r.taskDir(assign.DownloadID)
	engineID := r.engineID(assign.DownloadID)
	archived := false
	defer func() {
		if paused {
			r.engine.Pause(assign.Resource.SourceType, engineID, taskDir)
			return
		}
		r.release(assign, archived)
	}()
	// Streaming goes on while the files are archived and stops before the
	// engine lets the torrent go.
	streamCtx, stopStream := context.WithCancel(ctx)
	defer stopStream()

	r.logger.Info("starting task",
		"downloadId", assign.DownloadID,
		"sourceType", assign.Resource.SourceType,
		"resume", resume,
	)

	dlResult, err := r.engine.Download(ctx, engine.DownloadRequest{
		DownloadID: engineID,
		SourceType: assign.Resource.SourceType,
		URI:        assign.Resource.URI,
		Dir:        taskDir,
		Resume:     resume,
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
		return r.handleTaskError(assign.DownloadID, state, fmt.Errorf("download: %w", err))
	}
	state.usage.observeDownload(dlResult.TotalBytes, dlResult.TotalBytes)

	uploadBaseURL, err := protocol.ResolveUploadBaseURL(assign)
	if err != nil {
		return r.handleTaskError(assign.DownloadID, state, err)
	}
	if err := r.archive(ctx, assign, uploadBaseURL, taskDir, dlResult, state.usage); err != nil {
		return r.handleTaskError(assign.DownloadID, state, fmt.Errorf("upload: %w", err))
	}
	archived = true
	r.logger.Info("task completed", "downloadId", assign.DownloadID)
	return false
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

// handleTaskError tells the hub how a task stopped, and reports whether it
// stopped for a pause.
func (r *Runner) handleTaskError(downloadID string, state *activeTask, err error) bool {
	r.mu.Lock()
	canceled := state.canceled
	aborted := state.aborted
	paused := state.paused
	reason := state.reason
	detached := r.detached
	r.mu.Unlock()

	// A pause keeps the data unless the task is ended as well.
	if paused && !aborted && !canceled && !detached {
		return true
	}
	if aborted {
		r.emit(context.Background(), protocol.TaskControl{
			Type:       protocol.TypeTaskAbort,
			DownloadID: downloadID,
			Reason:     reason,
		})
		return false
	}
	if canceled {
		r.emit(context.Background(), protocol.TaskControl{
			Type:       protocol.TypeTaskCancel,
			DownloadID: downloadID,
			Reason:     reason,
		})
		return false
	}
	if errors.Is(err, context.Canceled) {
		return false
	}

	r.logger.Error("task failed", "downloadId", downloadID, "error", err)
	r.emit(context.Background(), protocol.TaskFailed{
		Type:       protocol.TypeTaskFailed,
		DownloadID: downloadID,
		Error:      err.Error(),
	})
	return false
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
