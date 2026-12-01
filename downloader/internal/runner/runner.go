package runner

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"sync"

	"github.com/bonaysoft/airkino/downloader/internal/engine"
	"github.com/bonaysoft/airkino/downloader/internal/organizer"
	"github.com/bonaysoft/airkino/downloader/internal/protocol"
	"github.com/bonaysoft/airkino/downloader/internal/uploader"
)

// Sender sends protocol messages back to DownloaderHub.
type Sender interface {
	SendJSON(ctx context.Context, msg any) error
}

// DownloadEngine abstracts the aria2c engine for testing.
type DownloadEngine interface {
	Download(ctx context.Context, req engine.DownloadRequest, cb engine.Callbacks) (*engine.DownloadResult, error)
}

// DirectUploader abstracts the multipart HTTP uploader for testing.
type DirectUploader interface {
	Upload(ctx context.Context, req uploader.UploadRequest) (*uploader.UploadResult, error)
}

// Config configures the task runner.
type Config struct {
	UpstreamURL   string
	DownloadDir   string
	PartSizeBytes int64
	Logger        *slog.Logger
}

type activeTask struct {
	cancel   context.CancelFunc
	canceled bool
	aborted  bool
	reason   string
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
	defer func() {
		_ = os.RemoveAll(taskDir)
	}()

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
			r.emit(ctx, protocol.TaskMetadata{
				Type:       protocol.TypeTaskMetadata,
				DownloadID: assign.DownloadID,
				InfoHash:   meta.InfoHash,
				TotalBytes: meta.TotalBytes,
				Name:       meta.Name,
			})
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
	if len(organized) == 0 {
		r.handleTaskError(assign.DownloadID, state, errors.New("no media files remained after junk filtering"))
		return
	}

	uploadBaseURL, err := protocol.ResolveUploadBaseURL(assign, r.cfg.UpstreamURL)
	if err != nil {
		r.handleTaskError(assign.DownloadID, state, err)
		return
	}

	// Upload primary media file(s) in order; subtitles follow.
	// Note: Airkino marks the download completed when PUT .../completion succeeds on the primary media upload.
	primary := organized[0]
	r.logger.Info("uploading organized media",
		"downloadId", assign.DownloadID,
		"relativePath", primary.RelativePath,
		"sizeBytes", primary.SizeBytes,
	)

	upRes, err := r.uploader.Upload(ctx, uploader.UploadRequest{
		UploadBaseURL: uploadBaseURL,
		UploadToken:   assign.UploadToken,
		FilePath:      primary.SourcePath,
		FileName:      primary.FileName,
		ContentType:   primary.ContentType,
		PartSizeBytes: r.cfg.PartSizeBytes,
		OnProgress: func(uploadedBytes, totalBytes, uploadBps int64) {
			r.emit(ctx, protocol.TaskProgress{
				Type:                 protocol.TypeTaskProgress,
				DownloadID:           assign.DownloadID,
				Stage:                protocol.StageUploading,
				DownloadedBytes:      dlResult.TotalBytes,
				StorageUploadedBytes: uploadedBytes,
				TotalBytes:           totalBytes,
				StorageUploadBps:     uploadBps,
			})
		},
	})
	if err != nil {
		r.handleTaskError(assign.DownloadID, state, fmt.Errorf("upload: %w", err))
		return
	}

	r.logger.Info("task completed",
		"downloadId", assign.DownloadID,
		"uploadId", upRes.UploadID,
		"objectKey", upRes.ObjectKey,
		"instantUpload", upRes.Skipped,
	)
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
