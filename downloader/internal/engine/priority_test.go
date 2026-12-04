package engine

import (
	"context"
	"fmt"
	"path/filepath"
	"testing"
	"time"

	"github.com/anacrolix/torrent"
)

func TestPieceSpanMapsFileBytesToPieces(t *testing.T) {
	cases := []struct {
		name                string
		fileOffset, fileLen int64
		offset, length      int64
		want                PieceSpan
	}{
		{"start of first file", 0, 100, 0, 10, PieceSpan{0, 1}},
		{"range across a boundary", 0, 100, 15, 10, PieceSpan{1, 3}},
		{"range ending on a boundary", 0, 100, 10, 10, PieceSpan{1, 2}},
		{"file starting mid-piece", 25, 100, 0, 5, PieceSpan{2, 3}},
		{"zero length runs to end of file", 25, 100, 50, 0, PieceSpan{7, 13}},
		{"length clamped to the file", 25, 100, 90, 1000, PieceSpan{11, 13}},
	}
	for _, tc := range cases {
		got, err := pieceSpan(tc.fileOffset, tc.fileLen, tc.offset, tc.length, 10, 13)
		if err != nil || got != tc.want {
			t.Errorf("%s: got %+v err=%v, want %+v", tc.name, got, err, tc.want)
		}
	}
	if _, err := pieceSpan(0, 100, 100, 1, 10, 10); err == nil {
		t.Error("offset at end of file must fail")
	}
	if _, err := pieceSpan(0, 100, -1, 1, 10, 10); err == nil {
		t.Error("negative offset must fail")
	}
}

// addOnly adds the swarm's torrent through its URL without starting the
// download, so no piece is wanted until a range is prioritized.
func addOnly(t *testing.T, e *TorrentEngine, sw swarm, id string) *torrentEntry {
	t.Helper()
	held, err := e.add(context.Background(), DownloadRequest{DownloadID: id, SourceType: "torrent_url", URI: sw.url, Dir: filepath.Join(t.TempDir(), id)})
	if err != nil {
		t.Fatal(err)
	}
	select {
	case <-held.torrent.GotInfo():
	case <-time.After(10 * time.Second):
		t.Fatal("torrent info did not load")
	}
	// Until the engine knows each piece's completion it requests none, and
	// reports every priority as none.
	deadline := time.Now().Add(10 * time.Second)
	for piece := 0; piece < held.torrent.NumPieces(); {
		if state := held.torrent.PieceState(piece); state.Ok && !state.Checking && !state.Marking {
			piece++
			continue
		}
		if time.Now().After(deadline) {
			t.Fatalf("completion of piece %d is still unknown", piece)
		}
		time.Sleep(5 * time.Millisecond)
	}
	return held
}

func TestPrioritizeRangeRaisesThePiecesOfTheRange(t *testing.T) {
	sw := newSwarm(t)
	e := newTestEngine(t, SeedPolicy{})
	held := addOnly(t, e, sw, "task-p")
	held.torrent.DownloadAll()
	priority := func(piece int) torrent.PiecePriority { return held.torrent.PieceState(piece).Priority }

	// E02.mkv (file 1) starts at byte 126000; bytes 20000-49999 of it are
	// torrent bytes 146000-175999: pieces 8, 9 and 10.
	span, err := e.PrioritizeRange("task-p", 1, 20_000, 30_000)
	if err != nil {
		t.Fatal(err)
	}
	if span != (PieceSpan{Begin: 8, End: 11}) {
		t.Fatalf("span = %+v", span)
	}
	for piece, want := range map[int]torrent.PiecePriority{
		7: torrent.PiecePriorityNormal, 8: torrent.PiecePriorityNow, 9: torrent.PiecePriorityNow,
		10: torrent.PiecePriorityNext, 11: torrent.PiecePriorityNormal, 0: torrent.PiecePriorityNormal,
	} {
		if got := priority(piece); got != want {
			t.Errorf("piece %d priority = %v, want %v", piece, got, want)
		}
	}

	// A new range (a seek) replaces the old one.
	if _, err := e.PrioritizeRange("task-p", 0, 0, 1); err != nil {
		t.Fatal(err)
	}
	if priority(0) != torrent.PiecePriorityNow || priority(8) != torrent.PiecePriorityNormal || priority(10) != torrent.PiecePriorityNormal {
		t.Fatalf("after seek: p0=%v p8=%v p10=%v", priority(0), priority(8), priority(10))
	}
}

func TestPrioritizeRangesKeepsEarlierRangesBehindTheNewest(t *testing.T) {
	// [spec: downloads/stream-overlapping-readers]
	sw := newSwarm(t)
	e := newTestEngine(t, SeedPolicy{})
	held := addOnly(t, e, sw, "task-r")
	held.torrent.DownloadAll()
	priority := func(piece int) torrent.PiecePriority { return held.torrent.PieceState(piece).Priority }

	// The newest range is the start of E01.mkv (pieces 0 and 1); the earlier
	// one is bytes 20000-49999 of E02.mkv (pieces 8 to 10).
	spans, err := e.PrioritizeRanges("task-r", []FileRange{
		{FileIndex: 0, Offset: 0, Length: 30_000},
		{FileIndex: 1, Offset: 20_000, Length: 30_000},
	})
	if err != nil {
		t.Fatal(err)
	}
	if fmt.Sprint(spans) != fmt.Sprint([]PieceSpan{{Begin: 0, End: 2}, {Begin: 8, End: 11}}) {
		t.Fatalf("spans = %+v", spans)
	}
	for piece, want := range map[int]torrent.PiecePriority{
		0: torrent.PiecePriorityNow, 1: torrent.PiecePriorityNow,
		8: torrent.PiecePriorityHigh, 9: torrent.PiecePriorityHigh, 10: torrent.PiecePriorityHigh,
		5: torrent.PiecePriorityNormal,
	} {
		if got := priority(piece); got != want {
			t.Errorf("piece %d priority = %v, want %v", piece, got, want)
		}
	}
}

func TestPrioritizeRangeRanksNearerPiecesFirst(t *testing.T) {
	sw := newSwarm(t)
	e := newTestEngine(t, SeedPolicy{})
	held := addOnly(t, e, sw, "task-g")
	held.torrent.DownloadAll()
	priority := func(piece int) torrent.PiecePriority { return held.torrent.PieceState(piece).Priority }

	// The whole of E01.mkv (file 0): pieces 0 to 7.
	span, err := e.PrioritizeRange("task-g", 0, 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	if span.Len() < 8 {
		t.Fatalf("span %+v is too short for the test", span)
	}
	// A player reads on from the position it waits at: no piece of the
	// range may rank below a piece farther on, and the piece read right
	// after the urgent ones ranks above the far end of the range. Ranked
	// alike, the client fetches a far piece it already started first, and
	// the player stalls on the next one.
	for piece := span.Begin + 1; piece < span.End; piece++ {
		if priority(piece) > priority(piece-1) {
			t.Errorf("piece %d priority %v is above the nearer piece %d's %v", piece, priority(piece), piece-1, priority(piece-1))
		}
	}
	next := span.Begin + urgentPieces
	if last := span.End - 1; priority(next) <= priority(last) {
		t.Errorf("next piece %d priority %v is not above the far piece %d's %v", next, priority(next), last, priority(last))
	}
}

func TestPrioritizeRangeRejectsUnknownTasksAndFiles(t *testing.T) {
	sw := newSwarm(t)
	e := newTestEngine(t, SeedPolicy{})
	if _, err := e.PrioritizeRange("missing", 0, 0, 1); err != ErrTorrentNotHeld {
		t.Fatalf("err = %v", err)
	}
	addOnly(t, e, sw, "task-q")
	if _, err := e.PrioritizeRange("task-q", 2, 0, 1); err == nil {
		t.Fatal("file index past the torrent's files must fail")
	}
	if _, err := e.PrioritizeRange("task-q", 1, 105_000, 1); err == nil {
		t.Fatal("offset past the file must fail")
	}
}

func TestPrioritizedPiecesAreRequestedFirstAndNotified(t *testing.T) {
	sw := newSwarm(t)
	e := newTestEngine(t, SeedPolicy{})
	held := addOnly(t, e, sw, "task-n")
	pieces, stop, err := e.SubscribePieces("task-n")
	if err != nil {
		t.Fatal(err)
	}
	defer stop()

	// Nothing else is wanted, so only the range's pieces may be requested.
	span, err := e.PrioritizeRange("task-n", 1, 20_000, 30_000)
	if err != nil {
		t.Fatal(err)
	}
	held.torrent.AddClientPeer(sw.seeder)

	got := map[int]bool{}
	timeout := time.After(30 * time.Second)
	for len(got) < span.Len() {
		select {
		case piece := <-pieces:
			if piece < span.Begin || piece >= span.End {
				t.Fatalf("piece %d outside the prioritized span %+v completed", piece, span)
			}
			got[piece] = true
		case <-timeout:
			t.Fatalf("only pieces %v of %+v completed", got, span)
		}
	}
	for piece := 0; piece < held.torrent.NumPieces(); piece++ {
		complete, err := e.PieceComplete("task-n", piece)
		if err != nil {
			t.Fatal(err)
		}
		if inSpan := piece >= span.Begin && piece < span.End; complete != inSpan {
			t.Errorf("piece %d complete=%v, in span=%v", piece, complete, inSpan)
		}
	}

	stop()
	for range pieces {
		// Drained: stop closes the channel.
	}
}
