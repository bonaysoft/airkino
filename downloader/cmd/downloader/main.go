package main

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"os"
	"os/signal"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/anacrolix/torrent"

	"github.com/bonaysoft/airtrove/downloader/internal/cloud"
	"github.com/bonaysoft/airtrove/downloader/internal/engine"
	"github.com/bonaysoft/airtrove/downloader/internal/node"
	"github.com/bonaysoft/airtrove/downloader/internal/sessions"
	"github.com/bonaysoft/airtrove/downloader/internal/uploader"
)

//go:embed version.json
var versionFile []byte

var version = embeddedVersion(versionFile)

func embeddedVersion(raw []byte) string {
	var file struct {
		Version string `json:"version"`
	}
	if err := json.Unmarshal(raw, &file); err != nil {
		panic(fmt.Errorf("read the embedded version.json: %w", err))
	}
	return file.Version
}

func main() {
	logger := slog.New(slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{
		Level: parseLogLevel(os.Getenv("LOG_LEVEL")),
	}))
	if len(os.Args) > 1 && os.Args[1] == "join" {
		os.Exit(runJoin(os.Args[2:], logger))
	}
	os.Exit(runNode(logger))
}

func runJoin(args []string, logger *slog.Logger) int {
	if len(args) != 2 {
		fmt.Fprintln(os.Stderr, "usage: downloader join <instance-url> <join-code>")
		return 2
	}
	stateDir := envOrDefault("STATE_DIR", defaultStateDir)
	key, err := node.LoadOrCreateKey(stateDir)
	if err != nil {
		logger.Error("failed to load the node key", "error", err)
		return 1
	}
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	attachment, err := node.Join(ctx, nil, key, args[0], args[1], nodeInfo(), time.Now())
	if err != nil {
		logger.Error("join failed", "instance", args[0], "error", err)
		return 1
	}
	if err := node.OpenAttachments(stateDir).Save(attachment); err != nil {
		logger.Error("failed to save the attachment", "error", err)
		return 1
	}
	logger.Info("joined", "instance", attachment.InstanceURL, "downloaderId", attachment.DownloaderID, "node", key.Thumbprint())
	return 0
}

func runNode(logger *slog.Logger) int {
	cfg, err := parseNodeConfig(os.Args[1:], os.Getenv)
	if err != nil {
		logger.Error("invalid configuration", "error", err)
		return 1
	}
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	if err := serve(ctx, cfg, logger); err != nil {
		logger.Error("downloader stopped with error", "error", err)
		return 1
	}
	logger.Info("downloader stopped cleanly")
	return 0
}

type nodeConfig struct {
	StateDir          string
	DownloadDir       string
	UploadConcurrency int
	PartSizeBytes     int64
	ProgressInterval  time.Duration
	PingInterval      time.Duration
	Seed              engine.SeedPolicy
	Join              string
	Cloud             *cloud.Config

	tuneSessions func(*sessions.Config)
	tuneCloud    func(*cloud.Config)
	tuneTorrent  func(*torrent.ClientConfig)
}

func parseNodeConfig(args []string, getenv func(string) string) (nodeConfig, error) {
	cfg := nodeConfig{
		StateDir:          valueOr(getenv("STATE_DIR"), defaultStateDir),
		DownloadDir:       valueOr(getenv("DOWNLOAD_DIR"), "/data/downloads"),
		UploadConcurrency: envIntOrDefault(getenv, "UPLOAD_CONCURRENCY", 4),
		PartSizeBytes:     envInt64OrDefault(getenv, "PART_SIZE_BYTES", 8*1024*1024),
		ProgressInterval:  envDurationOrDefault(getenv, "PROGRESS_INTERVAL", 2*time.Second),
		PingInterval:      envDurationOrDefault(getenv, "PING_INTERVAL", 25*time.Second),
		Join:              getenv("JOIN_TOKENS"),
	}
	var err error
	if cfg.Seed, err = parseSeedPolicy(args, getenv); err != nil {
		return cfg, err
	}
	cloudCfg, ok, err := cloud.ParseConfig(getenv("CLOUD_URL"), getenv("NODE_TOKEN"))
	if err != nil {
		return cfg, err
	}
	if ok {
		cfg.Cloud = &cloudCfg
	}
	return cfg, nil
}

func serve(ctx context.Context, cfg nodeConfig, logger *slog.Logger) error {
	key, err := node.LoadOrCreateKey(cfg.StateDir)
	if err != nil {
		return fmt.Errorf("load the node key: %w", err)
	}
	attachments := node.OpenAttachments(cfg.StateDir)

	joinFromEnv(ctx, key, attachments, cfg.Join, logger)

	router, torrentEngine, err := newEngines(cfg.DownloadDir, cfg.Seed, cfg.ProgressInterval, cfg.tuneTorrent, logger)
	if err != nil {
		return fmt.Errorf("start download engines: %w", err)
	}
	defer func() {
		if err := router.Close(); err != nil {
			logger.Warn("download engines stopped with error", "error", err)
		}
	}()

	up := uploader.New(uploader.Config{
		Concurrency:      cfg.UploadConcurrency,
		PartSizeBytes:    cfg.PartSizeBytes,
		ProgressInterval: cfg.ProgressInterval,
	})

	var channel *cloud.Channel
	if cfg.Cloud != nil {
		cloudCfg := *cfg.Cloud
		cloudCfg.Key = key
		cloudCfg.Attachments = attachments
		cloudCfg.NodeInfo = nodeInfo()
		cloudCfg.Logger = logger
		if cfg.tuneCloud != nil {
			cfg.tuneCloud(&cloudCfg)
		}
		if channel, err = cloud.New(cloudCfg); err != nil {
			return fmt.Errorf("start the hosted-download channel: %w", err)
		}
	}

	sessionsCfg := sessions.Config{
		Key:           key,
		Attachments:   attachments,
		DownloadDir:   cfg.DownloadDir,
		PartSizeBytes: cfg.PartSizeBytes,
		Engine:        router,
		Stream:        torrentEngine,
		Uploader:      up,
		AgentVersion:  version,
		PingInterval:  cfg.PingInterval,
		Logger:        logger,
		OnRevoked: func(attachment node.Attachment, status int) {
			logger.Warn("attachment revoked", "instance", attachment.InstanceURL, "downloaderId", attachment.DownloaderID, "source", attachment.Source, "status", status)
			if channel != nil {
				channel.Revoked(attachment, status)
			}
		},
	}
	if channel != nil {
		sessionsCfg.OnTaskEnd = channel.TaskEnded
		sessionsCfg.OnReleased = channel.Released
	}
	if cfg.tuneSessions != nil {
		cfg.tuneSessions(&sessionsCfg)
	}
	manager, err := sessions.New(sessionsCfg)
	if err != nil {
		return fmt.Errorf("start sessions: %w", err)
	}

	logger.Info("starting downloader (pure outbound mode, no inbound HTTP ports)",
		"version", version,
		"node", key.Thumbprint(),
		"stateDir", cfg.StateDir,
		"downloadDir", cfg.DownloadDir,
		"seedRatio", cfg.Seed.Ratio,
		"seedTime", cfg.Seed.Time,
		"cloud", cfg.Cloud != nil,
	)

	if channel == nil {
		return manager.Run(ctx)
	}
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		_ = channel.Run(ctx, manager)
	}()
	err = manager.Run(ctx)
	wg.Wait()
	return err
}

const defaultStateDir = "/data/state"

func joinFromEnv(ctx context.Context, key *node.Key, attachments *node.Attachments, raw string, logger *slog.Logger) {
	for _, token := range strings.Split(raw, ",") {
		if strings.TrimSpace(token) == "" {
			continue
		}
		instanceURL, joinCode, err := node.ParseJoinToken(token)
		if err != nil {
			logger.Error("invalid JOIN_TOKENS token", "error", err)
			continue
		}
		if _, ok, err := attachments.ForInstance(instanceURL); err != nil {
			logger.Error("failed to read attachments", "error", err)
			continue
		} else if ok {
			logger.Info("already joined; skipping its JOIN_TOKENS token", "instance", instanceURL)
			continue
		}
		attachment, err := node.Join(ctx, nil, key, instanceURL, joinCode, nodeInfo(), time.Now())
		if err != nil {
			logger.Error("join failed", "instance", instanceURL, "error", err)
			continue
		}
		if err := attachments.Save(attachment); err != nil {
			logger.Error("failed to save the attachment", "error", err)
			continue
		}
		logger.Info("joined", "instance", instanceURL, "downloaderId", attachment.DownloaderID)
	}
}

func nodeInfo() node.NodeInfo {
	name, _ := os.Hostname()
	return node.NodeInfo{NodeName: name, AgentVersion: version, Platform: runtime.GOOS + "/" + runtime.GOARCH}
}

func newEngines(downloadDir string, seed engine.SeedPolicy, progressInterval time.Duration, configure func(*torrent.ClientConfig), logger *slog.Logger) (*engine.Router, *engine.TorrentEngine, error) {
	torrentEngine, err := engine.NewTorrent(engine.TorrentConfig{
		DownloadDir:      downloadDir,
		Seed:             seed,
		ProgressInterval: progressInterval,
		Logger:           logger,
		Configure:        configure,
	})
	if err != nil {
		return nil, nil, err
	}
	return &engine.Router{
		HTTP:    engine.NewHTTP(engine.HTTPConfig{ProgressInterval: progressInterval}),
		Torrent: torrentEngine,
	}, torrentEngine, nil
}

func parseSeedPolicy(args []string, getenv func(string) string) (engine.SeedPolicy, error) {
	var policy engine.SeedPolicy
	if raw := strings.TrimSpace(getenv("SEED_RATIO")); raw != "" {
		ratio, err := strconv.ParseFloat(raw, 64)
		if err != nil {
			return policy, fmt.Errorf("SEED_RATIO: %w", err)
		}
		policy.Ratio = ratio
	}
	if raw := strings.TrimSpace(getenv("SEED_TIME")); raw != "" {
		d, err := time.ParseDuration(raw)
		if err != nil {
			return policy, fmt.Errorf("SEED_TIME: %w", err)
		}
		policy.Time = d
	}
	flags := flag.NewFlagSet("downloader", flag.ContinueOnError)
	flags.Float64Var(&policy.Ratio, "seed-ratio", policy.Ratio, "stop seeding an archived torrent once it uploaded this many times its size (0: no ratio limit) [SEED_RATIO]")
	flags.DurationVar(&policy.Time, "seed-time", policy.Time, "stop seeding an archived torrent after this long, e.g. 30m or 24h (0: no time limit) [SEED_TIME]")
	if err := flags.Parse(args); err != nil {
		return policy, err
	}
	if policy.Ratio < 0 || policy.Time < 0 {
		return policy, errors.New("seed ratio and seed time must not be negative")
	}
	return policy, nil
}

func envOrDefault(key, fallback string) string {
	return valueOr(os.Getenv(key), fallback)
}

func valueOr(raw, fallback string) string {
	if v := strings.TrimSpace(raw); v != "" {
		return v
	}
	return fallback
}

func envIntOrDefault(getenv func(string) string, key string, fallback int) int {
	v, err := strconv.Atoi(strings.TrimSpace(getenv(key)))
	if err != nil || v <= 0 {
		return fallback
	}
	return v
}

func envInt64OrDefault(getenv func(string) string, key string, fallback int64) int64 {
	v, err := strconv.ParseInt(strings.TrimSpace(getenv(key)), 10, 64)
	if err != nil || v <= 0 {
		return fallback
	}
	return v
}

func envDurationOrDefault(getenv func(string) string, key string, fallback time.Duration) time.Duration {
	d, err := time.ParseDuration(strings.TrimSpace(getenv(key)))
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
