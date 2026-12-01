package engine

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"github.com/bonaysoft/airkino/downloader/internal/protocol"
)

const (
	defaultPollInterval     = 1 * time.Second
	defaultProgressInterval = 2 * time.Second
	maxTorrentFetchBytes    = 16 * 1024 * 1024
)

// Config configures the aria2 JSON-RPC engine.
type Config struct {
	RPCURL           string
	RPCSecret        string
	HTTPClient       *http.Client
	PollInterval     time.Duration
	ProgressInterval time.Duration
	NowFn            func() time.Time
}

// DownloadRequest describes a download task submitted to aria2.
type DownloadRequest struct {
	DownloadID string
	SourceType string
	URI        string
	Dir        string
}

// Metadata contains discovered resource metadata from aria2.
type Metadata struct {
	InfoHash   string
	TotalBytes int64
	Name       string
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

// DownloadedFile represents a completed file produced by aria2.
type DownloadedFile struct {
	Path      string
	SizeBytes int64
}

// DownloadResult is returned when aria2 finishes downloading a task.
type DownloadResult struct {
	GID        string
	InfoHash   string
	TotalBytes int64
	Files      []DownloadedFile
}

// Engine executes downloads via aria2c JSON-RPC.
type Engine struct {
	cfg   Config
	http  *http.Client
	nowFn func() time.Time
	rpcID atomic.Uint64
}

// New creates a new aria2c JSON-RPC engine.
func New(cfg Config) (*Engine, error) {
	if strings.TrimSpace(cfg.RPCURL) == "" {
		return nil, errors.New("aria2 RPCURL is required")
	}
	if cfg.PollInterval <= 0 {
		cfg.PollInterval = defaultPollInterval
	}
	if cfg.ProgressInterval <= 0 {
		cfg.ProgressInterval = defaultProgressInterval
	}
	httpClient := cfg.HTTPClient
	if httpClient == nil {
		httpClient = &http.Client{Timeout: 30 * time.Second}
	}
	nowFn := cfg.NowFn
	if nowFn == nil {
		nowFn = time.Now
	}
	return &Engine{
		cfg:   cfg,
		http:  httpClient,
		nowFn: nowFn,
	}, nil
}

// GetVersion queries aria2.getVersion to check RPC readiness.
func (e *Engine) GetVersion(ctx context.Context) (string, error) {
	var resp struct {
		Version string `json:"version"`
	}
	if err := e.call(ctx, "aria2.getVersion", nil, &resp); err != nil {
		return "", err
	}
	return resp.Version, nil
}

// Download submits a Magnet, Torrent URL, or HTTP resource to aria2c and waits for completion.
// If ctx is canceled, the active aria2 GID is force-removed and req.Dir is cleaned up.
func (e *Engine) Download(ctx context.Context, req DownloadRequest, cb Callbacks) (*DownloadResult, error) {
	if strings.TrimSpace(req.URI) == "" {
		return nil, errors.New("download URI is required")
	}
	if strings.TrimSpace(req.Dir) == "" {
		return nil, errors.New("download Dir is required")
	}
	if err := os.MkdirAll(req.Dir, 0o755); err != nil {
		return nil, fmt.Errorf("create task dir: %w", err)
	}

	gid, err := e.submit(ctx, req)
	if err != nil {
		_ = os.RemoveAll(req.Dir)
		return nil, err
	}

	var (
		lastMeta         Metadata
		hasMeta          bool
		lastProgressTime time.Time
	)

	ticker := time.NewTicker(e.cfg.PollInterval)
	defer ticker.Stop()

	for {
		status, err := e.tellStatus(ctx, gid)
		if err != nil {
			if ctx.Err() != nil {
				e.cleanup(gid, req.Dir)
				return nil, ctx.Err()
			}
			return nil, fmt.Errorf("aria2.tellStatus(%s): %w", gid, err)
		}

		// Follow magnet metadata or .torrent download transitions to the real content GID.
		if len(status.FollowedBy) > 0 {
			oldGID := gid
			gid = status.FollowedBy[0]
			_ = e.removeDownloadResult(context.Background(), oldGID)
			continue
		}

		totalBytes := parseInt64(status.TotalLength)
		completedBytes := parseInt64(status.CompletedLength)
		downloadBps := parseInt64(status.DownloadSpeed)
		name := extractTaskName(status)

		meta := Metadata{
			InfoHash:   strings.TrimSpace(status.InfoHash),
			TotalBytes: totalBytes,
			Name:       name,
		}
		if (meta.InfoHash != "" || meta.TotalBytes > 0) && (!hasMeta || meta != lastMeta) {
			hasMeta = true
			lastMeta = meta
			if cb.OnMetadata != nil {
				cb.OnMetadata(meta)
			}
		}

		now := e.nowFn()
		if cb.OnProgress != nil && (lastProgressTime.IsZero() || now.Sub(lastProgressTime) >= e.cfg.ProgressInterval) {
			lastProgressTime = now
			cb.OnProgress(Progress{
				DownloadedBytes: completedBytes,
				TotalBytes:      totalBytes,
				DownloadBps:     downloadBps,
			})
		}

		switch status.Status {
		case "complete":
			if cb.OnProgress != nil {
				cb.OnProgress(Progress{
					DownloadedBytes: max(completedBytes, totalBytes),
					TotalBytes:      totalBytes,
					DownloadBps:     0,
				})
			}
			files := collectFiles(status.Files)
			_ = e.removeDownloadResult(context.Background(), gid)
			return &DownloadResult{
				GID:        gid,
				InfoHash:   meta.InfoHash,
				TotalBytes: totalBytes,
				Files:      files,
			}, nil

		case "error":
			msg := strings.TrimSpace(status.ErrorMessage)
			if msg == "" {
				msg = fmt.Sprintf("aria2 error code %s", status.ErrorCode)
			}
			e.cleanup(gid, req.Dir)
			return nil, fmt.Errorf("aria2 download failed: %s", msg)

		case "removed":
			e.cleanup(gid, req.Dir)
			return nil, context.Canceled
		}

		select {
		case <-ctx.Done():
			e.cleanup(gid, req.Dir)
			return nil, ctx.Err()
		case <-ticker.C:
		}
	}
}

// Cleanup force-removes the aria2 task and removes its temporary directory.
func (e *Engine) Cleanup(gid, taskDir string) {
	e.cleanup(gid, taskDir)
}

func (e *Engine) cleanup(gid, taskDir string) {
	cleanCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if gid != "" {
		_ = e.call(cleanCtx, "aria2.forceRemove", []any{gid}, nil)
		_ = e.removeDownloadResult(cleanCtx, gid)
	}
	if taskDir != "" {
		_ = os.RemoveAll(taskDir)
	}
}

func (e *Engine) removeDownloadResult(ctx context.Context, gid string) error {
	return e.call(ctx, "aria2.removeDownloadResult", []any{gid}, nil)
}

func (e *Engine) submit(ctx context.Context, req DownloadRequest) (string, error) {
	opts := map[string]string{
		"dir": req.Dir,
	}

	if req.SourceType == protocol.SourceTypeTorrentURL && !strings.HasPrefix(strings.ToLower(req.URI), "magnet:") {
		torrentBytes, magnetURI, err := e.fetchTorrentURL(ctx, req.URI)
		if err != nil {
			return "", fmt.Errorf("fetch torrent_url: %w", err)
		}
		if magnetURI != "" {
			var gid string
			if err := e.call(ctx, "aria2.addUri", []any{[]string{magnetURI}, opts}, &gid); err != nil {
				return "", fmt.Errorf("aria2.addUri (magnet redirect): %w", err)
			}
			return gid, nil
		}
		var gid string
		encoded := base64.StdEncoding.EncodeToString(torrentBytes)
		if err := e.call(ctx, "aria2.addTorrent", []any{encoded, []string{}, opts}, &gid); err != nil {
			return "", fmt.Errorf("aria2.addTorrent: %w", err)
		}
		return gid, nil
	}

	var gid string
	if err := e.call(ctx, "aria2.addUri", []any{[]string{req.URI}, opts}, &gid); err != nil {
		return "", fmt.Errorf("aria2.addUri: %w", err)
	}
	return gid, nil
}

func (e *Engine) fetchTorrentURL(ctx context.Context, targetURL string) (torrentBytes []byte, magnetURI string, err error) {
	client := *e.http
	client.CheckRedirect = func(req *http.Request, via []*http.Request) error {
		if strings.HasPrefix(strings.ToLower(req.URL.String()), "magnet:") {
			return http.ErrUseLastResponse
		}
		if len(via) >= 10 {
			return errors.New("stopped after 10 redirects")
		}
		return nil
	}

	httpReq, err := http.NewRequestWithContext(ctx, http.MethodGet, targetURL, nil)
	if err != nil {
		return nil, "", err
	}
	resp, err := client.Do(httpReq)
	if err != nil {
		return nil, "", err
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 300 && resp.StatusCode < 400 {
		loc := resp.Header.Get("Location")
		if strings.HasPrefix(strings.ToLower(loc), "magnet:") {
			return nil, loc, nil
		}
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, "", fmt.Errorf("torrent URL returned HTTP %d", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, maxTorrentFetchBytes+1))
	if err != nil {
		return nil, "", err
	}
	if len(data) > maxTorrentFetchBytes {
		return nil, "", errors.New("torrent file exceeds 16 MiB limit")
	}
	return data, "", nil
}

type aria2Status struct {
	GID             string      `json:"gid"`
	Status          string      `json:"status"`
	TotalLength     string      `json:"totalLength"`
	CompletedLength string      `json:"completedLength"`
	DownloadSpeed   string      `json:"downloadSpeed"`
	InfoHash        string      `json:"infoHash"`
	FollowedBy      []string    `json:"followedBy"`
	ErrorCode       string      `json:"errorCode"`
	ErrorMessage    string      `json:"errorMessage"`
	Files           []aria2File `json:"files"`
	BitTorrent      *struct {
		Info *struct {
			Name string `json:"name"`
		} `json:"info"`
	} `json:"bittorrent"`
}

type aria2File struct {
	Path            string `json:"path"`
	Length          string `json:"length"`
	CompletedLength string `json:"completedLength"`
	Selected        string `json:"selected"`
}

func (e *Engine) tellStatus(ctx context.Context, gid string) (*aria2Status, error) {
	keys := []string{
		"gid",
		"status",
		"totalLength",
		"completedLength",
		"downloadSpeed",
		"infoHash",
		"followedBy",
		"errorCode",
		"errorMessage",
		"files",
		"bittorrent",
	}
	var status aria2Status
	if err := e.call(ctx, "aria2.tellStatus", []any{gid, keys}, &status); err != nil {
		return nil, err
	}
	return &status, nil
}

func (e *Engine) call(ctx context.Context, method string, params []any, out any) error {
	allParams := make([]any, 0, len(params)+1)
	if e.cfg.RPCSecret != "" {
		allParams = append(allParams, "token:"+e.cfg.RPCSecret)
	}
	allParams = append(allParams, params...)

	id := strconv.FormatUint(e.rpcID.Add(1), 10)
	reqBody, err := json.Marshal(map[string]any{
		"jsonrpc": "2.0",
		"id":      id,
		"method":  method,
		"params":  allParams,
	})
	if err != nil {
		return err
	}

	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPost, e.cfg.RPCURL, bytes.NewReader(reqBody))
	if err != nil {
		return err
	}
	httpReq.Header.Set("Content-Type", "application/json")

	resp, err := e.http.Do(httpReq)
	if err != nil {
		return err
	}
	defer resp.Body.Close()

	var rpcResp struct {
		Result json.RawMessage `json:"result"`
		Error  *struct {
			Code    int    `json:"code"`
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&rpcResp); err != nil {
		return fmt.Errorf("decode aria2 response (HTTP %d): %w", resp.StatusCode, err)
	}
	if rpcResp.Error != nil {
		return fmt.Errorf("aria2 RPC %s error %d: %s", method, rpcResp.Error.Code, rpcResp.Error.Message)
	}
	if out != nil && len(rpcResp.Result) > 0 {
		if err := json.Unmarshal(rpcResp.Result, out); err != nil {
			return fmt.Errorf("unmarshal aria2 result for %s: %w", method, err)
		}
	}
	return nil
}

func extractTaskName(status *aria2Status) string {
	if status.BitTorrent != nil && status.BitTorrent.Info != nil && status.BitTorrent.Info.Name != "" {
		return status.BitTorrent.Info.Name
	}
	for _, f := range status.Files {
		if f.Path != "" {
			return filepath.Base(f.Path)
		}
	}
	return ""
}

func collectFiles(files []aria2File) []DownloadedFile {
	out := make([]DownloadedFile, 0, len(files))
	for _, f := range files {
		if f.Path == "" {
			continue
		}
		if f.Selected != "" && f.Selected != "true" {
			continue
		}
		size := parseInt64(f.Length)
		if info, err := os.Stat(f.Path); err == nil {
			size = info.Size()
		}
		out = append(out, DownloadedFile{
			Path:      f.Path,
			SizeBytes: size,
		})
	}
	return out
}

func parseInt64(raw string) int64 {
	v, _ := strconv.ParseInt(strings.TrimSpace(raw), 10, 64)
	return v
}
