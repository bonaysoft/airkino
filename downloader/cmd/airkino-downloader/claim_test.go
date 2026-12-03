package main

import (
	"bytes"
	"fmt"
	"io"
	"log/slog"
	"math/rand/v2"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"testing"

	"github.com/anacrolix/torrent"
	"github.com/anacrolix/torrent/bencode"
	"github.com/anacrolix/torrent/metainfo"
	"github.com/anacrolix/torrent/storage"
	"golang.org/x/time/rate"

	"github.com/bonaysoft/airkino/downloader/internal/protocol"
	"github.com/bonaysoft/airkino/downloader/internal/sessions"
)

// [spec: nodes/cloud-start-claim]
func TestHostedNodeRunsOnlyTheTasksTheServiceStarts(t *testing.T) {
	content := bytes.Repeat([]byte("claimed movie bytes\n"), 4096)
	inst := newFakeInstance(t,
		&fakeTask{id: "dl-claimed", content: content},
		&fakeTask{id: "dl-rerouted", content: content, refuseClaim: "rerouted"},
	)
	service := newFakeService(t)
	startNode(t, service, nil)
	service.waitHello(t, 1)
	if result := joinThroughService(t, service, inst, "req-1", testJoinCode); !result.flag("ok") {
		t.Fatalf("join.result = %v", result)
	}
	inst.waitSession(t)

	// The instance assigns the download directly: the node refuses it and
	// downloads nothing.
	inst.send(t, inst.assignment("dl-claimed"))
	refusal := inst.frames.wait(t, "task.failed for the unclaimed assign", func(f frame) bool {
		return f.str("type") == protocol.TypeTaskFailed && f.str("downloadId") == "dl-claimed"
	})
	if refusal.str("reason") != protocol.FailedNotClaimed {
		t.Fatalf("task.failed = %v, want reason not_claimed", refusal)
	}

	// The service starts it: the node claims it from the instance and
	// downloads it.
	startTask(t, service, inst, "dl-claimed", false)
	inst.frames.wait(t, "task.claim", func(f frame) bool {
		return f.str("type") == protocol.TypeTaskClaim && f.str("downloadId") == "dl-claimed"
	})
	waitUntil(t, "the claimed download is archived", func() bool {
		return inst.state(func(i *fakeInstance) bool { return i.completed["dl-claimed"] })
	})
	if !inst.state(func(i *fakeInstance) bool {
		return bytes.Equal(i.stored["dl-claimed"], content) && i.sourceHits["dl-claimed"] == 1
	}) {
		t.Fatal("the claimed download did not reach the storage from one fetch of its source")
	}

	// The instance refuses a claim: the node tells the service the task did
	// not run, and runs nothing.
	startTask(t, service, inst, "dl-rerouted", false)
	released := service.frames.wait(t, "task.released for the refused claim", func(f frame) bool {
		return f.str("type") == protocol.TypeTaskReleased && f.str("downloadId") == "dl-rerouted"
	})
	if released.str("attachmentId") != "att-1" || released.str("reason") != protocol.ReleasedRefused {
		t.Fatalf("task.released = %v, want att-1 with reason refused, whatever the instance said", released)
	}

	// A task for an attachment the node does not have, and one started while
	// the instance's session is down, are released too.
	service.send(t, protocol.TaskStart{Type: protocol.TypeTaskStart, AttachmentID: "att-other", DownloadID: "dl-other"})
	if f := service.frames.wait(t, "task.released for an unknown attachment", func(f frame) bool {
		return f.str("type") == protocol.TypeTaskReleased && f.str("downloadId") == "dl-other"
	}); f.str("reason") != protocol.ReleasedUnknownAttachment {
		t.Fatalf("task.released = %v, want unknown_attachment", f)
	}
	inst.goOffline()
	waitUntil(t, "the node retries the closed session", func() bool {
		return inst.state(func(i *fakeInstance) bool { return i.refusedDials > 0 })
	})
	service.send(t, protocol.TaskStart{Type: protocol.TypeTaskStart, AttachmentID: "att-1", DownloadID: "dl-claimed"})
	if f := service.frames.wait(t, "task.released while the instance is unreachable", func(f frame) bool {
		return f.str("type") == protocol.TypeTaskReleased && f.str("downloadId") == "dl-claimed"
	}); f.str("reason") != protocol.ReleasedInstanceUnreachable {
		t.Fatalf("task.released = %v, want instance_unreachable", f)
	}

	if hits := inst.state(func(i *fakeInstance) bool { return i.sourceHits["dl-rerouted"] == 0 }); !hits {
		t.Fatal("the node fetched the source of a task whose claim was refused")
	}
}

// [spec: nodes/pause-keeps-data]
func TestPausedTaskKeepsItsDataAndResumesWhereItStopped(t *testing.T) {
	const size = 4 << 20
	const pieceLength = 64 << 10
	seed := newLoopbackSeeder(t, size, pieceLength, 1<<20)
	inst := newFakeInstance(t, &fakeTask{id: "dl-torrent", magnet: seed.magnet})
	service := newFakeService(t)
	n := startNode(t, service, nil)
	service.waitHello(t, 1)
	if result := joinThroughService(t, service, inst, "req-1", testJoinCode); !result.flag("ok") {
		t.Fatalf("join.result = %v", result)
	}
	startTask(t, service, inst, "dl-torrent", false)
	inst.frames.wait(t, "a quarter of the torrent", func(f frame) bool {
		return f.str("type") == protocol.TypeTaskProgress && f.str("downloadId") == "dl-torrent" && f.num("downloadedBytes") >= size/4
	})

	// The instance pauses it: the transfer stops, the data stays, and the
	// service learns the task is paused.
	inst.send(t, protocol.TaskControl{Type: protocol.TypeTaskPause, DownloadID: "dl-torrent"})
	inst.frames.wait(t, "task.paused", func(f frame) bool {
		return f.str("type") == protocol.TypeTaskPaused && f.str("downloadId") == "dl-torrent"
	})
	paused := service.frames.wait(t, "the paused usage.report", func(f frame) bool {
		return f.str("type") == protocol.TypeUsageReport && f.str("downloadId") == "dl-torrent" && f.str("state") == protocol.TaskStatePaused
	})
	kept := paused.num("downloadedBytes")
	if paused.flag("final") || kept < size/4 || kept >= size {
		t.Fatalf("paused usage.report = %v, want a part of the torrent and not final", paused)
	}
	waitUntil(t, "the seeder has no peer", func() bool { return seed.torrent.Stats().ActivePeers == 0 })
	sentBeforeResume := seed.sent()
	file := filepath.Join(n.cfg.DownloadDir, sessions.AttachmentKey(inst.srv.URL, testDownloaderID), "dl-torrent", seed.name)
	if info, err := os.Stat(file); err != nil || info.Size() == 0 {
		t.Fatalf("the paused task's file: %v, want it kept", err)
	}
	if inst.state(func(i *fakeInstance) bool { return i.completed["dl-torrent"] }) {
		t.Fatal("the paused task was archived")
	}

	// The service starts it again: the node claims it, the instance answers
	// task.resume, and it continues from what it kept.
	inst.mu.Lock()
	inst.paused["dl-torrent"] = true
	inst.mu.Unlock()
	seed.limiter.SetLimit(rate.Inf)
	startTask(t, service, inst, "dl-torrent", true)
	waitUntil(t, "the resumed download is archived", func() bool {
		return inst.state(func(i *fakeInstance) bool { return i.completed["dl-torrent"] })
	})
	if !inst.state(func(i *fakeInstance) bool { return bytes.Equal(i.stored["dl-torrent"], seed.content) }) {
		t.Fatal("the storage did not get the torrent's bytes")
	}
	sentAfterResume := seed.sent() - sentBeforeResume
	// What was kept is not fetched again; a few pieces may be sent twice at
	// the end of a download.
	if limit := size - kept + 4*pieceLength; sentAfterResume > limit {
		t.Fatalf("the seeder sent %d bytes after the resume, want at most %d of the %d the node did not keep", sentAfterResume, limit, size-kept)
	}
	final := service.frames.wait(t, "the final usage.report", usageOf("dl-torrent", true))
	if final.num("downloadedBytes") != size {
		t.Fatalf("final usage.report = %v, want %d bytes down", final, size)
	}
}

// loopbackSeeder seeds one file over BitTorrent on loopback at a limited
// rate, standing in for a torrent's swarm.
type loopbackSeeder struct {
	torrent *torrent.Torrent
	limiter *rate.Limiter
	magnet  string
	name    string
	content []byte
}

// sent is how many bytes of data the seeder sent to peers.
func (s loopbackSeeder) sent() int64 {
	stats := s.torrent.Stats()
	return stats.BytesWrittenData.Int64()
}

func newLoopbackSeeder(t *testing.T, size int, pieceLength int64, bytesPerSecond int) loopbackSeeder {
	t.Helper()
	dir := t.TempDir()
	name := "movie.mkv"
	content := make([]byte, size)
	random := rand.NewChaCha8([32]byte{1})
	_, _ = random.Read(content)
	path := filepath.Join(dir, name)
	if err := os.WriteFile(path, content, 0o644); err != nil {
		t.Fatal(err)
	}
	info := metainfo.Info{PieceLength: pieceLength}
	if err := info.BuildFromFilePath(path); err != nil {
		t.Fatal(err)
	}
	infoBytes, err := bencode.Marshal(info)
	if err != nil {
		t.Fatal(err)
	}
	mi := metainfo.MetaInfo{InfoBytes: infoBytes}

	cfg := torrent.NewDefaultClientConfig()
	cfg.DataDir = t.TempDir()
	cfg.DefaultStorage = storage.NewFileOpts(storage.NewFileClientOpts{ClientBaseDir: dir, PieceCompletion: storage.NewMapPieceCompletion()})
	cfg.Seed = true
	cfg.NoDHT = true
	cfg.DisableTrackers = true
	cfg.DisablePEX = true
	cfg.NoDefaultPortForwarding = true
	cfg.DisableIPv6 = true
	cfg.DisableUTP = true
	cfg.ListenHost = func(string) string { return "127.0.0.1" }
	cfg.ListenPort = 0
	limiter := rate.NewLimiter(rate.Limit(bytesPerSecond), 64<<10)
	cfg.UploadRateLimiter = limiter
	cfg.Slogger = slog.New(slog.NewTextHandler(io.Discard, nil))
	client, err := torrent.NewClient(cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { client.Close() })
	seeded, err := client.AddTorrent(&mi)
	if err != nil {
		t.Fatal(err)
	}
	if err := seeded.VerifyData(); err != nil || seeded.BytesMissing() != 0 {
		t.Fatalf("the seeder does not have its file: %v", err)
	}
	addr, ok := client.ListenAddrs()[0].(*net.TCPAddr)
	if !ok {
		t.Fatal("the seeder has no TCP listener")
	}
	magnet := fmt.Sprintf("magnet:?xt=urn:btih:%s&dn=%s&x.pe=%s", seeded.InfoHash().HexString(), url.QueryEscape(name), fmt.Sprintf("127.0.0.1:%d", addr.Port))
	return loopbackSeeder{torrent: seeded, limiter: limiter, magnet: magnet, name: name, content: content}
}
