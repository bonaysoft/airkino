package runner

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/bonaysoft/airkino/downloader/internal/engine"
	"github.com/bonaysoft/airkino/downloader/internal/protocol"
	"github.com/bonaysoft/airkino/downloader/internal/uploader"
)

func (s *recordingSender) sent() []any {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]any(nil), s.msgs...)
}

// waitSent waits for the first message that matches.
func (s *recordingSender) waitSent(t *testing.T, what string, match func(any) bool) any {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		for _, msg := range s.sent() {
			if match(msg) {
				return msg
			}
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for %s; sent %+v", what, s.sent())
	return nil
}

func control(kind, downloadID string) func(any) bool {
	return func(msg any) bool {
		c, ok := msg.(protocol.TaskControl)
		return ok && c.Type == kind && c.DownloadID == downloadID
	}
}

func failed(downloadID string) func(any) bool {
	return func(msg any) bool {
		f, ok := msg.(protocol.TaskFailed)
		return ok && f.DownloadID == downloadID
	}
}

func assignOf(downloadID string) protocol.TaskAssign {
	return protocol.TaskAssign{
		Type:          protocol.TypeTaskAssign,
		DownloadID:    downloadID,
		ManifestURL:   "https://airkino.test/api/downloads/" + downloadID + "/manifest",
		UploadBaseURL: "https://airkino.test/api/downloads/" + downloadID + "/uploads",
		Resource:      protocol.TaskResource{SourceType: protocol.SourceTypeMagnet, URI: "magnet:?xt=urn:btih:abc"},
	}
}

// pausableEngine writes part of a file and waits until it is stopped; a
// download with Resume finishes the file it finds.
type pausableEngine struct {
	fakeEngine
	started chan engine.DownloadRequest
}

func newPausableEngine() *pausableEngine {
	e := &pausableEngine{started: make(chan engine.DownloadRequest, 4)}
	e.fakeEngine = newFakeEngine(func(ctx context.Context, req engine.DownloadRequest, cb engine.Callbacks) (*engine.DownloadResult, error) {
		path := filepath.Join(req.Dir, "movie.mkv")
		e.started <- req
		if !req.Resume {
			if err := os.MkdirAll(req.Dir, 0o755); err != nil {
				return nil, err
			}
			if err := os.WriteFile(path, []byte("first half "), 0o644); err != nil {
				return nil, err
			}
			cb.OnProgress(engine.Progress{DownloadedBytes: 11, TotalBytes: 22})
			<-ctx.Done()
			return nil, ctx.Err()
		}
		kept, err := os.ReadFile(path)
		if err != nil {
			return nil, err
		}
		if err := os.WriteFile(path, append(kept, []byte("second half")...), 0o644); err != nil {
			return nil, err
		}
		cb.OnProgress(engine.Progress{DownloadedBytes: 22, TotalBytes: 22})
		return &engine.DownloadResult{TotalBytes: 22, Files: []engine.DownloadedFile{{Path: path, SizeBytes: 22}}}, nil
	})
	return e
}

type endRecorder struct {
	mu   sync.Mutex
	ends []TaskEnd
}

func (r *endRecorder) add(end TaskEnd) {
	r.mu.Lock()
	r.ends = append(r.ends, end)
	r.mu.Unlock()
}

func (r *endRecorder) all() []TaskEnd {
	r.mu.Lock()
	defer r.mu.Unlock()
	return append([]TaskEnd(nil), r.ends...)
}

func TestRunnerPausesATaskKeepingItsDataAndResumesIt(t *testing.T) {
	baseDir := t.TempDir()
	sender := &recordingSender{}
	eng := newPausableEngine()
	ends := &endRecorder{}
	up := &fakeUploader{res: &uploader.UploadResult{UploadID: "up-1"}}
	r := New(Config{DownloadDir: baseDir, OnTaskEnd: ends.add}, eng, up)
	r.SetSender(sender)
	ctx := context.Background()

	r.OnTaskAssign(ctx, assignOf("task-1"))
	<-eng.started
	r.OnTaskPause(ctx, protocol.TaskControl{Type: protocol.TypeTaskPause, DownloadID: "task-1"})
	sender.waitSent(t, "task.paused", control(protocol.TypeTaskPaused, "task-1"))

	if got := eng.released()["task-1"]; !got.paused {
		t.Fatalf("the paused task was let go as %+v, want paused", got)
	}
	if data, err := os.ReadFile(filepath.Join(baseDir, "task-1", "movie.mkv")); err != nil || string(data) != "first half " {
		t.Fatalf("the paused task's data = %q err=%v, want what it downloaded", data, err)
	}
	if got := ends.all(); len(got) != 1 || !got[0].Paused || got[0].Usage.DownloadedBytes != 11 {
		t.Fatalf("task ends = %+v, want one paused with 11 bytes", got)
	}
	for _, msg := range sender.sent() {
		if _, ok := msg.(protocol.TaskFailed); ok {
			t.Fatalf("a pause sent %+v", msg)
		}
	}

	// A pause of a paused task is confirmed again.
	r.OnTaskPause(ctx, protocol.TaskControl{Type: protocol.TypeTaskPause, DownloadID: "task-1"})
	waitCount(t, sender, control(protocol.TypeTaskPaused, "task-1"), 2)

	// A self-hosted task is resumed directly, from its kept data.
	r.OnTaskResume(ctx, protocol.TaskControl{Type: protocol.TypeTaskResume, DownloadID: "task-1"})
	if req := <-eng.started; !req.Resume || req.Dir != filepath.Join(baseDir, "task-1") {
		t.Fatalf("resumed download = %+v, want Resume in the kept directory", req)
	}
	r.Wait()
	if got := eng.released()["task-1"]; !got.archived {
		t.Fatalf("the resumed task ended as %+v, want archived", got)
	}
	got := ends.all()
	if last := got[len(got)-1]; last.Paused || last.Usage.DownloadedBytes != 22 {
		t.Fatalf("last task end = %+v, want ended with 22 bytes", last)
	}
}

func TestRunnerCancelOfAPausedTaskDeletesItsData(t *testing.T) {
	baseDir := t.TempDir()
	sender := &recordingSender{}
	eng := newPausableEngine()
	ends := &endRecorder{}
	r := New(Config{DownloadDir: baseDir, OnTaskEnd: ends.add}, eng, &fakeUploader{})
	r.SetSender(sender)
	ctx := context.Background()

	r.OnTaskAssign(ctx, assignOf("task-1"))
	<-eng.started
	r.OnTaskPause(ctx, protocol.TaskControl{Type: protocol.TypeTaskPause, DownloadID: "task-1"})
	sender.waitSent(t, "task.paused", control(protocol.TypeTaskPaused, "task-1"))

	if !r.Abort("task-1", "pause_expired") {
		t.Fatal("Abort of a paused task reported no task")
	}
	sender.waitSent(t, "task.abort", control(protocol.TypeTaskAbort, "task-1"))
	if _, err := os.Stat(filepath.Join(baseDir, "task-1")); !os.IsNotExist(err) {
		t.Fatalf("the aborted paused task's data is still there: %v", err)
	}
	if got := ends.all(); len(got) != 2 || got[1].Paused {
		t.Fatalf("task ends = %+v, want a pause then an end", got)
	}
	r.OnTaskResume(ctx, protocol.TaskControl{Type: protocol.TypeTaskResume, DownloadID: "task-1"})
	sender.waitSent(t, "task.failed for a resume of nothing", failed("task-1"))
}

func TestHostedRunnerRunsOnlyTheTasksItClaimed(t *testing.T) {
	sender := &recordingSender{}
	eng := newPausableEngine()
	var mu sync.Mutex
	released := map[string]string{}
	r := New(Config{
		DownloadDir:  t.TempDir(),
		ClaimsOnly:   true,
		ClaimTimeout: 50 * time.Millisecond,
		OnReleased: func(downloadID, reason string) {
			mu.Lock()
			released[downloadID] = reason
			mu.Unlock()
		},
	}, eng, &fakeUploader{res: &uploader.UploadResult{}})
	ctx := context.Background()

	if err := r.Claim(ctx, "task-1"); err == nil {
		t.Fatal("a claim without a session succeeded")
	}
	r.SetSender(sender)

	// An assign or resume nobody claimed is refused and runs nothing.
	r.OnTaskAssign(ctx, assignOf("task-1"))
	r.OnTaskResume(ctx, protocol.TaskControl{Type: protocol.TypeTaskResume, DownloadID: "task-2"})
	for _, id := range []string{"task-1", "task-2"} {
		refusal := sender.waitSent(t, "task.failed "+id, failed(id)).(protocol.TaskFailed)
		if refusal.Reason != protocol.FailedNotClaimed || refusal.Error != protocol.FailedNotClaimed {
			t.Fatalf("refusal = %+v, want not_claimed", refusal)
		}
	}
	select {
	case req := <-eng.started:
		t.Fatalf("an unclaimed task ran: %+v", req)
	default:
	}

	// A claimed task runs once the instance answers.
	if err := r.Claim(ctx, "task-1"); err != nil {
		t.Fatal(err)
	}
	sender.waitSent(t, "task.claim", control(protocol.TypeTaskClaim, "task-1"))
	r.OnTaskAssign(ctx, assignOf("task-1"))
	<-eng.started

	// A refused claim and an unanswered one are released.
	if err := r.Claim(ctx, "task-3"); err != nil {
		t.Fatal(err)
	}
	r.OnTaskRefused(ctx, protocol.TaskControl{Type: protocol.TypeTaskRefused, DownloadID: "task-3", Reason: "rerouted"})
	if err := r.Claim(ctx, "task-4"); err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(5 * time.Second)
	for {
		mu.Lock()
		done := released["task-3"] == protocol.ReleasedRefused && released["task-4"] == protocol.ReleasedClaimTimeout
		mu.Unlock()
		if done {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("released = %v, want task-3 refused and task-4 claim_timeout", released)
		}
		time.Sleep(5 * time.Millisecond)
	}
	// The given-up claim no longer admits an assign.
	r.OnTaskAssign(ctx, assignOf("task-4"))
	sender.waitSent(t, "task.failed task-4", failed("task-4"))

	r.OnTaskCancel(ctx, protocol.TaskControl{Type: protocol.TypeTaskCancel, DownloadID: "task-1"})
	r.Wait()
	mu.Lock()
	defer mu.Unlock()
	if _, ok := released["task-1"]; ok {
		t.Fatal("a claimed task that ran was released")
	}
}

func waitCount(t *testing.T, s *recordingSender, match func(any) bool, n int) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for {
		count := 0
		for _, msg := range s.sent() {
			if match(msg) {
				count++
			}
		}
		if count >= n {
			return
		}
		if time.Now().After(deadline) {
			t.Fatal(errors.New("timed out waiting for a repeated message"))
		}
		time.Sleep(5 * time.Millisecond)
	}
}
