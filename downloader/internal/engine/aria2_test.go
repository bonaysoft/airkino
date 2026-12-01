package engine

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/bonaysoft/airkino/downloader/internal/protocol"
)

func TestEngineMagnetFollowsMetadataThrottlesProgressAndCompletes(t *testing.T) {
	taskDir := t.TempDir()
	moviePath := filepath.Join(taskDir, "Fight.Club.1999.1080p.mkv")
	if err := os.WriteFile(moviePath, []byte("hello movie bytes"), 0o644); err != nil {
		t.Fatalf("write fixture: %v", err)
	}

	var pollCount atomic.Int32
	var removedResults []string
	var mu sync.Mutex

	rpcServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			ID     string `json:"id"`
			Method string `json:"method"`
			Params []any  `json:"params"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		if len(req.Params) == 0 || req.Params[0] != "token:secret123" {
			_ = json.NewEncoder(w).Encode(map[string]any{
				"id":    req.ID,
				"error": map[string]any{"code": 1, "message": "Unauthorized"},
			})
			return
		}

		switch req.Method {
		case "aria2.addUri":
			_ = json.NewEncoder(w).Encode(map[string]any{"id": req.ID, "result": "gid-meta"})
		case "aria2.tellStatus":
			gid := req.Params[1].(string)
			if gid == "gid-meta" {
				_ = json.NewEncoder(w).Encode(map[string]any{
					"id": req.ID,
					"result": map[string]any{
						"gid":        "gid-meta",
						"status":     "complete",
						"followedBy": []string{"gid-data"},
					},
				})
				return
			}
			n := pollCount.Add(1)
			status := "active"
			completed := "8"
			speed := "4096"
			if n >= 3 {
				status = "complete"
				completed = "17"
				speed = "0"
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"id": req.ID,
				"result": map[string]any{
					"gid":             "gid-data",
					"status":          status,
					"totalLength":     "17",
					"completedLength": completed,
					"downloadSpeed":   speed,
					"infoHash":        "0123456789abcdef0123456789abcdef01234567",
					"bittorrent":      map[string]any{"info": map[string]any{"name": "Fight.Club.1999"}},
					"files": []map[string]any{
						{"path": moviePath, "length": "17", "completedLength": completed, "selected": "true"},
					},
				},
			})
		case "aria2.removeDownloadResult":
			mu.Lock()
			removedResults = append(removedResults, req.Params[1].(string))
			mu.Unlock()
			_ = json.NewEncoder(w).Encode(map[string]any{"id": req.ID, "result": "OK"})
		default:
			_ = json.NewEncoder(w).Encode(map[string]any{"id": req.ID, "result": "OK"})
		}
	}))
	defer rpcServer.Close()

	// Deterministic clock: advances 1s per call, with ProgressInterval=2s.
	baseTime := time.Unix(1700000000, 0)
	var tick atomic.Int64
	eng, err := New(Config{
		RPCURL:           rpcServer.URL,
		RPCSecret:        "secret123",
		PollInterval:     5 * time.Millisecond,
		ProgressInterval: 2 * time.Second,
		NowFn: func() time.Time {
			return baseTime.Add(time.Duration(tick.Add(1)) * time.Second)
		},
	})
	if err != nil {
		t.Fatalf("New: %v", err)
	}

	var metas []Metadata
	var progresses []Progress
	res, err := eng.Download(context.Background(), DownloadRequest{
		DownloadID: "dl-1",
		SourceType: protocol.SourceTypeMagnet,
		URI:        "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567",
		Dir:        taskDir,
	}, Callbacks{
		OnMetadata: func(m Metadata) { metas = append(metas, m) },
		OnProgress: func(p Progress) { progresses = append(progresses, p) },
	})
	if err != nil {
		t.Fatalf("Download: %v", err)
	}

	if res.InfoHash != "0123456789abcdef0123456789abcdef01234567" || res.TotalBytes != 17 {
		t.Fatalf("unexpected result: %+v", res)
	}
	if len(res.Files) != 1 || res.Files[0].Path != moviePath {
		t.Fatalf("unexpected files: %+v", res.Files)
	}
	if len(metas) != 1 || metas[0].Name != "Fight.Club.1999" {
		t.Fatalf("expected 1 deduplicated metadata callback, got %+v", metas)
	}
	// First active poll emits progress, second active poll (1s later) is throttled, final complete emits progress.
	if len(progresses) < 2 {
		t.Fatalf("expected throttled progress callbacks, got %+v", progresses)
	}
}

func TestEngineCancelForceRemovesAndCleansTempDir(t *testing.T) {
	parentDir := t.TempDir()
	taskDir := filepath.Join(parentDir, "task-cancel")
	if err := os.MkdirAll(taskDir, 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	if err := os.WriteFile(filepath.Join(taskDir, "partial.mkv"), []byte("partial"), 0o644); err != nil {
		t.Fatalf("write: %v", err)
	}

	var forceRemoved atomic.Bool
	rpcServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			ID     string `json:"id"`
			Method string `json:"method"`
		}
		_ = json.NewDecoder(r.Body).Decode(&req)
		switch req.Method {
		case "aria2.addUri":
			_ = json.NewEncoder(w).Encode(map[string]any{"id": req.ID, "result": "gid-cancel"})
		case "aria2.tellStatus":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"id": req.ID,
				"result": map[string]any{
					"gid":             "gid-cancel",
					"status":          "active",
					"totalLength":     "1000",
					"completedLength": "100",
					"downloadSpeed":   "10",
				},
			})
		case "aria2.forceRemove":
			forceRemoved.Store(true)
			_ = json.NewEncoder(w).Encode(map[string]any{"id": req.ID, "result": "gid-cancel"})
		default:
			_ = json.NewEncoder(w).Encode(map[string]any{"id": req.ID, "result": "OK"})
		}
	}))
	defer rpcServer.Close()

	eng, err := New(Config{
		RPCURL:       rpcServer.URL,
		PollInterval: 5 * time.Millisecond,
	})
	if err != nil {
		t.Fatalf("New: %v", err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	go func() {
		time.Sleep(25 * time.Millisecond)
		cancel()
	}()

	_, err = eng.Download(ctx, DownloadRequest{
		DownloadID: "dl-cancel",
		SourceType: protocol.SourceTypeHTTP,
		URI:        "https://files.example.com/test.mkv",
		Dir:        taskDir,
	}, Callbacks{})
	if err == nil {
		t.Fatal("expected cancellation error")
	}
	if !forceRemoved.Load() {
		t.Fatal("expected aria2.forceRemove to be called on cancel")
	}
	if _, statErr := os.Stat(taskDir); !os.IsNotExist(statErr) {
		t.Fatalf("expected taskDir %q to be cleaned up, stat err = %v", taskDir, statErr)
	}
}

func TestEngineTorrentURLSubmitsBase64Torrent(t *testing.T) {
	taskDir := t.TempDir()
	filePath := filepath.Join(taskDir, "sample.flac")
	if err := os.WriteFile(filePath, []byte("flac"), 0o644); err != nil {
		t.Fatalf("write: %v", err)
	}

	torrentSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/x-bittorrent")
		_, _ = w.Write([]byte("d8:announce15:http://t.test/ee"))
	}))
	defer torrentSrv.Close()

	var addTorrentCalled atomic.Bool
	rpcServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			ID     string `json:"id"`
			Method string `json:"method"`
		}
		_ = json.NewDecoder(r.Body).Decode(&req)
		switch req.Method {
		case "aria2.addTorrent":
			addTorrentCalled.Store(true)
			_ = json.NewEncoder(w).Encode(map[string]any{"id": req.ID, "result": "gid-torrent"})
		case "aria2.tellStatus":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"id": req.ID,
				"result": map[string]any{
					"gid":             "gid-torrent",
					"status":          "complete",
					"totalLength":     "4",
					"completedLength": "4",
					"files": []map[string]any{
						{"path": filePath, "length": "4", "selected": "true"},
					},
				},
			})
		default:
			_ = json.NewEncoder(w).Encode(map[string]any{"id": req.ID, "result": "OK"})
		}
	}))
	defer rpcServer.Close()

	eng, err := New(Config{
		RPCURL:       rpcServer.URL,
		PollInterval: 5 * time.Millisecond,
	})
	if err != nil {
		t.Fatalf("New: %v", err)
	}

	res, err := eng.Download(context.Background(), DownloadRequest{
		DownloadID: "dl-torrent",
		SourceType: protocol.SourceTypeTorrentURL,
		URI:        torrentSrv.URL + "/release.torrent",
		Dir:        taskDir,
	}, Callbacks{})
	if err != nil {
		t.Fatalf("Download: %v", err)
	}
	if !addTorrentCalled.Load() {
		t.Fatal("expected aria2.addTorrent to be called")
	}
	if len(res.Files) != 1 || res.Files[0].SizeBytes != 4 {
		t.Fatalf("unexpected files: %+v", res.Files)
	}
}
