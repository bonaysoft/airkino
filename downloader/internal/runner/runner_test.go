package runner

import (
	"context"
	"os"
	"path/filepath"
	"sync"
	"testing"

	"github.com/bonaysoft/airkino/downloader/internal/engine"
	"github.com/bonaysoft/airkino/downloader/internal/protocol"
	"github.com/bonaysoft/airkino/downloader/internal/uploader"
)

type recordingSender struct {
	mu   sync.Mutex
	msgs []any
}

func (s *recordingSender) SendJSON(_ context.Context, msg any) error {
	s.mu.Lock()
	s.msgs = append(s.msgs, msg)
	s.mu.Unlock()
	return nil
}

type release struct {
	sourceType string
	downloadID string
	archived   bool
}

type fakeEngine struct {
	fn       func(ctx context.Context, req engine.DownloadRequest, cb engine.Callbacks) (*engine.DownloadResult, error)
	mu       *sync.Mutex
	releases *[]release
}

func newFakeEngine(fn func(ctx context.Context, req engine.DownloadRequest, cb engine.Callbacks) (*engine.DownloadResult, error)) fakeEngine {
	return fakeEngine{fn: fn, mu: &sync.Mutex{}, releases: &[]release{}}
}

func (f fakeEngine) Release(sourceType, downloadID, dir string, archived bool) {
	f.mu.Lock()
	*f.releases = append(*f.releases, release{sourceType: sourceType, downloadID: downloadID, archived: archived})
	f.mu.Unlock()
	_ = os.RemoveAll(dir)
}

func (f fakeEngine) released() map[string]release {
	f.mu.Lock()
	defer f.mu.Unlock()
	out := map[string]release{}
	for _, r := range *f.releases {
		out[r.downloadID] = r
	}
	return out
}

func (f fakeEngine) Download(ctx context.Context, req engine.DownloadRequest, cb engine.Callbacks) (*engine.DownloadResult, error) {
	return f.fn(ctx, req, cb)
}

type fakeUploader struct {
	mu       sync.Mutex
	prepared int
	reqs     []uploader.UploadRequest
	res      *uploader.UploadResult
	err      error
}

func (f *fakeUploader) Prepare(context.Context, uploader.UploadRequest) (*uploader.PreparedUpload, error) {
	f.mu.Lock()
	f.prepared++
	f.mu.Unlock()
	return &uploader.PreparedUpload{}, nil
}

func (f *fakeUploader) Transfer(_ context.Context, req uploader.UploadRequest, _ *uploader.PreparedUpload) (*uploader.UploadResult, error) {
	f.mu.Lock()
	f.reqs = append(f.reqs, req)
	f.mu.Unlock()
	if req.OnProgress != nil {
		req.OnProgress(100, 100, 50)
	}
	return f.res, f.err
}

func TestRunnerFullTaskFlowDownloadOrganizeUploadAndCleanup(t *testing.T) {
	baseDir := t.TempDir()
	sender := &recordingSender{}
	up := &fakeUploader{
		res: &uploader.UploadResult{
			UploadID:   "up-1",
			ObjectKey:  "movies/Fight Club (1999).mkv",
			ResultETag: `"etag-final"`,
			TotalBytes: 100,
		},
	}

	eng := newFakeEngine(
		func(_ context.Context, req engine.DownloadRequest, cb engine.Callbacks) (*engine.DownloadResult, error) {
			if err := os.MkdirAll(req.Dir, 0o755); err != nil {
				return nil, err
			}
			moviePath := filepath.Join(req.Dir, "Fight.Club.1999.1080p.mkv")
			junkPath := filepath.Join(req.Dir, "README.txt")
			_ = os.WriteFile(moviePath, []byte("movie"), 0o644)
			_ = os.WriteFile(junkPath, []byte("junk"), 0o644)

			cb.OnMetadata(engine.Metadata{InfoHash: "abc123", TotalBytes: 100, Name: "Fight.Club.1999"})
			cb.OnProgress(engine.Progress{DownloadedBytes: 100, TotalBytes: 100, DownloadBps: 500})
			return &engine.DownloadResult{
				InfoHash:   "abc123",
				TotalBytes: 100,
				Files: []engine.DownloadedFile{
					{Path: junkPath, SizeBytes: 4},
					{Path: moviePath, SizeBytes: 100},
				},
			}, nil
		},
	)

	r := New(Config{
		UpstreamURL: "wss://airkino.test/api/downloaders/dl-1/session",
		DownloadDir: baseDir,
	}, eng, up)
	r.SetSender(sender)

	r.OnTaskAssign(context.Background(), protocol.TaskAssign{
		Type:          protocol.TypeTaskAssign,
		DownloadID:    "task-1",
		StorageID:     "st-1",
		UploadToken:   "airkino_upl_abc",
		UploadBaseURL: "https://airkino.test/api/downloads/task-1/uploads",
		Resource: protocol.TaskResource{
			SourceType: protocol.SourceTypeMagnet,
			URI:        "magnet:?xt=urn:btih:abc123",
		},
		MediaMeta: &protocol.MediaMeta{
			Type:  "movie",
			Title: "Fight Club",
			Year:  1999,
		},
	})
	r.Wait()

	if len(up.reqs) != 1 {
		t.Fatalf("expected 1 upload request, got %d", len(up.reqs))
	}
	if up.reqs[0].FileName != "Fight Club (1999).mkv" {
		t.Fatalf("expected organized fileName %q, got %q", "Fight Club (1999).mkv", up.reqs[0].FileName)
	}
	if _, err := os.Stat(filepath.Join(baseDir, "task-1")); !os.IsNotExist(err) {
		t.Fatalf("expected task temp dir to be cleaned up, stat err = %v", err)
	}
	if got := eng.released()["task-1"]; got != (release{sourceType: protocol.SourceTypeMagnet, downloadID: "task-1", archived: true}) {
		t.Fatalf("expected the archived task to be released as archived, got %+v", got)
	}

	var sawMetadata, sawDownloadProgress, sawUploadProgress bool
	for _, m := range sender.msgs {
		switch v := m.(type) {
		case protocol.TaskMetadata:
			if v.InfoHash == "abc123" && v.TotalBytes == 100 {
				sawMetadata = true
			}
		case protocol.TaskProgress:
			if v.Stage == protocol.StageDownloading {
				sawDownloadProgress = true
			}
			if v.Stage == protocol.StageUploading {
				sawUploadProgress = true
			}
		}
	}
	if !sawMetadata || !sawDownloadProgress || !sawUploadProgress {
		t.Fatalf("missing expected hub messages: metadata=%v dlProgress=%v upProgress=%v",
			sawMetadata, sawDownloadProgress, sawUploadProgress)
	}
}

func TestRunnerHandlesCancelAndAbort(t *testing.T) {
	baseDir := t.TempDir()
	sender := &recordingSender{}
	started := make(chan struct{}, 2)

	eng := newFakeEngine(
		func(ctx context.Context, _ engine.DownloadRequest, _ engine.Callbacks) (*engine.DownloadResult, error) {
			started <- struct{}{}
			<-ctx.Done()
			return nil, ctx.Err()
		},
	)

	r := New(Config{
		UpstreamURL: "wss://airkino.test/api/downloaders/dl-1/session",
		DownloadDir: baseDir,
	}, eng, &fakeUploader{})
	r.SetSender(sender)

	r.OnTaskAssign(context.Background(), protocol.TaskAssign{
		DownloadID: "task-cancel",
		Resource:   protocol.TaskResource{SourceType: protocol.SourceTypeHTTP, URI: "https://example.com/a.mkv"},
	})
	<-started
	r.OnTaskCancel(context.Background(), protocol.TaskControl{
		Type:       protocol.TypeTaskCancel,
		DownloadID: "task-cancel",
		Reason:     "user canceled",
	})

	r.OnTaskAssign(context.Background(), protocol.TaskAssign{
		DownloadID: "task-abort",
		Resource:   protocol.TaskResource{SourceType: protocol.SourceTypeHTTP, URI: "https://example.com/b.mkv"},
	})
	<-started
	r.OnTaskAbort(context.Background(), protocol.TaskControl{
		Type:       protocol.TypeTaskAbort,
		DownloadID: "task-abort",
		Reason:     "policy abort",
	})
	r.Wait()

	var sawCancel, sawAbort bool
	for _, m := range sender.msgs {
		if ctrl, ok := m.(protocol.TaskControl); ok {
			if ctrl.Type == protocol.TypeTaskCancel && ctrl.DownloadID == "task-cancel" {
				sawCancel = true
			}
			if ctrl.Type == protocol.TypeTaskAbort && ctrl.DownloadID == "task-abort" {
				sawAbort = true
			}
		}
	}
	if !sawCancel || !sawAbort {
		t.Fatalf("expected both cancel and abort acknowledgments, got msgs=%+v", sender.msgs)
	}
	released := eng.released()
	for _, id := range []string{"task-cancel", "task-abort"} {
		if got, ok := released[id]; !ok || got.archived {
			t.Fatalf("expected %s to be released unarchived, got %+v (released=%v)", id, got, ok)
		}
	}
}
