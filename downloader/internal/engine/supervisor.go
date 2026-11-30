package engine

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"log/slog"
	"net"
	"os"
	"os/exec"
	"strconv"
	"time"
)

// LocalAria2Config configures an embedded loopback-only aria2c process.
type LocalAria2Config struct {
	Binary      string
	DownloadDir string
	RPCPort     int
	RPCSecret   string
	Logger      *slog.Logger
}

// LocalAria2 manages a child aria2c process bound strictly to 127.0.0.1.
type LocalAria2 struct {
	RPCURL    string
	RPCSecret string
	cmd       *exec.Cmd
	done      chan struct{}
}

// StartLocalAria2 spawns an aria2c daemon listening only on loopback (never externally exposed).
func StartLocalAria2(ctx context.Context, cfg LocalAria2Config) (*LocalAria2, error) {
	binary := cfg.Binary
	if binary == "" {
		binary = "aria2c"
	}
	if cfg.DownloadDir == "" {
		return nil, fmt.Errorf("DownloadDir is required")
	}
	if err := os.MkdirAll(cfg.DownloadDir, 0o755); err != nil {
		return nil, fmt.Errorf("create download dir: %w", err)
	}

	port := cfg.RPCPort
	if port <= 0 {
		var err error
		port, err = pickFreeLoopbackPort()
		if err != nil {
			return nil, fmt.Errorf("pick loopback port for aria2c: %w", err)
		}
	}

	secret := cfg.RPCSecret
	if secret == "" {
		var buf [16]byte
		if _, err := rand.Read(buf[:]); err != nil {
			return nil, fmt.Errorf("generate aria2 rpc secret: %w", err)
		}
		secret = hex.EncodeToString(buf[:])
	}

	args := []string{
		"--enable-rpc=true",
		"--rpc-listen-all=false",
		"--rpc-listen-port=" + strconv.Itoa(port),
		"--rpc-secret=" + secret,
		"--dir=" + cfg.DownloadDir,
		"--seed-time=0",
		"--follow-torrent=true",
		"--allow-overwrite=true",
		"--auto-file-renaming=false",
		"--continue=true",
		"--max-connection-per-server=8",
		"--split=8",
		"--console-log-level=warn",
		"--summary-interval=0",
	}

	cmd := exec.Command(binary, args...)
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	if err := cmd.Start(); err != nil {
		return nil, fmt.Errorf("start aria2c: %w", err)
	}

	proc := &LocalAria2{
		RPCURL:    fmt.Sprintf("http://127.0.0.1:%d/jsonrpc", port),
		RPCSecret: secret,
		cmd:       cmd,
		done:      make(chan struct{}),
	}
	go func() {
		_ = cmd.Wait()
		close(proc.done)
	}()

	probe, err := New(Config{
		RPCURL:    proc.RPCURL,
		RPCSecret: proc.RPCSecret,
	})
	if err != nil {
		proc.Close()
		return nil, err
	}

	readyCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	for {
		if version, err := probe.GetVersion(readyCtx); err == nil {
			if cfg.Logger != nil {
				cfg.Logger.Info("local aria2c ready", "version", version, "rpcUrl", proc.RPCURL)
			}
			return proc, nil
		}
		select {
		case <-proc.done:
			return nil, fmt.Errorf("aria2c exited before becoming ready")
		case <-readyCtx.Done():
			proc.Close()
			return nil, fmt.Errorf("timed out waiting for aria2c RPC: %w", readyCtx.Err())
		case <-time.After(100 * time.Millisecond):
		}
	}
}

// Close terminates the embedded aria2c process.
func (l *LocalAria2) Close() {
	if l == nil || l.cmd == nil || l.cmd.Process == nil {
		return
	}
	_ = l.cmd.Process.Signal(os.Interrupt)
	select {
	case <-l.done:
	case <-time.After(5 * time.Second):
		_ = l.cmd.Process.Kill()
		<-l.done
	}
}

func pickFreeLoopbackPort() (int, error) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return 0, err
	}
	defer ln.Close()
	return ln.Addr().(*net.TCPAddr).Port, nil
}
