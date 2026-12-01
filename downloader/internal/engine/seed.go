package engine

import (
	"time"

	"github.com/anacrolix/torrent"
)

// SeedPolicy is how long a torrent keeps seeding after it was archived. The
// zero policy does not seed: the torrent is dropped and its files removed as
// soon as it was archived. Otherwise it seeds until it reaches whichever
// limit is set first.
type SeedPolicy struct {
	// Ratio stops seeding once the bytes sent to peers reach Ratio times the
	// torrent's size; 0 sets no ratio limit.
	Ratio float64
	// Time stops seeding once it has seeded this long; 0 sets no time limit.
	Time time.Duration
}

// Enabled reports whether a torrent seeds after it was archived.
func (p SeedPolicy) Enabled() bool {
	return p.Ratio > 0 || p.Time > 0
}

// Reached reports whether seeding is over, given how long the torrent seeded,
// what it sent to peers since it was added, and its size.
func (p SeedPolicy) Reached(seeded time.Duration, uploaded, size int64) bool {
	if !p.Enabled() {
		return true
	}
	if p.Time > 0 && seeded >= p.Time {
		return true
	}
	return p.Ratio > 0 && size > 0 && float64(uploaded) >= p.Ratio*float64(size)
}

// seed blocks while the torrent seeds under the engine's policy, or until the
// engine closes.
func (e *TorrentEngine) seed(downloadID string, held *torrentEntry) {
	t := held.torrent
	started := e.cfg.NowFn()
	e.log.Info("seeding archived torrent", "downloadId", downloadID, "ratio", e.cfg.Seed.Ratio, "time", e.cfg.Seed.Time)
	ticker := time.NewTicker(e.cfg.PollInterval)
	defer ticker.Stop()
	for {
		uploaded := uploadedBytes(t)
		if e.cfg.Seed.Reached(e.cfg.NowFn().Sub(started), uploaded, t.Length()) {
			e.log.Info("seeding finished", "downloadId", downloadID, "uploadedBytes", uploaded)
			return
		}
		select {
		case <-e.closed:
			return
		case <-ticker.C:
		}
	}
}

func uploadedBytes(t *torrent.Torrent) int64 {
	stats := t.Stats()
	return stats.BytesWrittenData.Int64()
}
