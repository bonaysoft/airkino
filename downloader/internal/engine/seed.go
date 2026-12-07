package engine

import (
	"time"

	"github.com/anacrolix/torrent"
)

type SeedPolicy struct {
	Ratio float64
	Time  time.Duration
}

func (p SeedPolicy) Enabled() bool {
	return p.Ratio > 0 || p.Time > 0
}

func (p SeedPolicy) Reached(seeded time.Duration, uploaded, size int64) bool {
	if !p.Enabled() {
		return true
	}
	if p.Time > 0 && seeded >= p.Time {
		return true
	}
	return p.Ratio > 0 && size > 0 && float64(uploaded) >= p.Ratio*float64(size)
}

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
