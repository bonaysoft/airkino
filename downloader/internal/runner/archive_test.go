package runner

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/anacrolix/torrent"
	"github.com/anacrolix/torrent/bencode"
	"github.com/anacrolix/torrent/metainfo"

	"github.com/bonaysoft/airkino/downloader/internal/engine"
	"github.com/bonaysoft/airkino/downloader/internal/protocol"
	"github.com/bonaysoft/airkino/downloader/internal/uploader"
)

const archivePartSize = 64 << 10

var testModTime = time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)

// archivedUpload is one upload session the fake upload API received.
type archivedUpload struct {
	request   protocol.CreateUploadRequest
	parts     map[int][]byte
	completed bool
}

func (u *archivedUpload) bytes() []byte {
	numbers := make([]int, 0, len(u.parts))
	for n := range u.parts {
		numbers = append(numbers, n)
	}
	sort.Ints(numbers)
	var out []byte
	for _, n := range numbers {
		out = append(out, u.parts[n]...)
	}
	return out
}

// uploadAPI is Airkino's upload session API for one download, assembling the
// parts it receives per session.
type uploadAPI struct {
	mu      sync.Mutex
	uploads []*archivedUpload
	// openAtFirstCompletion is how many sessions were still open when the
	// first one completed.
	openAtFirstCompletion int
}

func (a *uploadAPI) handle(base string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		a.mu.Lock()
		defer a.mu.Unlock()
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/api/downloads/dl/uploads":
			if r.Header.Get("Authorization") != "Bearer tok" {
				w.WriteHeader(http.StatusUnauthorized)
				return
			}
			up := &archivedUpload{parts: map[int][]byte{}}
			_ = json.NewDecoder(r.Body).Decode(&up.request)
			a.uploads = append(a.uploads, up)
			id := len(a.uploads)
			count := int((up.request.TotalBytes + archivePartSize - 1) / archivePartSize)
			grants := make([]protocol.UploadPartGrant, 0, count)
			for n := 1; n <= count; n++ {
				grants = append(grants, protocol.UploadPartGrant{PartNumber: n, URL: fmt.Sprintf("%s/s3/%d/%d", base, id, n), Method: http.MethodPut})
			}
			w.WriteHeader(http.StatusCreated)
			_ = json.NewEncoder(w).Encode(protocol.UploadSession{
				ID: strconv.Itoa(id), DownloadID: "dl", ObjectKey: up.request.FileName, FileName: up.request.FileName,
				TotalBytes: up.request.TotalBytes, PartSizeBytes: archivePartSize, PartCount: count, Status: protocol.UploadStatusOpen, Parts: grants,
			})
		case r.Method == http.MethodPut && strings.HasPrefix(r.URL.Path, "/s3/"):
			var id, n int
			_, _ = fmt.Sscanf(r.URL.Path, "/s3/%d/%d", &id, &n)
			body, _ := io.ReadAll(r.Body)
			a.uploads[id-1].parts[n] = body
			w.Header().Set("ETag", fmt.Sprintf(`"etag-%d-%d"`, id, n))
		case r.Method == http.MethodPut && strings.HasPrefix(r.URL.Path, "/api/downloads/dl/uploads/") && strings.HasSuffix(r.URL.Path, "/completion"):
			id, _ := strconv.Atoi(strings.TrimSuffix(strings.TrimPrefix(r.URL.Path, "/api/downloads/dl/uploads/"), "/completion"))
			if a.completedCount() == 0 {
				a.openAtFirstCompletion = len(a.uploads) - 1
			}
			a.uploads[id-1].completed = true
			w.WriteHeader(http.StatusCreated)
			_ = json.NewEncoder(w).Encode(protocol.UploadSession{ID: strconv.Itoa(id), Status: protocol.UploadStatusCompleted, ResultETag: `"done"`})
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}
}

func (a *uploadAPI) completedCount() int {
	n := 0
	for _, up := range a.uploads {
		if up.completed {
			n++
		}
	}
	return n
}

func newArchiveRunner(t *testing.T, router *engine.Router) (*Runner, *recordingSender, string) {
	t.Helper()
	baseDir := t.TempDir()
	sender := &recordingSender{}
	r := New(Config{UpstreamURL: "ws://airkino.test/api/downloaders/dl-1/session", DownloadDir: baseDir, PartSizeBytes: archivePartSize},
		router, uploader.New(uploader.Config{Concurrency: 2, PartSizeBytes: archivePartSize}))
	r.SetSender(sender)
	return r, sender, baseDir
}

func assertNoFailure(t *testing.T, sender *recordingSender) {
	t.Helper()
	for _, m := range sender.msgs {
		if failed, ok := m.(protocol.TaskFailed); ok {
			t.Fatalf("task failed: %s", failed.Error)
		}
	}
}

// lastUploadProgress is the last uploading-stage progress the runner sent.
func lastUploadProgress(sender *recordingSender) protocol.TaskProgress {
	var last protocol.TaskProgress
	for _, m := range sender.msgs {
		if p, ok := m.(protocol.TaskProgress); ok && p.Stage == protocol.StageUploading {
			last = p
		}
	}
	return last
}

// TestRunnerArchivesHTTPDirectLink runs an http task through the real HTTP
// engine, organizer and multipart uploader.
func TestRunnerArchivesHTTPDirectLink(t *testing.T) {
	payload := bytes.Repeat([]byte("sintel open movie "), 20_000) // 360000 bytes -> 6 parts
	api := &uploadAPI{}
	mux := http.NewServeMux()
	srv := httptest.NewServer(mux)
	defer srv.Close()
	mux.HandleFunc("/media/Sintel.2010.1080p.mkv", func(w http.ResponseWriter, r *http.Request) {
		http.ServeContent(w, r, "", testModTime, bytes.NewReader(payload))
	})
	mux.HandleFunc("/", api.handle(srv.URL))

	r, sender, baseDir := newArchiveRunner(t, &engine.Router{HTTP: engine.NewHTTP(engine.HTTPConfig{})})
	r.OnTaskAssign(context.Background(), protocol.TaskAssign{
		Type:          protocol.TypeTaskAssign,
		DownloadID:    "dl",
		UploadToken:   "tok",
		UploadBaseURL: srv.URL + "/api/downloads/dl/uploads",
		Resource:      protocol.TaskResource{SourceType: protocol.SourceTypeHTTP, URI: srv.URL + "/media/Sintel.2010.1080p.mkv"},
		MediaMeta:     &protocol.MediaMeta{Type: "movie", Title: "Sintel", Year: 2010},
	})
	r.Wait()

	assertNoFailure(t, sender)
	if len(api.uploads) != 1 {
		t.Fatalf("uploads = %d", len(api.uploads))
	}
	up := api.uploads[0]
	if up.request.FileName != "Sintel (2010).mkv" || up.request.FileIdx != nil || up.request.FileCount != 1 || !up.completed || !bytes.Equal(up.bytes(), payload) {
		t.Fatalf("archived upload = %+v (completed=%v, %d bytes)", up.request, up.completed, len(up.bytes()))
	}
	if last := lastUploadProgress(sender); last.StorageUploadedBytes != int64(len(payload)) || last.TotalBytes != int64(len(payload)) {
		t.Fatalf("final upload progress = %+v", last)
	}
	if _, err := os.Stat(filepath.Join(baseDir, "dl")); !os.IsNotExist(err) {
		t.Fatalf("task dir left behind: %v", err)
	}
}

// TestRunnerArchivesEveryEpisodeOfASeasonPack downloads a two-episode season
// pack through the real BitTorrent engine (from a BEP 19 web seed) and checks
// that both episodes are archived, each with its file index in the torrent.
func TestRunnerArchivesEveryEpisodeOfASeasonPack(t *testing.T) {
	seedDir := t.TempDir()
	root := filepath.Join(seedDir, "Show.S01.1080p")
	episodes := map[string][]byte{
		"Show.S01E01.1080p.mkv": bytes.Repeat([]byte("episode one "), 15_000),
		"Show.S01E02.1080p.mkv": bytes.Repeat([]byte("episode two "), 12_000),
		"Show.S01E01.nfo":       []byte("junk"),
	}
	if err := os.MkdirAll(root, 0o755); err != nil {
		t.Fatal(err)
	}
	for name, data := range episodes {
		if err := os.WriteFile(filepath.Join(root, name), data, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	info := metainfo.Info{PieceLength: 16 << 10}
	if err := info.BuildFromFilePath(root); err != nil {
		t.Fatal(err)
	}
	wantIdx := map[string]int{}
	for i, f := range info.Files {
		wantIdx[f.Path[len(f.Path)-1]] = i
	}
	infoBytes, err := bencode.Marshal(info)
	if err != nil {
		t.Fatal(err)
	}

	api := &uploadAPI{}
	mux := http.NewServeMux()
	srv := httptest.NewServer(mux)
	defer srv.Close()
	mi := metainfo.MetaInfo{InfoBytes: infoBytes, UrlList: []string{srv.URL + "/seed/"}}
	var torrentFile bytes.Buffer
	if err := mi.Write(&torrentFile); err != nil {
		t.Fatal(err)
	}
	mux.Handle("/seed/", http.StripPrefix("/seed/", http.FileServer(http.Dir(seedDir))))
	mux.HandleFunc("/pack.torrent", func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write(torrentFile.Bytes()) })
	mux.HandleFunc("/", api.handle(srv.URL))

	torrentEngine, err := engine.NewTorrent(engine.TorrentConfig{
		DownloadDir:  t.TempDir(),
		PollInterval: 20 * time.Millisecond,
		Configure: func(cfg *torrent.ClientConfig) {
			cfg.NoDHT, cfg.DisableTrackers, cfg.DisablePEX, cfg.DisableIPv6 = true, true, true, true
			cfg.ListenHost = func(string) string { return "127.0.0.1" }
			cfg.ListenPort = 0
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	defer torrentEngine.Close()

	r, sender, baseDir := newArchiveRunner(t, &engine.Router{Torrent: torrentEngine})
	r.OnTaskAssign(context.Background(), protocol.TaskAssign{
		Type:          protocol.TypeTaskAssign,
		DownloadID:    "dl",
		UploadToken:   "tok",
		UploadBaseURL: srv.URL + "/api/downloads/dl/uploads",
		Resource:      protocol.TaskResource{SourceType: protocol.SourceTypeTorrentURL, URI: srv.URL + "/pack.torrent"},
		MediaMeta:     &protocol.MediaMeta{Type: "tv", Title: "Show", Year: 2020, Season: 1},
	})
	r.Wait()

	assertNoFailure(t, sender)
	if len(api.uploads) != 2 {
		t.Fatalf("expected both episodes archived, got %d uploads", len(api.uploads))
	}
	if api.openAtFirstCompletion != 1 {
		t.Fatalf("every session must be open before the first completes; %d were open", api.openAtFirstCompletion)
	}
	var total int64
	for i, ep := range []string{"Show.S01E01.1080p.mkv", "Show.S01E02.1080p.mkv"} {
		up := api.uploads[i]
		wantName := fmt.Sprintf("Show (2020) - S01E%02d.mkv", i+1)
		if up.request.FileName != wantName || up.request.FileIdx == nil || *up.request.FileIdx != wantIdx[ep] || up.request.FileCount != 2 {
			t.Fatalf("upload %d = %+v (fileIdx want %d)", i, up.request, wantIdx[ep])
		}
		if !up.completed || !bytes.Equal(up.bytes(), episodes[ep]) {
			t.Fatalf("%s was not archived intact (completed=%v)", ep, up.completed)
		}
		total += int64(len(episodes[ep]))
	}
	if last := lastUploadProgress(sender); last.StorageUploadedBytes != total || last.TotalBytes != total {
		t.Fatalf("final upload progress = %+v, want %d of %d", last, total, total)
	}
	if _, err := os.Stat(filepath.Join(baseDir, "dl")); !os.IsNotExist(err) {
		t.Fatalf("task dir left behind: %v", err)
	}
}
