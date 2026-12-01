package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/bonaysoft/airkino/downloader/internal/engine"
	"github.com/bonaysoft/airkino/downloader/internal/protocol"
	"github.com/bonaysoft/airkino/downloader/internal/runner"
	"github.com/bonaysoft/airkino/downloader/internal/uploader"
	"github.com/bonaysoft/airkino/downloader/internal/wsclient"
)

var version = "0.1.0"

func main() {
	logger := slog.New(slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{
		Level: parseLogLevel(os.Getenv("LOG_LEVEL")),
	}))

	upstreamURL := strings.TrimSpace(os.Getenv("UPSTREAM_URL"))
	agentToken := strings.TrimSpace(os.Getenv("AGENT_TOKEN"))
	downloaderID := strings.TrimSpace(os.Getenv("DOWNLOADER_ID"))

	sessionURL, err := protocol.ResolveSessionURL(upstreamURL, downloaderID)
	if err != nil {
		logger.Error("invalid configuration", "error", err)
		os.Exit(1)
	}
	if agentToken == "" {
		logger.Error("invalid configuration", "error", "AGENT_TOKEN is required")
		os.Exit(1)
	}

	downloadDir := envOrDefault("DOWNLOAD_DIR", "/data/downloads")
	uploadConcurrency := envIntOrDefault("UPLOAD_CONCURRENCY", 4)
	partSizeBytes := envInt64OrDefault("PART_SIZE_BYTES", 8*1024*1024)
	progressInterval := envDurationOrDefault("PROGRESS_INTERVAL", 2*time.Second)
	pingInterval := envDurationOrDefault("PING_INTERVAL", 25*time.Second)
	seed, err := parseSeedPolicy(os.Args[1:], os.Getenv)
	if err != nil {
		logger.Error("invalid configuration", "error", err)
		os.Exit(1)
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	router, torrentEngine, err := newEngines(downloadDir, seed, progressInterval, logger)
	if err != nil {
		logger.Error("failed to start download engines", "error", err)
		os.Exit(1)
	}
	defer func() {
		if err := router.Close(); err != nil {
			logger.Warn("download engines stopped with error", "error", err)
		}
	}()

	up := uploader.New(uploader.Config{
		Concurrency:      uploadConcurrency,
		PartSizeBytes:    partSizeBytes,
		ProgressInterval: progressInterval,
	})

	taskRunner := runner.New(runner.Config{
		UpstreamURL:   sessionURL,
		DownloadDir:   downloadDir,
		PartSizeBytes: partSizeBytes,
		Logger:        logger,
		Stream:        torrentEngine,
	}, router, up)

	client, err := wsclient.New(wsclient.Config{
		SessionURL:   sessionURL,
		AgentToken:   agentToken,
		AgentVersion: version,
		PingInterval: pingInterval,
		Logger:       logger,
	}, taskRunner)
	if err != nil {
		logger.Error("failed to initialize wsclient", "error", err)
		os.Exit(1)
	}
	taskRunner.SetSender(client)

	logger.Info("starting airkino-downloader (pure outbound mode, no inbound HTTP ports)",
		"version", version,
		"sessionUrl", sessionURL,
		"downloadDir", downloadDir,
		"seedRatio", seed.Ratio,
		"seedTime", seed.Time,
	)

	if err := client.Run(ctx); err != nil && !errors.Is(err, context.Canceled) {
		logger.Error("wsclient exited with error", "error", err)
		os.Exit(1)
	}

	taskRunner.Wait()
	logger.Info("airkino-downloader stopped cleanly")
}

func newEngines(downloadDir string, seed engine.SeedPolicy, progressInterval time.Duration, logger *slog.Logger) (*engine.Router, *engine.TorrentEngine, error) {
	torrentEngine, err := engine.NewTorrent(engine.TorrentConfig{
		DownloadDir:      downloadDir,
		Seed:             seed,
		ProgressInterval: progressInterval,
		Logger:           logger,
	})
	if err != nil {
		return nil, nil, err
	}
	return &engine.Router{
		HTTP:    engine.NewHTTP(engine.HTTPConfig{ProgressInterval: progressInterval}),
		Torrent: torrentEngine,
	}, torrentEngine, nil
}

// parseSeedPolicy reads how long torrents seed after they were archived from
// the -seed-ratio and -seed-time flags, which default to AIRKINO_SEED_RATIO
// and AIRKINO_SEED_TIME. Neither set means no seeding.
func parseSeedPolicy(args []string, getenv func(string) string) (engine.SeedPolicy, error) {
	var policy engine.SeedPolicy
	if raw := strings.TrimSpace(getenv("AIRKINO_SEED_RATIO")); raw != "" {
		ratio, err := strconv.ParseFloat(raw, 64)
		if err != nil {
			return policy, fmt.Errorf("AIRKINO_SEED_RATIO: %w", err)
		}
		policy.Ratio = ratio
	}
	if raw := strings.TrimSpace(getenv("AIRKINO_SEED_TIME")); raw != "" {
		d, err := time.ParseDuration(raw)
		if err != nil {
			return policy, fmt.Errorf("AIRKINO_SEED_TIME: %w", err)
		}
		policy.Time = d
	}
	flags := flag.NewFlagSet("airkino-downloader", flag.ContinueOnError)
	flags.Float64Var(&policy.Ratio, "seed-ratio", policy.Ratio, "stop seeding an archived torrent once it uploaded this many times its size (0: no ratio limit) [AIRKINO_SEED_RATIO]")
	flags.DurationVar(&policy.Time, "seed-time", policy.Time, "stop seeding an archived torrent after this long, e.g. 30m or 24h (0: no time limit) [AIRKINO_SEED_TIME]")
	if err := flags.Parse(args); err != nil {
		return policy, err
	}
	if policy.Ratio < 0 || policy.Time < 0 {
		return policy, errors.New("seed ratio and seed time must not be negative")
	}
	return policy, nil
}

func envOrDefault(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func envIntOrDefault(key string, fallback int) int {
	raw := strings.TrimSpace(os.Getenv(key))
	if raw == "" {
		return fallback
	}
	v, err := strconv.Atoi(raw)
	if err != nil || v <= 0 {
		return fallback
	}
	return v
}

func envInt64OrDefault(key string, fallback int64) int64 {
	raw := strings.TrimSpace(os.Getenv(key))
	if raw == "" {
		return fallback
	}
	v, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || v <= 0 {
		return fallback
	}
	return v
}

func envDurationOrDefault(key string, fallback time.Duration) time.Duration {
	raw := strings.TrimSpace(os.Getenv(key))
	if raw == "" {
		return fallback
	}
	d, err := time.ParseDuration(raw)
	if err != nil || d <= 0 {
		return fallback
	}
	return d
}

func parseLogLevel(raw string) slog.Level {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "debug":
		return slog.LevelDebug
	case "warn", "warning":
		return slog.LevelWarn
	case "error":
		return slog.LevelError
	default:
		return slog.LevelInfo
	}
}
