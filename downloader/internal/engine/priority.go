package engine

import (
	"errors"
	"fmt"
	"io"
	"sync"

	"github.com/anacrolix/torrent"
)

// Fetching a byte range of a file first, for playback while a torrent
// downloads: a player's Range request becomes PrioritizeRange, and the pieces
// that complete come back from SubscribePieces.

// The pieces of a wanted range rank by how soon the player reads them: the
// urgentPieces at its start as urgently as the engine can, the nextPieces
// after them next, the readaheadPieces after those before the rest of the
// range. The client fetches pieces of one priority in no particular order
// (one it already started goes first), so ranking the whole range alike lets
// a far piece of it hold up the one the player waits for next.
const (
	urgentPieces    = 2
	nextPieces      = 2
	readaheadPieces = 8
)

// rangePriority is the priority of the piece at index i of a wanted range.
func rangePriority(i int) torrent.PiecePriority {
	switch {
	case i < urgentPieces:
		return torrent.PiecePriorityNow
	case i < urgentPieces+nextPieces:
		return torrent.PiecePriorityNext
	case i < urgentPieces+nextPieces+readaheadPieces:
		return torrent.PiecePriorityReadahead
	default:
		return torrent.PiecePriorityHigh
	}
}

// ErrTorrentNotHeld is returned for a task the engine does not hold.
var ErrTorrentNotHeld = errors.New("torrent is not held by the engine")

// ErrTorrentInfoPending is returned while the torrent's metadata has not
// arrived, so its files and pieces are not known yet.
var ErrTorrentInfoPending = errors.New("torrent metadata has not arrived")

// PieceSpan is the half-open range of pieces [Begin, End).
type PieceSpan struct {
	Begin int
	End   int
}

// Len is the number of pieces in the span.
func (s PieceSpan) Len() int { return s.End - s.Begin }

// pieceSpan maps length bytes from offset in a file that starts at
// fileOffset in the torrent to the pieces holding them. A length of zero or
// less runs to the end of the file.
func pieceSpan(fileOffset, fileLength, offset, length, pieceLength int64, numPieces int) (PieceSpan, error) {
	if pieceLength <= 0 || numPieces <= 0 {
		return PieceSpan{}, errors.New("torrent has no pieces")
	}
	if offset < 0 || offset >= fileLength {
		return PieceSpan{}, fmt.Errorf("offset %d is outside the file of %d bytes", offset, fileLength)
	}
	end := fileLength
	if length > 0 {
		end = min(fileLength, offset+length)
	}
	begin := int((fileOffset + offset) / pieceLength)
	last := int((fileOffset + end - 1) / pieceLength)
	return PieceSpan{Begin: begin, End: min(last+1, numPieces)}, nil
}

// FileRange is length bytes from offset in the file at FileIndex (the
// file's position in the info dictionary, padding files included). A length
// of zero or less runs to the end of the file.
type FileRange struct {
	FileIndex int
	Offset    int64
	Length    int64
}

// earlierRangePriority is the priority of a piece of a range wanted before
// the most recent one, such as a position a player still reads while it
// seeks, or the index at the end of the file: after the whole readahead of
// the most recent range, which the player waits for, and before the rest of
// the torrent.
const earlierRangePriority = torrent.PiecePriorityHigh

// PrioritizeRange has the task's torrent fetch one range of a file first (see
// PrioritizeRanges).
func (e *TorrentEngine) PrioritizeRange(downloadID string, fileIndex int, offset, length int64) (PieceSpan, error) {
	spans, err := e.PrioritizeRanges(downloadID, []FileRange{{FileIndex: fileIndex, Offset: offset, Length: length}})
	if err != nil {
		return PieceSpan{}, err
	}
	return spans[0], nil
}

// PrioritizeRanges has the task's torrent fetch the pieces of the ranges
// before any other, the most recently wanted range first: the first range's
// pieces rank by rangePriority, the others' at earlierRangePriority, and a
// piece in several ranges takes its highest rank. Each call replaces the
// ranges the previous call asked for; pieces left out return to normal
// priority. It returns each range's pieces, in the order of the ranges.
func (e *TorrentEngine) PrioritizeRanges(downloadID string, ranges []FileRange) ([]PieceSpan, error) {
	held, t, err := e.heldWithInfo(downloadID)
	if err != nil {
		return nil, err
	}
	files := t.Files()
	spans := make([]PieceSpan, len(ranges))
	want := map[int]torrent.PiecePriority{}
	for n, r := range ranges {
		if r.FileIndex < 0 || r.FileIndex >= len(files) {
			return nil, fmt.Errorf("file index %d is outside the torrent's %d files", r.FileIndex, len(files))
		}
		file := files[r.FileIndex]
		span, err := pieceSpan(file.Offset(), file.Length(), r.Offset, r.Length, t.Info().PieceLength, t.NumPieces())
		if err != nil {
			return nil, err
		}
		spans[n] = span
		for piece := span.Begin; piece < span.End; piece++ {
			prio := earlierRangePriority
			if n == 0 {
				prio = rangePriority(piece - span.Begin)
			}
			if current, ok := want[piece]; !ok || prio > current {
				want[piece] = prio
			}
		}
	}
	held.mu.Lock()
	defer held.mu.Unlock()
	for piece := range held.prioritized {
		if _, ok := want[piece]; !ok {
			t.Piece(piece).SetPriority(torrent.PiecePriorityNormal)
			delete(held.prioritized, piece)
		}
	}
	for piece, prio := range want {
		t.Piece(piece).SetPriority(prio)
		held.prioritized[piece] = true
	}
	return spans, nil
}

// SubscribePieces delivers the index of each piece of the task's torrent as
// it completes and passes its hash check, once per piece. Pieces complete
// before the call are not delivered; PieceComplete reports them. The
// returned func stops the subscription and closes the channel.
func (e *TorrentEngine) SubscribePieces(downloadID string) (<-chan int, func(), error) {
	e.mu.Lock()
	held := e.tasks[downloadID]
	e.mu.Unlock()
	if held == nil {
		return nil, nil, ErrTorrentNotHeld
	}
	sub := held.torrent.SubscribePieceStateChanges()
	out := make(chan int, 64)
	stop := make(chan struct{})
	var once sync.Once
	go func() {
		defer close(out)
		seen := map[int]bool{}
		for {
			select {
			case <-stop:
				return
			case change, ok := <-sub.Values:
				if !ok {
					return
				}
				if !change.Ok || !change.Complete || seen[change.Index] {
					continue
				}
				seen[change.Index] = true
				select {
				case out <- change.Index:
				case <-stop:
					return
				}
			}
		}
	}()
	cancel := func() {
		once.Do(func() {
			sub.Close()
			close(stop)
		})
	}
	return out, cancel, nil
}

// PieceComplete reports whether the piece of the task's torrent is complete
// and verified.
func (e *TorrentEngine) PieceComplete(downloadID string, piece int) (bool, error) {
	_, t, err := e.heldWithInfo(downloadID)
	if err != nil {
		return false, err
	}
	if piece < 0 || piece >= t.NumPieces() {
		return false, fmt.Errorf("piece %d is outside the torrent's %d pieces", piece, t.NumPieces())
	}
	state := t.PieceState(piece)
	return state.Ok && state.Complete, nil
}

// ReadPiece returns the bytes of a complete, verified piece of the task's
// torrent.
func (e *TorrentEngine) ReadPiece(downloadID string, piece int) ([]byte, error) {
	_, t, err := e.heldWithInfo(downloadID)
	if err != nil {
		return nil, err
	}
	if piece < 0 || piece >= t.NumPieces() {
		return nil, fmt.Errorf("piece %d is outside the torrent's %d pieces", piece, t.NumPieces())
	}
	if state := t.PieceState(piece); !state.Ok || !state.Complete {
		return nil, fmt.Errorf("piece %d is not complete", piece)
	}
	p := t.Piece(piece)
	data := make([]byte, p.Info().Length())
	n, err := p.Storage().ReadAt(data, 0)
	if n != len(data) {
		return nil, fmt.Errorf("read piece %d: %d of %d bytes: %w", piece, n, len(data), err)
	}
	if err != nil && !errors.Is(err, io.EOF) {
		return nil, fmt.Errorf("read piece %d: %w", piece, err)
	}
	return data, nil
}

func (e *TorrentEngine) heldWithInfo(downloadID string) (*torrentEntry, *torrent.Torrent, error) {
	e.mu.Lock()
	held := e.tasks[downloadID]
	e.mu.Unlock()
	if held == nil {
		return nil, nil, ErrTorrentNotHeld
	}
	t := held.torrent
	if t.Info() == nil {
		return nil, nil, ErrTorrentInfoPending
	}
	return held, t, nil
}
