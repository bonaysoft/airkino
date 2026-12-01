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

// urgentPieces is how many pieces at the start of a wanted range are fetched
// as urgently as the engine can; the rest of the range follows them.
const urgentPieces = 2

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

// PrioritizeRange has the task's torrent fetch the pieces holding length
// bytes from offset in the file at fileIndex (the file's position in the
// info dictionary, padding files included) before any other: the first
// pieces of the range urgently, the rest right after. A length of zero or
// less runs to the end of the file. Each call replaces the range the previous
// call asked for; pieces left out of it return to normal priority.
func (e *TorrentEngine) PrioritizeRange(downloadID string, fileIndex int, offset, length int64) (PieceSpan, error) {
	held, t, err := e.heldWithInfo(downloadID)
	if err != nil {
		return PieceSpan{}, err
	}
	files := t.Files()
	if fileIndex < 0 || fileIndex >= len(files) {
		return PieceSpan{}, fmt.Errorf("file index %d is outside the torrent's %d files", fileIndex, len(files))
	}
	file := files[fileIndex]
	span, err := pieceSpan(file.Offset(), file.Length(), offset, length, t.Info().PieceLength, t.NumPieces())
	if err != nil {
		return PieceSpan{}, err
	}

	want := map[int]torrent.PiecePriority{}
	for piece := span.Begin; piece < span.End; piece++ {
		prio := torrent.PiecePriorityHigh
		if piece-span.Begin < urgentPieces {
			prio = torrent.PiecePriorityNow
		}
		want[piece] = prio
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
	return span, nil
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
