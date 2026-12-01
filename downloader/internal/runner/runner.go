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
	"github.com/bonaysoft/airkino/downloader/internal/organizer"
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
	Prepare(ctx context.Context, req uploader.UploadRequest) (*uploader.PreparedUpload, error)
	Transfer(ctx context.Context, req uploader.UploadRequest, prepared *uploader.PreparedUpload) (*uploader.UploadResult, error)
}

// Config configures the task runner.
type Config struct {
	UpstreamURL   string
	DownloadDir   string
	PartSizeBytes int64
	Logger        *slog.Logger
	// Stream is the BitTorrent engine's streaming side; nil streams nothing.
	Stream StreamEngine
	// HTTPClient uploads stream pieces; nil uses a client with a timeout.
	HTTPClient *http.Client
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
	wg     sync.WaitGroup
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
	uploadBaseURL, err := protocol.ResolveUploadBaseURL(assign, r.cfg.UpstreamURL)
	if err != nil {
		r.logger.Warn("cannot stream the task", "downloadId", assign.DownloadID, "error", err)
		return
	}
	log := r.logger.With("downloadId", assign.DownloadID, "stream", true)
	s := newStreamer(assign.DownloadID, r.cfg.Stream, pieceUploader(r.cfg.HTTPClient, uploadBaseURL, assign.UploadToken), log)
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

func (r *Runner) cancelTask(downloadID string, abort bool, reason string) {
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
}

func (r *Runner) execute(ctx context.Context, assign protocol.TaskAssign, state *activeTask) {
	taskDir := filepath.Join(r.cfg.DownloadDir, assign.DownloadID)
	archived := false
	defer func() {
		r.engine.Release(assign.Resource.SourceType, assign.DownloadID, taskDir, archived)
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
		DownloadID: assign.DownloadID,
		SourceType: assign.Resource.SourceType,
		URI:        assign.Resource.URI,
		Dir:        taskDir,
	}, engine.Callbacks{
		OnMetadata: func(meta engine.Metadata) {
			files := make([]protocol.TorrentFile, 0, len(meta.Files))
			for _, f := range meta.Files {
				files = append(files, protocol.TorrentFile{Index: f.Index, Path: f.Path, Offset: f.Offset, Length: f.Length})
			}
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

	organized := organizer.Organize(dlResult.Files, assign.EffectiveMediaMeta(), assign.Resource.TargetFolder)

	uploadBaseURL, err := protocol.ResolveUploadBaseURL(assign, r.cfg.UpstreamURL)
	if err != nil {
		r.handleTaskError(assign.DownloadID, state, err)
		return
	}

	media := make([]organizer.OrganizedFile, 0, len(organized))
	for _, f := range organized {
		if !f.IsSubtitle {
			media = append(media, f)
		}
	}
	if len(media) == 0 {
		r.handleTaskError(assign.DownloadID, state, errors.New("no media files remained after junk filtering"))
		return
	}
	if err := r.archive(ctx, assign, uploadBaseURL, dlResult.TotalBytes, media); err != nil {
		r.handleTaskError(assign.DownloadID, state, fmt.Errorf("upload: %w", err))
		return
	}
	archived = true
	r.logger.Info("task completed", "downloadId", assign.DownloadID, "files", len(media))
}

// archive uploads every media file of the download. All upload sessions are
// opened before any completes: Airkino completes the download once as many
// uploads as the download has files are complete.
func (r *Runner) archive(ctx context.Context, assign protocol.TaskAssign, uploadBaseURL string, downloadedBytes int64, media []organizer.OrganizedFile) error {
	reqs := make([]uploader.UploadRequest, len(media))
	prepared := make([]*uploader.PreparedUpload, len(media))
	var totalBytes int64
	for i, f := range media {
		totalBytes += f.SizeBytes
		reqs[i] = uploader.UploadRequest{
			UploadBaseURL: uploadBaseURL,
			UploadToken:   assign.UploadToken,
			FilePath:      f.SourcePath,
			FileName:      f.FileName,
			ContentType:   f.ContentType,
			PartSizeBytes: r.cfg.PartSizeBytes,
			FileIdx:       f.FileIndex,
			FileCount:     len(media),
		}
		p, err := r.uploader.Prepare(ctx, reqs[i])
		if err != nil {
			return fmt.Errorf("%s: %w", f.RelativePath, err)
		}
		prepared[i] = p
	}

	var doneBytes int64
	for i, f := range media {
		r.logger.Info("uploading organized media",
			"downloadId", assign.DownloadID,
			"relativePath", f.RelativePath,
			"sizeBytes", f.SizeBytes,
			"fileIdx", fileIdxAttr(f.FileIndex),
		)
		base := doneBytes
		reqs[i].OnProgress = func(uploadedBytes, _, uploadBps int64) {
			r.emit(ctx, protocol.TaskProgress{
				Type:                 protocol.TypeTaskProgress,
				DownloadID:           assign.DownloadID,
				Stage:                protocol.StageUploading,
				DownloadedBytes:      downloadedBytes,
				StorageUploadedBytes: base + uploadedBytes,
				TotalBytes:           totalBytes,
				StorageUploadBps:     uploadBps,
			})
		}
		res, err := r.uploader.Transfer(ctx, reqs[i], prepared[i])
		if err != nil {
			return fmt.Errorf("%s: %w", f.RelativePath, err)
		}
		doneBytes += f.SizeBytes
		r.logger.Info("archived media file",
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
	r.mu.Unlock()
	if sender == nil {
		return
	}
	if err := sender.SendJSON(ctx, msg); err != nil {
		r.logger.Warn("failed to send hub event", "error", err)
	}
}

// fileIdxAttr logs a file index, or "none" for a file not from a torrent.
func fileIdxAttr(index *int) any {
	if index == nil {
		return "none"
	}
	return *index
}
