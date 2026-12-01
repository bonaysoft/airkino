package main

import (
	"context"
	"errors"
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

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	aria2RPCURL := strings.TrimSpace(os.Getenv("ARIA2_RPC_URL"))
	aria2RPCSecret := strings.TrimSpace(os.Getenv("ARIA2_RPC_SECRET"))

	var localAria2 *engine.LocalAria2
	if aria2RPCURL == "" {
		localAria2, err = engine.StartLocalAria2(ctx, engine.LocalAria2Config{
			Binary:      envOrDefault("ARIA2C_BIN", "aria2c"),
			DownloadDir: downloadDir,
			RPCSecret:   aria2RPCSecret,
			Logger:      logger,
		})
		if err != nil {
			logger.Error("failed to start embedded aria2c", "error", err)
			os.Exit(1)
		}
		defer localAria2.Close()
		aria2RPCURL = localAria2.RPCURL
		aria2RPCSecret = localAria2.RPCSecret
	}

	eng, err := engine.New(engine.Config{
		RPCURL:           aria2RPCURL,
		RPCSecret:        aria2RPCSecret,
		ProgressInterval: progressInterval,
	})
	if err != nil {
		logger.Error("failed to initialize aria2 engine", "error", err)
		os.Exit(1)
	}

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
	}, eng, up)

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
	)

	if err := client.Run(ctx); err != nil && !errors.Is(err, context.Canceled) {
		logger.Error("wsclient exited with error", "error", err)
		os.Exit(1)
	}

	taskRunner.Wait()
	logger.Info("airkino-downloader stopped cleanly")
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
