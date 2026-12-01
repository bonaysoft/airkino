package organizer

import (
	"testing"

	"github.com/bonaysoft/airkino/downloader/internal/engine"
	"github.com/bonaysoft/airkino/downloader/internal/protocol"
)

func TestOrganizeFiltersJunkAndFormatsMoviePath(t *testing.T) {
	files := []engine.DownloadedFile{
		{Path: "/data/task/Fight.Club.1999.1080p.nfo", SizeBytes: 1200},
		{Path: "/data/task/README.txt", SizeBytes: 500},
		{Path: "/data/task/poster.jpg", SizeBytes: 45000},
		{Path: "/data/task/Sample/Fight.Club.1999.sample.mkv", SizeBytes: 15_000_000},
		{Path: "/data/task/RARBG_DO_NOT_MIRROR.exe", SizeBytes: 99},
		{Path: "/data/task/Fight.Club.1999.1080p.BluRay.x264.mkv", SizeBytes: 8_000_000_000},
		{Path: "/data/task/Fight.Club.1999.1080p.BluRay.x264.srt", SizeBytes: 80_000},
	}

	got := Organize(files, &protocol.MediaMeta{
		Type:  "movie",
		Title: "Fight Club",
		Year:  1999,
	}, "")

	if len(got) != 2 {
		t.Fatalf("expected 2 organized files (movie + subtitle), got %d: %+v", len(got), got)
	}
	if got[0].RelativePath != "Movies/Fight Club (1999)/Fight Club (1999).mkv" {
		t.Fatalf("unexpected movie path: %q", got[0].RelativePath)
	}
	if got[0].FileName != "Fight Club (1999).mkv" || got[0].ContentType != "video/x-matroska" {
		t.Fatalf("unexpected movie metadata: %+v", got[0])
	}
	if got[1].RelativePath != "Movies/Fight Club (1999)/Fight Club (1999).srt" || !got[1].IsSubtitle {
		t.Fatalf("unexpected subtitle entry: %+v", got[1])
	}
}

func TestOrganizeFormatsTVEpisodesFromFilenameAndMeta(t *testing.T) {
	files := []engine.DownloadedFile{
		{Path: "/data/tv/Severance.S02E02.2160p.mkv", SizeBytes: 3_000_000_000},
		{Path: "/data/tv/Severance.S02E01.2160p.mkv", SizeBytes: 3_200_000_000},
		{Path: "/data/tv/Extras/BehindTheScenes.mkv", SizeBytes: 500_000_000},
	}

	got := Organize(files, &protocol.MediaMeta{
		Type:  "tv",
		Title: "Severance",
		Year:  2022,
	}, "")

	if len(got) != 2 {
		t.Fatalf("expected 2 episodes, got %d: %+v", len(got), got)
	}
	if got[0].RelativePath != "TV/Severance (2022)/Season 02/Severance (2022) - S02E01.mkv" {
		t.Fatalf("got[0] = %q", got[0].RelativePath)
	}
	if got[1].RelativePath != "TV/Severance (2022)/Season 02/Severance (2022) - S02E02.mkv" {
		t.Fatalf("got[1] = %q", got[1].RelativePath)
	}
}

func TestOrganizeFormatsMusicAndFallback(t *testing.T) {
	music := Organize([]engine.DownloadedFile{
		{Path: "/data/album/01. Track One.flac", SizeBytes: 40_000_000},
		{Path: "/data/album/cover.png", SizeBytes: 100_000},
	}, &protocol.MediaMeta{
		Type:   "music",
		Title:  "Discovery",
		Artist: "Daft Punk",
		Album:  "Discovery",
	}, "")
	if len(music) != 1 || music[0].RelativePath != "Music/Daft Punk/Discovery/01. Track One.flac" {
		t.Fatalf("unexpected music result: %+v", music)
	}

	fallback := Organize([]engine.DownloadedFile{
		{Path: "/data/raw/My:Video?.mp4", SizeBytes: 1024},
	}, nil, "Downloads/Unsorted")
	if len(fallback) != 1 || fallback[0].RelativePath != "Downloads/Unsorted/My Video.mp4" {
		t.Fatalf("unexpected fallback result: %+v", fallback)
	}
}
