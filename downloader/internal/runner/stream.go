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

// StreamEngine is the part of the BitTorrent engine streaming needs.
type StreamEngine interface {
	PrioritizeRange(downloadID string, fileIndex int, offset, length int64) (engine.PieceSpan, error)
	SubscribePieces(downloadID string) (<-chan int, func(), error)
	PieceComplete(downloadID string, piece int) (bool, error)
	ReadPiece(downloadID string, piece int) ([]byte, error)
}

// defaultStreamReadahead is how far past a wanted position pieces are fetched
// when the hub does not say.
const defaultStreamReadahead = 32 << 20

// streamUploadRetry is how long a streamer waits before it retries a piece
// whose upload failed.
var streamUploadRetry = 2 * time.Second

type streamWant struct {
	fileIdx int
	offset  int64
	length  int64
}

// streamer uploads the wanted pieces of one task's torrent.
type streamer struct {
	downloadID string
	engine     StreamEngine
	put        func(ctx context.Context, piece int, data []byte) error
	log        *slog.Logger

	mu       sync.Mutex
	span     engine.PieceSpan
	uploaded map[int]bool
	kick     chan struct{}
}

func newStreamer(downloadID string, eng StreamEngine, put func(context.Context, int, []byte) error, log *slog.Logger) *streamer {
	return &streamer{
		downloadID: downloadID,
		engine:     eng,
		put:        put,
		log:        log,
		uploaded:   map[int]bool{},
		kick:       make(chan struct{}, 1),
	}
}

// want has the engine fetch the wanted range first and the streamer upload it.
func (s *streamer) want(w streamWant) error {
	length := w.length
	if length <= 0 {
		length = defaultStreamReadahead
	}
	span, err := s.engine.PrioritizeRange(s.downloadID, w.fileIdx, w.offset, length)
	if err != nil {
		return err
	}
	s.mu.Lock()
	s.span = span
	s.mu.Unlock()
	s.wake()
	return nil
}

func (s *streamer) wake() {
	select {
	case s.kick <- struct{}{}:
	default:
	}
}

// run uploads the wanted pieces that are complete, again whenever a piece
// completes or the wanted span changes, until ctx ends.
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
	for {
		select {
		case <-ctx.Done():
			return
		case _, ok := <-completed:
			if !ok {
				return
			}
		case <-s.kick:
		case <-retry.C:
		}
		if err := s.uploadWanted(ctx); err != nil {
			if ctx.Err() != nil {
				return
			}
			if isFinalStreamError(err) {
				s.log.Info("the task no longer streams", "error", err)
				return
			}
			s.log.Warn("failed to upload a stream piece", "error", err)
			retry.Reset(streamUploadRetry)
		}
	}
}

// uploadWanted uploads the pieces of the wanted span in order, from its start
// up to the first piece not downloaded yet. The player reads the span in that
// order, so a later piece going up first would only hold the uplink while the
// player waits. The span is read again after every piece, so a seek turns the
// uploads to the new position once the piece in flight is up.
func (s *streamer) uploadWanted(ctx context.Context) error {
	for {
		piece, ok, err := s.nextWanted()
		if err != nil || !ok {
			return err
		}
		data, err := s.engine.ReadPiece(s.downloadID, piece)
		if err != nil {
			return err
		}
		if err := s.put(ctx, piece, data); err != nil {
			return fmt.Errorf("piece %d: %w", piece, err)
		}
		s.mu.Lock()
		s.uploaded[piece] = true
		s.mu.Unlock()
		s.log.Debug("uploaded stream piece", "piece", piece, "bytes", len(data))
	}
}

// nextWanted is the first piece of the wanted span that was not uploaded yet,
// when it is complete.
func (s *streamer) nextWanted() (int, bool, error) {
	s.mu.Lock()
	span := s.span
	s.mu.Unlock()
	for piece := span.Begin; piece < span.End; piece++ {
		s.mu.Lock()
		done := s.uploaded[piece]
		s.mu.Unlock()
		if done {
			continue
		}
		complete, err := s.engine.PieceComplete(s.downloadID, piece)
		return piece, complete && err == nil, err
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
