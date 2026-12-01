package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/bonaysoft/airkino/downloader/internal/engine"
	"github.com/bonaysoft/airkino/downloader/internal/node"
	"github.com/bonaysoft/airkino/downloader/internal/runner"
	"github.com/bonaysoft/airkino/downloader/internal/uploader"
	"github.com/bonaysoft/airkino/downloader/internal/wsclient"
)

var version = "0.1.0"

func main() {
	logger := slog.New(slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{
		Level: parseLogLevel(os.Getenv("LOG_LEVEL")),
	}))
	if len(os.Args) > 1 && os.Args[1] == "join" {
		os.Exit(runJoin(os.Args[2:], logger))
	}
	os.Exit(runNode(logger))
}

// runJoin is `airkino-downloader join <instance-url> <join-code>`: it joins and
// saves the attachment, which a running node picks up without a restart.
func runJoin(args []string, logger *slog.Logger) int {
	if len(args) != 2 {
		fmt.Fprintln(os.Stderr, "usage: airkino-downloader join <instance-url> <join-code>")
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
	stateDir := envOrDefault("STATE_DIR", defaultStateDir)
	downloadDir := envOrDefault("DOWNLOAD_DIR", "/data/downloads")
	uploadConcurrency := envIntOrDefault("UPLOAD_CONCURRENCY", 4)
	partSizeBytes := envInt64OrDefault("PART_SIZE_BYTES", 8*1024*1024)
	progressInterval := envDurationOrDefault("PROGRESS_INTERVAL", 2*time.Second)
	pingInterval := envDurationOrDefault("PING_INTERVAL", 25*time.Second)
	seed, err := parseSeedPolicy(os.Args[1:], os.Getenv)
	if err != nil {
		logger.Error("invalid configuration", "error", err)
		return 1
	}
	legacy, err := node.ParseLegacyAgent(os.Getenv("UPSTREAM_URL"), os.Getenv("AGENT_TOKEN"), os.Getenv("DOWNLOADER_ID"))
	if err != nil {
		logger.Error("invalid configuration", "error", err)
		return 1
	}

	key, err := node.LoadOrCreateKey(stateDir)
	if err != nil {
		logger.Error("failed to load the node key", "error", err)
		return 1
	}
	attachments := node.OpenAttachments(stateDir)

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	joinFromEnv(ctx, key, attachments, os.Getenv("AIRKINO_JOIN"), logger)
	if err := migrateLegacyAgent(ctx, key, attachments, legacy, logger); err != nil {
		logger.Error("failed to move the agent token to this node's key", "error", err)
		return 1
	}

	router, torrentEngine, err := newEngines(downloadDir, seed, progressInterval, logger)
	if err != nil {
		logger.Error("failed to start download engines", "error", err)
		return 1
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
		DownloadDir:   downloadDir,
		PartSizeBytes: partSizeBytes,
		Logger:        logger,
		Stream:        torrentEngine,
	}, router, up)
	defer taskRunner.Wait()

	logger.Info("starting airkino-downloader (pure outbound mode, no inbound HTTP ports)",
		"version", version,
		"node", key.Thumbprint(),
		"stateDir", stateDir,
		"downloadDir", downloadDir,
		"seedRatio", seed.Ratio,
		"seedTime", seed.Time,
	)

	for {
		session, err := nextSession(ctx, key, attachments, logger)
		if err != nil {
			if errors.Is(err, context.Canceled) {
				break
			}
			logger.Error("no session to run", "error", err)
			return 1
		}
		client, err := wsclient.New(wsclient.Config{
			SessionURL:   session.url,
			Authorize:    session.authorize,
			AgentVersion: version,
			PingInterval: pingInterval,
			Logger:       logger,
		}, taskRunner)
		if err != nil {
			logger.Error("failed to initialize wsclient", "error", err)
			return 1
		}
		taskRunner.SetSender(client)
		logger.Info("connecting", "sessionUrl", session.url, "source", session.source)

		err = client.Run(ctx)
		if errors.Is(err, context.Canceled) {
			break
		}
		if errors.Is(err, wsclient.ErrSessionRefused) {
			// ADR 0007: an attachment whose session is refused is dropped.
			logger.Error("the instance refused this node; dropping the attachment",
				"instance", session.instanceURL, "downloaderId", session.downloaderID)
			if err := attachments.Remove(session.downloaderID); err != nil {
				logger.Error("failed to drop the attachment", "error", err)
				return 1
			}
			continue
		}
		logger.Error("wsclient exited with error", "error", err)
		return 1
	}

	logger.Info("airkino-downloader stopped cleanly")
	return 0
}

const (
	defaultStateDir    = "/data/state"
	attachmentPollTime = 2 * time.Second
)

type session struct {
	url          string
	source       string
	instanceURL  string
	downloaderID string
	authorize    func(ctx context.Context) (http.Header, error)
}

// nextSession picks the session to run: the saved attachment, else it waits
// until `airkino-downloader join` saves one. This version serves one attachment.
func nextSession(ctx context.Context, key *node.Key, attachments *node.Attachments, logger *slog.Logger) (*session, error) {
	waiting := false
	for {
		items, err := attachments.List()
		if err != nil {
			return nil, err
		}
		if len(items) > 0 {
			if len(items) > 1 {
				logger.Warn("this node serves one attachment; the others wait", "attachments", len(items))
			}
			return attachmentSession(key, items[0]), nil
		}
		if !waiting {
			logger.Info("not joined to any instance yet; waiting for `airkino-downloader join` or AIRKINO_JOIN")
			waiting = true
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(attachmentPollTime):
		}
	}
}

func attachmentSession(key *node.Key, attachment node.Attachment) *session {
	return &session{
		url:          attachment.SessionURL,
		source:       attachment.Source,
		instanceURL:  attachment.InstanceURL,
		downloaderID: attachment.DownloaderID,
		authorize: func(context.Context) (http.Header, error) {
			proof, err := key.Proof(http.MethodGet, attachment.SessionURL, time.Now())
			if err != nil {
				return nil, err
			}
			header := http.Header{}
			header.Set("DPoP", proof)
			return header, nil
		},
	}
}

// migrateLegacyAgent exchanges the agent token of an agent configured before
// node keys for this node's key, once: with an attachment for the token's
// instance it does nothing, and AGENT_TOKEN is no longer used.
func migrateLegacyAgent(ctx context.Context, key *node.Key, attachments *node.Attachments, legacy *node.LegacyAgent, logger *slog.Logger) error {
	if legacy == nil {
		return nil
	}
	if _, ok, err := attachments.ForInstance(legacy.InstanceURL); err != nil {
		return err
	} else if ok {
		logger.Info("already moved to this node's key; AGENT_TOKEN is no longer used and can be removed", "instance", legacy.InstanceURL)
		return nil
	}
	attachment, err := node.ExchangeAgentToken(ctx, nil, key, *legacy, nodeInfo(), time.Now())
	var refused *node.JoinError
	if errors.As(err, &refused) && refused.Status == http.StatusUnauthorized {
		return fmt.Errorf("%w; if this node already exchanged the token, its state was lost: keep STATE_DIR on a mounted volume and join with a join code", err)
	}
	if err != nil {
		return err
	}
	if err := attachments.Save(attachment); err != nil {
		return err
	}
	logger.Info("moved the agent token to this node's key; AGENT_TOKEN is no longer used and can be removed",
		"instance", attachment.InstanceURL, "downloaderId", attachment.DownloaderID, "node", key.Thumbprint())
	return nil
}

// joinFromEnv joins each AIRKINO_JOIN token whose instance has no attachment
// yet. A token that fails is logged; the node runs on with what it has.
func joinFromEnv(ctx context.Context, key *node.Key, attachments *node.Attachments, raw string, logger *slog.Logger) {
	for _, token := range strings.Split(raw, ",") {
		if strings.TrimSpace(token) == "" {
			continue
		}
		instanceURL, joinCode, err := node.ParseJoinToken(token)
		if err != nil {
			logger.Error("invalid AIRKINO_JOIN token", "error", err)
			continue
		}
		if _, ok, err := attachments.ForInstance(instanceURL); err != nil {
			logger.Error("failed to read attachments", "error", err)
			continue
		} else if ok {
			logger.Info("already joined; skipping its AIRKINO_JOIN token", "instance", instanceURL)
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

// nodeInfo names the node by its host name, which `docker run --hostname` sets.
func nodeInfo() node.NodeInfo {
	name, _ := os.Hostname()
	return node.NodeInfo{NodeName: name, AgentVersion: version, Platform: runtime.GOOS + "/" + runtime.GOARCH}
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
