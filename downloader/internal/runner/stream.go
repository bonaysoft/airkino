package runner

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"sync"
	"time"

	"github.com/bonaysoft/airkino/downloader/internal/engine"
	"github.com/bonaysoft/airkino/downloader/internal/protocol"
)

// Streaming a torrent while it downloads (ADR 0004). When a player waits at a
// position of a file, the hub sends stream.want; the streamer raises the
// priority of the pieces from there on and uploads each verified piece of
// that span to Airkino as it completes, where the player reads it.
//
// A player often reads at more than one position at once, such as the
// position it seeks to and the index at the end of the file, so the streamer
// keeps the few positions wanted most recently. It uploads several pieces at
// once, because each upload waits on Airkino as much as on the link.

// StreamEngine is the part of the BitTorrent engine streaming needs.
type StreamEngine interface {
	PrioritizeRanges(downloadID string, ranges []engine.FileRange) ([]engine.PieceSpan, error)
	SubscribePieces(downloadID string) (<-chan int, func(), error)
	PieceComplete(downloadID string, piece int) (bool, error)
	ReadPiece(downloadID string, piece int) ([]byte, error)
}

const (
	// defaultStreamReadahead is how far past a wanted position pieces are
	// fetched when the hub does not say.
	defaultStreamReadahead = 32 << 20
	// defaultStreamUploads is how many pieces go up at once.
	defaultStreamUploads = 6
)

var (
	// streamUploadRetry is how long a streamer waits before it retries a piece
	// whose upload failed.
	streamUploadRetry = 2 * time.Second
	// maxStreamWants is how many positions a streamer keeps; a newer one
	// pushes out the oldest.
	maxStreamWants = 4
	// streamWantTTL is how long a position stays wanted without being asked
	// for again. The hub asks again while a player waits.
	streamWantTTL = 30 * time.Second
)

type streamWant struct {
	readerID string
	fileIdx  int
	offset   int64
	length   int64
}

// overlaps reports whether two wants share bytes of one file: a player that
// reads on asks again from further on, which moves its position instead of
// adding one.
func (w streamWant) overlaps(o streamWant) bool {
	return w.fileIdx == o.fileIdx && w.offset < o.offset+o.length && o.offset < w.offset+w.length
}

type wantedSpan struct {
	want streamWant
	span engine.PieceSpan
	at   time.Time
}

// streamer uploads the wanted pieces of one task's torrent.
type streamer struct {
	downloadID string
	engine     StreamEngine
	put        func(ctx context.Context, piece int, data []byte) error
	log        *slog.Logger
	now        func() time.Time
	// maxUploads is how many pieces go up at once.
	maxUploads int

	mu sync.Mutex
	// wants are the wanted positions, the most recent first.
	wants    []wantedSpan
	uploaded map[int]bool
	kick     chan struct{}
}

func newStreamer(downloadID string, eng StreamEngine, put func(context.Context, int, []byte) error, log *slog.Logger) *streamer {
	return &streamer{
		downloadID: downloadID,
		engine:     eng,
		put:        put,
		log:        log,
		now:        time.Now,
		maxUploads: defaultStreamUploads,
		uploaded:   map[int]bool{},
		kick:       make(chan struct{}, 1),
	}
}

// want has the engine fetch the wanted range first and the streamer upload
// it, ahead of the positions wanted before it.
func (s *streamer) want(w streamWant) error {
	if w.length <= 0 {
		w.length = defaultStreamReadahead
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.now()
	// A player still waiting at a position asks for it again: that keeps the
	// position, in its place, without passing a newer one.
	if i := s.indexOf(w); i >= 0 && now.Sub(s.wants[i].at) < streamWantTTL {
		s.wants[i].at = now
		return nil
	}
	wants := make([]wantedSpan, 0, maxStreamWants+1)
	matched := false
	for _, held := range s.wants {
		if now.Sub(held.at) >= streamWantTTL {
			continue
		}
		if w.readerID != "" && held.want.readerID == w.readerID {
			// Advancing a reader keeps its rank. A fresh seek has its own ID
			// even when its readahead overlaps an earlier reader's window.
			held.want = w
			held.at = now
			matched = true
		} else if w.readerID == "" && held.want.readerID == "" && held.want.overlaps(w) {
			continue
		}
		wants = append(wants, held)
	}
	if !matched {
		wants = append([]wantedSpan{{want: w, at: now}}, wants...)
	}
	wants = wants[:min(len(wants), maxStreamWants)]
	ranges := make([]engine.FileRange, len(wants))
	for i, held := range wants {
		ranges[i] = engine.FileRange{FileIndex: held.want.fileIdx, Offset: held.want.offset, Length: held.want.length}
	}
	spans, err := s.engine.PrioritizeRanges(s.downloadID, ranges)
	if err != nil {
		return err
	}
	for i, span := range spans {
		wants[i].span = span
	}
	s.wants = wants
	s.wake()
	return nil
}

func (s *streamer) indexOf(w streamWant) int {
	for i, held := range s.wants {
		if held.want == w {
			return i
		}
	}
	return -1
}

func (s *streamer) wake() {
	select {
	case s.kick <- struct{}{}:
	default:
	}
}

type pieceUpload struct {
	piece int
	err   error
}

// run uploads the wanted pieces that are complete, again whenever a piece
// completes, an upload ends or the wanted positions change, until ctx ends.
func (s *streamer) run(ctx context.Context) {
	completed, stop, err := s.engine.SubscribePieces(s.downloadID)
	if err != nil {
		s.log.Warn("cannot follow the torrent's pieces for streaming", "error", err)
		return
	}
	defer stop()
	retry := time.NewTimer(0)
	if !retry.Stop() {
		<-retry.C
	}
	defer retry.Stop()
	inFlight := map[int]bool{}
	results := make(chan pieceUpload, s.maxUploads)
	paused := false
	for {
		if !paused {
			if err := s.startUploads(ctx, inFlight, results); err != nil {
				s.log.Warn("cannot read a stream piece", "error", err)
				paused = true
				retry.Reset(streamUploadRetry)
			}
		}
		select {
		case <-ctx.Done():
			return
		case _, ok := <-completed:
			if !ok {
				return
			}
		case <-s.kick:
		case <-retry.C:
			paused = false
		case done := <-results:
			delete(inFlight, done.piece)
			switch {
			case done.err == nil:
				s.mu.Lock()
				s.uploaded[done.piece] = true
				s.mu.Unlock()
			case ctx.Err() != nil:
				return
			case isFinalStreamError(done.err):
				s.log.Info("the task no longer streams", "error", done.err)
				return
			default:
				s.log.Warn("failed to upload a stream piece", "piece", done.piece, "error", done.err)
				if !paused {
					paused = true
					retry.Reset(streamUploadRetry)
				}
			}
		}
	}
}

// startUploads starts uploading the next wanted pieces until maxUploads are
// in flight.
func (s *streamer) startUploads(ctx context.Context, inFlight map[int]bool, results chan<- pieceUpload) error {
	for len(inFlight) < s.maxUploads {
		piece, ok, err := s.nextWanted(inFlight)
		if err != nil || !ok {
			return err
		}
		data, err := s.engine.ReadPiece(s.downloadID, piece)
		if err != nil {
			return err
		}
		inFlight[piece] = true
		go func() {
			err := s.put(ctx, piece, data)
			if err == nil {
				s.log.Debug("uploaded stream piece", "piece", piece, "bytes", len(data))
			} else {
				err = fmt.Errorf("piece %d: %w", piece, err)
			}
			results <- pieceUpload{piece: piece, err: err}
		}()
	}
	return nil
}

// nextWanted is the next piece to upload: for each wanted position, the most
// recent first, its pieces in the order a player reads them, up to the first
// piece not downloaded yet. A player reads a span in order, so a later piece
// going up first would only hold the link while the player waits.
func (s *streamer) nextWanted(inFlight map[int]bool) (int, bool, error) {
	s.mu.Lock()
	wants := append([]wantedSpan(nil), s.wants...)
	s.mu.Unlock()
	for _, wanted := range wants {
		for piece := wanted.span.Begin; piece < wanted.span.End; piece++ {
			s.mu.Lock()
			done := s.uploaded[piece]
			s.mu.Unlock()
			if done || inFlight[piece] {
				continue
			}
			complete, err := s.engine.PieceComplete(s.downloadID, piece)
			if err != nil {
				return 0, false, err
			}
			if complete {
				return piece, true, nil
			}
			break
		}
	}
	return 0, false, nil
}

// pieceUploader PUTs a verified piece to Airkino with the task's upload token.
func pieceUploader(client *http.Client, uploadBaseURL, uploadToken string) func(context.Context, int, []byte) error {
	return func(ctx context.Context, piece int, data []byte) error {
		target, err := protocol.StreamPieceURL(uploadBaseURL, piece)
		if err != nil {
			return err
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodPut, target, bytes.NewReader(data))
		if err != nil {
			return err
		}
		req.ContentLength = int64(len(data))
		req.Header.Set("Content-Type", "application/octet-stream")
		req.Header.Set("Authorization", "Bearer "+uploadToken)
		resp, err := client.Do(req)
		if err != nil {
			return err
		}
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusNoContent {
			return &pieceUploadError{status: resp.StatusCode}
		}
		return nil
	}
}

type pieceUploadError struct{ status int }

func (e *pieceUploadError) Error() string {
	return fmt.Sprintf("stream piece upload returned HTTP %d", e.status)
}

// isFinalStreamError reports whether the server will take no more pieces of
// the task, such as once it was archived or canceled.
func isFinalStreamError(err error) bool {
	var upload *pieceUploadError
	return errors.As(err, &upload) && (upload.status == http.StatusConflict || upload.status == http.StatusNotFound)
}
