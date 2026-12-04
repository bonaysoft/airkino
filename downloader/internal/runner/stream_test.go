package runner

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/bonaysoft/airkino/downloader/internal/engine"
	"github.com/bonaysoft/airkino/downloader/internal/protocol"
)

const fakePieceLength = 4

// fakeStreamEngine is a torrent of 10 pieces of one file whose pieces
// complete when the test says.
type fakeStreamEngine struct {
	mu       sync.Mutex
	complete map[int]bool
	wants    []streamWant
	notify   chan int
}

func newFakeStreamEngine(complete ...int) *fakeStreamEngine {
	f := &fakeStreamEngine{complete: map[int]bool{}, notify: make(chan int, 16)}
	for _, p := range complete {
		f.complete[p] = true
	}
	return f
}

func (f *fakeStreamEngine) PrioritizeRange(_ string, fileIndex int, offset, length int64) (engine.PieceSpan, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.wants = append(f.wants, streamWant{fileIdx: fileIndex, offset: offset, length: length})
	return engine.PieceSpan{Begin: int(offset / fakePieceLength), End: min(10, int((offset+length+fakePieceLength-1)/fakePieceLength))}, nil
}

func (f *fakeStreamEngine) SubscribePieces(string) (<-chan int, func(), error) {
	return f.notify, func() {}, nil
}

func (f *fakeStreamEngine) PieceComplete(_ string, piece int) (bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.complete[piece], nil
}

func (f *fakeStreamEngine) ReadPiece(_ string, piece int) ([]byte, error) {
	return []byte(fmt.Sprintf("p%03d", piece)), nil
}

func (f *fakeStreamEngine) finish(piece int) {
	f.mu.Lock()
	f.complete[piece] = true
	f.mu.Unlock()
	f.notify <- piece
}

func (f *fakeStreamEngine) wanted() []streamWant {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]streamWant(nil), f.wants...)
}

// pieceServer is Airkino's stream-piece endpoint.
type pieceServer struct {
	*httptest.Server
	mu     sync.Mutex
	pieces []string
	auth   []string
	status int
}

func newPieceServer(t *testing.T) *pieceServer {
	s := &pieceServer{status: http.StatusNoContent}
	s.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		s.mu.Lock()
		defer s.mu.Unlock()
		if r.Method != http.MethodPut || r.ContentLength != int64(len(body)) {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		s.pieces = append(s.pieces, fmt.Sprintf("%s=%s", r.URL.Path, body))
		s.auth = append(s.auth, r.Header.Get("Authorization"))
		w.WriteHeader(s.status)
	}))
	t.Cleanup(s.Close)
	return s
}

func (s *pieceServer) received() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]string(nil), s.pieces...)
}

func discardLogger() *slog.Logger { return slog.New(slog.NewTextHandler(io.Discard, nil)) }

func waitUntil(t *testing.T, what string, ok func() bool) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for !ok() {
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for %s", what)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

// streamingRunner runs one torrent task whose download blocks until release
// is closed, reporting a piece layout first.
func streamingRunner(t *testing.T, stream StreamEngine, server *pieceServer, beforeMetadata func()) (*Runner, chan struct{}) {
	t.Helper()
	release := make(chan struct{})
	eng := newFakeEngine(func(ctx context.Context, _ engine.DownloadRequest, cb engine.Callbacks) (*engine.DownloadResult, error) {
		if beforeMetadata != nil {
			beforeMetadata()
		}
		cb.OnMetadata(engine.Metadata{
			InfoHash: "abc", TotalBytes: 40, Name: "Film", PieceLength: fakePieceLength, PieceCount: 10,
			Files: []engine.TorrentFile{{Index: 0, Path: "Film/film.mp4", Offset: 0, Length: 40}},
		})
		select {
		case <-release:
		case <-ctx.Done():
		}
		return nil, ctx.Err()
	})
	r := New(Config{DownloadDir: t.TempDir(), Stream: stream}, eng, &fakeUploader{})
	r.SetSender(&recordingSender{})
	t.Cleanup(func() {
		r.OnTaskCancel(context.Background(), protocol.TaskControl{DownloadID: "task-1"})
		r.Wait()
	})
	return r, release
}

func assign(server *pieceServer, stream *protocol.TaskStream) protocol.TaskAssign {
	return protocol.TaskAssign{
		Type:          protocol.TypeTaskAssign,
		DownloadID:    "task-1",
		UploadToken:   "upload-token",
		UploadBaseURL: server.URL + "/api/downloads/task-1/uploads",
		Resource:      protocol.TaskResource{SourceType: protocol.SourceTypeMagnet, URI: "magnet:?xt=urn:btih:abc"},
		Stream:        stream,
	}
}

func TestRunnerStreamsTheWantedPiecesAsTheyComplete(t *testing.T) {
	server := newPieceServer(t)
	stream := newFakeStreamEngine(0, 1, 3)
	r, _ := streamingRunner(t, stream, server, nil)

	// A task started to be streamed fetches its file's beginning first.
	r.OnTaskAssign(context.Background(), assign(server, &protocol.TaskStream{FileIdx: 0}))
	waitUntil(t, "the first wanted pieces", func() bool { return len(server.received()) == 2 })
	if got := stream.wanted()[0]; got != (streamWant{fileIdx: 0, offset: 0, length: defaultStreamReadahead}) {
		t.Fatalf("first want = %+v", got)
	}
	// Piece 3 waits for piece 2, which the player reads before it.
	want := []string{"/api/downloads/task-1/stream-pieces/0=p000", "/api/downloads/task-1/stream-pieces/1=p001"}
	if got := server.received(); fmt.Sprint(got) != fmt.Sprint(want) {
		t.Fatalf("uploaded %v, want %v", got, want)
	}
	server.mu.Lock()
	auth := server.auth[0]
	server.mu.Unlock()
	if auth != "Bearer upload-token" {
		t.Fatalf("authorization = %q", auth)
	}

	// A piece that completes later goes up once, followed by the pieces after
	// it; a piece already up is not sent again.
	stream.finish(2)
	waitUntil(t, "pieces 2 and 3", func() bool { return len(server.received()) == 4 })
	if got := server.received()[2:]; fmt.Sprint(got) != fmt.Sprint([]string{"/api/downloads/task-1/stream-pieces/2=p002", "/api/downloads/task-1/stream-pieces/3=p003"}) {
		t.Fatalf("after piece 2 completed uploaded %v", got)
	}

	// A seek moves the wanted span; only its pieces are uploaded.
	r.OnStreamWant(context.Background(), protocol.StreamWant{DownloadID: "task-1", FileIdx: 0, Offset: 32, Length: 8})
	stream.finish(5)
	stream.finish(8)
	stream.finish(9)
	waitUntil(t, "pieces 8 and 9", func() bool { return len(server.received()) == 6 })
	if got := server.received()[4:]; fmt.Sprint(got) != fmt.Sprint([]string{"/api/downloads/task-1/stream-pieces/8=p008", "/api/downloads/task-1/stream-pieces/9=p009"}) {
		t.Fatalf("after the seek uploaded %v", got)
	}
	if got := stream.wanted()[1]; got != (streamWant{fileIdx: 0, offset: 32, length: 8}) {
		t.Fatalf("seek want = %+v", got)
	}
}

func TestRunnerKeepsAWantThatArrivesBeforeTheMetadata(t *testing.T) {
	server := newPieceServer(t)
	stream := newFakeStreamEngine(6)
	var r *Runner
	r, _ = streamingRunner(t, stream, server, func() {
		r.OnStreamWant(context.Background(), protocol.StreamWant{DownloadID: "task-1", FileIdx: 0, Offset: 24, Length: 8})
	})
	r.OnTaskAssign(context.Background(), assign(server, nil))
	waitUntil(t, "piece 6", func() bool { return len(server.received()) == 1 })
	if got := stream.wanted(); len(got) != 1 || got[0].offset != 24 {
		t.Fatalf("wants = %+v", got)
	}
}

func TestStreamerStopsWhenAirkinoTakesNoMorePieces(t *testing.T) {
	server := newPieceServer(t)
	server.status = http.StatusConflict
	stream := newFakeStreamEngine(0)
	s := newStreamer("task-1", stream, pieceUploader(server.Client(), server.URL+"/api/downloads/task-1/uploads", "upload-token"), discardLogger())
	done := make(chan struct{})
	go func() {
		s.run(context.Background())
		close(done)
	}()
	if err := s.want(streamWant{fileIdx: 0}); err != nil {
		t.Fatal(err)
	}
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("the streamer went on after Airkino refused a piece")
	}
	if got := server.received(); len(got) != 1 {
		t.Fatalf("uploads = %v", got)
	}
}

func TestStreamPieceURL(t *testing.T) {
	got, err := protocol.StreamPieceURL("https://airkino.test/api/downloads/d-1/uploads/", 7)
	if err != nil || got != "https://airkino.test/api/downloads/d-1/stream-pieces/7" {
		t.Fatalf("got %q, %v", got, err)
	}
	if _, err := protocol.StreamPieceURL("https://airkino.test/api/elsewhere", 0); err == nil {
		t.Fatal("an upload base URL without /uploads was accepted")
	}
}

// gatedPut holds each piece it is handed until the test lets it go, as an
// upload over a slow link would.
type gatedPut struct {
	started chan int
	release chan struct{}
}

func newGatedPut() *gatedPut {
	return &gatedPut{started: make(chan int, 16), release: make(chan struct{})}
}

func (g *gatedPut) put(ctx context.Context, piece int, _ []byte) error {
	g.started <- piece
	select {
	case <-g.release:
	case <-ctx.Done():
		return ctx.Err()
	}
	return nil
}

func (g *gatedPut) next(t *testing.T) int {
	t.Helper()
	select {
	case piece := <-g.started:
		return piece
	case <-time.After(5 * time.Second):
		t.Fatal("no piece went up")
		return -1
	}
}

func runStreamer(t *testing.T, s *streamer) {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		s.run(ctx)
		close(done)
	}()
	t.Cleanup(func() {
		cancel()
		<-done
	})
}

func TestStreamerUploadsThePieceThePlayerWaitsForFirst(t *testing.T) {
	// [spec: downloads/stream-seek-first] The player waits at piece 0 while
	// pieces after it already completed: none of them takes the uplink before
	// piece 0, which goes up first once it completes.
	stream := newFakeStreamEngine(1, 2, 3, 4, 5)
	var uploaded []int
	put := func(_ context.Context, piece int, _ []byte) error {
		uploaded = append(uploaded, piece)
		return nil
	}
	s := newStreamer("task-1", stream, put, discardLogger())
	if err := s.want(streamWant{fileIdx: 0, offset: 0, length: 40}); err != nil {
		t.Fatal(err)
	}
	if err := s.uploadWanted(context.Background()); err != nil {
		t.Fatal(err)
	}
	if len(uploaded) != 0 {
		t.Fatalf("uploaded %v while the player waits for piece 0", uploaded)
	}
	stream.finish(0)
	if err := s.uploadWanted(context.Background()); err != nil {
		t.Fatal(err)
	}
	if fmt.Sprint(uploaded) != fmt.Sprint([]int{0, 1, 2, 3, 4, 5}) {
		t.Fatalf("uploaded %v, want pieces 0 to 5 in order", uploaded)
	}
}

func TestStreamerTurnsToANewPositionAfterThePieceInFlight(t *testing.T) {
	// [spec: downloads/stream-seek-first] While the pieces after the old
	// position go up, the player seeks: the piece at the new position goes up
	// next, not the rest of the old position's pieces.
	stream := newFakeStreamEngine(0, 1, 2, 3, 8, 9)
	gate := newGatedPut()
	s := newStreamer("task-1", stream, gate.put, discardLogger())
	runStreamer(t, s)
	if err := s.want(streamWant{fileIdx: 0, offset: 0, length: 16}); err != nil {
		t.Fatal(err)
	}
	if got := gate.next(t); got != 0 {
		t.Fatalf("first upload = piece %d, want 0", got)
	}
	if err := s.want(streamWant{fileIdx: 0, offset: 32, length: 8}); err != nil {
		t.Fatal(err)
	}
	gate.release <- struct{}{}
	if got := gate.next(t); got != 8 {
		t.Fatalf("after the seek uploaded piece %d, want 8", got)
	}
	close(gate.release)
	if got := gate.next(t); got != 9 {
		t.Fatalf("then uploaded piece %d, want 9", got)
	}
}
