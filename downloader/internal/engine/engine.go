// Package engine downloads a task's resource into its task directory. HTTP
// sources go through the HTTP engine; magnets and torrent URLs go through the
// built-in BitTorrent engine (anacrolix/torrent), which can fetch any byte
// range of a file first for playback while it downloads.
package engine

import (
	"context"
	"errors"
	"fmt"
	"os"
	"time"

	"github.com/bonaysoft/airkino/downloader/internal/protocol"
)

const (
	defaultPollInterval     = 1 * time.Second
	defaultProgressInterval = 2 * time.Second
	maxTorrentFetchBytes    = 16 * 1024 * 1024
)

// DownloadRequest describes a download task.
type DownloadRequest struct {
	DownloadID string
	SourceType string
	URI        string
	Dir        string
	// Resume continues a paused task from the data in Dir: a torrent checks
	// the pieces it has and fetches only the rest.
	Resume bool
}

// Metadata contains discovered resource metadata.
type Metadata struct {
	InfoHash   string
	TotalBytes int64
	Name       string
	// PieceLength, PieceCount and Files describe a torrent's pieces; they are
	// zero for a download that is not a torrent.
	PieceLength int64
	PieceCount  int
	Files       []TorrentFile
}

// TorrentFile is a file of a torrent at its position in the info dictionary,
// padding files included.
type TorrentFile struct {
	Index  int
	Path   string
	Offset int64
	Length int64
}

// Progress contains throttled download progress metrics.
type Progress struct {
	DownloadedBytes int64
	TotalBytes      int64
	DownloadBps     int64
}

// Callbacks receives metadata and progress updates during a download.
type Callbacks struct {
	OnMetadata func(Metadata)
	OnProgress func(Progress)
}

// DownloadedFile represents a completed file of a download.
type DownloadedFile struct {
	Path      string
	SizeBytes int64
	// FileIndex is the file's position in its torrent's info dictionary,
	// padding files included; nil for a download that is not a torrent.
	FileIndex *int
}

// DownloadResult is returned when a download finished.
type DownloadResult struct {
	InfoHash   string
	TotalBytes int64
	Files      []DownloadedFile
}

// Engine downloads one kind of source.
type Engine interface {
	Download(ctx context.Context, req DownloadRequest, cb Callbacks) (*DownloadResult, error)
	// Release lets go of the task: its directory is removed, at once or, for
	// a torrent that seeds after it was archived, once seeding ends.
	Release(downloadID, dir string, archived bool)
	// Pause lets go of the task and keeps its directory, so a later Download
	// with Resume continues from it.
	Pause(downloadID, dir string)
	Close() error
}

// Router sends each task to the engine for its source type.
type Router struct {
	HTTP    Engine
	Torrent Engine
}

func (r *Router) engineFor(sourceType string) (Engine, error) {
	switch sourceType {
	case protocol.SourceTypeHTTP:
		return r.HTTP, nil
	case protocol.SourceTypeMagnet, protocol.SourceTypeTorrentURL:
		return r.Torrent, nil
	}
	return nil, fmt.Errorf("unsupported source type %q", sourceType)
}

// Download runs the task on the engine for its source type.
func (r *Router) Download(ctx context.Context, req DownloadRequest, cb Callbacks) (*DownloadResult, error) {
	eng, err := r.engineFor(req.SourceType)
	if err != nil {
		return nil, err
	}
	return eng.Download(ctx, req, cb)
}

// Release lets the engine for the source type go of the task.
func (r *Router) Release(sourceType, downloadID, dir string, archived bool) {
	eng, err := r.engineFor(sourceType)
	if err != nil {
		_ = os.RemoveAll(dir)
		return
	}
	eng.Release(downloadID, dir, archived)
}

// Pause lets the engine for the source type go of the task, keeping its data.
func (r *Router) Pause(sourceType, downloadID, dir string) {
	if eng, err := r.engineFor(sourceType); err == nil {
		eng.Pause(downloadID, dir)
	}
}

// Close stops every engine.
func (r *Router) Close() error {
	return errors.Join(r.HTTP.Close(), r.Torrent.Close())
}

// throttle passes a progress update on at most once per interval; the last
// update of a download is always passed on.
type throttle struct {
	interval time.Duration
	now      func() time.Time
	last     time.Time
}

func (t *throttle) due() bool {
	now := t.now()
	if !t.last.IsZero() && now.Sub(t.last) < t.interval {
		return false
	}
	t.last = now
	return true
}
