package uploader

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/bonaysoft/airkino/downloader/internal/protocol"
)

const (
	defaultPartSizeBytes   = 8 * 1024 * 1024
	defaultConcurrency     = 4
	defaultMaxRetries      = 3
	defaultRetryBackoff    = 500 * time.Millisecond
	defaultGrantBufferMs   = 60_000
	defaultMaxGrantBatch   = 50
	defaultProgressCadence = 2 * time.Second
)

// Config configures the concurrent multipart direct uploader.
type Config struct {
	HTTPClient       *http.Client
	Concurrency      int
	PartSizeBytes    int64
	MaxRetries       int
	RetryBackoff     time.Duration
	ProgressInterval time.Duration
	NowFn            func() time.Time
	SleepFn          func(ctx context.Context, d time.Duration) error
}

// UploadRequest describes a single file to upload through Airkino's canonical upload session API.
type UploadRequest struct {
	UploadBaseURL  string
	UploadToken    string
	FilePath       string
	FileName       string
	ContentType    string
	PartSizeBytes  int64
	IdempotencyKey string
	// FileIdx is the file's position in its torrent, reported to Airkino; nil
	// when the file does not come from a torrent.
	FileIdx *int
	// FileCount is how many files the download archives; Airkino completes the
	// download once that many uploads are complete. 0 means one.
	FileCount  int
	OnProgress func(uploadedBytes, totalBytes, uploadBps int64)
}

// UploadResult summarizes a completed or instant-upload-skipped upload session.
type UploadResult struct {
	UploadID   string
	ObjectKey  string
	ResultETag string
	Skipped    bool
	TotalBytes int64
}

// Uploader streams file slices directly to storage using io.SectionReader.
type Uploader struct {
	cfg   Config
	http  *http.Client
	nowFn func() time.Time
	sleep func(ctx context.Context, d time.Duration) error
}

// New creates a new Uploader.
func New(cfg Config) *Uploader {
	if cfg.Concurrency <= 0 {
		cfg.Concurrency = defaultConcurrency
	}
	if cfg.PartSizeBytes <= 0 {
		cfg.PartSizeBytes = defaultPartSizeBytes
	}
	if cfg.MaxRetries <= 0 {
		cfg.MaxRetries = defaultMaxRetries
	}
	if cfg.RetryBackoff <= 0 {
		cfg.RetryBackoff = defaultRetryBackoff
	}
	if cfg.ProgressInterval <= 0 {
		cfg.ProgressInterval = defaultProgressCadence
	}
	httpClient := cfg.HTTPClient
	if httpClient == nil {
		httpClient = &http.Client{Timeout: 5 * time.Minute}
	}
	nowFn := cfg.NowFn
	if nowFn == nil {
		nowFn = time.Now
	}
	sleepFn := cfg.SleepFn
	if sleepFn == nil {
		sleepFn = sleepWithContext
	}
	return &Uploader{
		cfg:   cfg,
		http:  httpClient,
		nowFn: nowFn,
		sleep: sleepFn,
	}
}

// Upload creates an upload session, streams all parts directly to storage, and completes the session.
// If the server indicates an instant-upload hit, part uploads and completion are skipped.
// PreparedUpload is an upload session created for a file whose bytes have
// not been sent yet.
type PreparedUpload struct {
	session    *protocol.UploadSession
	totalBytes int64
	partSize   int64
}

// Upload creates the file's upload session, sends its bytes and completes it.
func (u *Uploader) Upload(ctx context.Context, req UploadRequest) (*UploadResult, error) {
	prepared, err := u.Prepare(ctx, req)
	if err != nil {
		return nil, err
	}
	return u.Transfer(ctx, req, prepared)
}

// Prepare creates the file's upload session without sending its bytes, so a
// download of several files can open every session before any completes.
func (u *Uploader) Prepare(ctx context.Context, req UploadRequest) (*PreparedUpload, error) {
	if strings.TrimSpace(req.UploadBaseURL) == "" {
		return nil, errors.New("UploadBaseURL is required")
	}
	if strings.TrimSpace(req.UploadToken) == "" {
		return nil, errors.New("UploadToken is required")
	}
	info, err := os.Stat(req.FilePath)
	if err != nil {
		return nil, fmt.Errorf("stat upload file: %w", err)
	}
	totalBytes := info.Size()
	if totalBytes <= 0 {
		return nil, fmt.Errorf("upload file %q is empty", req.FilePath)
	}

	partSize := req.PartSizeBytes
	if partSize <= 0 {
		partSize = u.cfg.PartSizeBytes
	}
	if partSize > totalBytes {
		partSize = totalBytes
	}

	idempotencyKey := req.IdempotencyKey
	if idempotencyKey == "" {
		sum := sha256.Sum256([]byte(fmt.Sprintf("%s:%s:%d", req.UploadBaseURL, req.FileName, totalBytes)))
		idempotencyKey = "airkino-" + hex.EncodeToString(sum[:16])
	}

	session, err := u.createSession(ctx, req, totalBytes, partSize, idempotencyKey)
	if err != nil {
		return nil, err
	}
	return &PreparedUpload{session: session, totalBytes: totalBytes, partSize: partSize}, nil
}

// Transfer sends the bytes of a prepared upload and completes its session.
func (u *Uploader) Transfer(ctx context.Context, req UploadRequest, prepared *PreparedUpload) (*UploadResult, error) {
	session, totalBytes, partSize := prepared.session, prepared.totalBytes, prepared.partSize
	file, err := os.Open(req.FilePath)
	if err != nil {
		return nil, fmt.Errorf("open upload file: %w", err)
	}
	defer file.Close()

	// Instant upload hit: skip part uploads and completion.
	if session.IsInstantUpload() {
		if req.OnProgress != nil {
			req.OnProgress(totalBytes, totalBytes, 0)
		}
		return &UploadResult{
			UploadID:   session.ID,
			ObjectKey:  session.ObjectKey,
			ResultETag: session.ResultETag,
			Skipped:    true,
			TotalBytes: totalBytes,
		}, nil
	}

	if session.PartSizeBytes > 0 {
		partSize = session.PartSizeBytes
	}
	partCount := session.PartCount
	if partCount <= 0 {
		partCount = int((totalBytes + partSize - 1) / partSize)
	}

	tracker := newProgressTracker(totalBytes, u.cfg.ProgressInterval, u.nowFn, req.OnProgress)

	var completedParts []protocol.CompletedPart
	if isSingleURLContentRange(session) {
		completedParts, err = u.uploadContentRangeSequential(ctx, file, totalBytes, partSize, partCount, session, tracker)
	} else {
		completedParts, err = u.uploadMultipartConcurrent(ctx, req, file, totalBytes, partSize, partCount, session, tracker)
	}
	if err != nil {
		if ctx.Err() != nil {
			u.cancelSessionBestEffort(req, session.ID)
		}
		return nil, err
	}

	sort.Slice(completedParts, func(i, j int) bool {
		return completedParts[i].PartNumber < completedParts[j].PartNumber
	})

	finalSession, err := u.completeSession(ctx, req, session.ID, completedParts)
	if err != nil {
		return nil, err
	}

	tracker.Finish()
	return &UploadResult{
		UploadID:   finalSession.ID,
		ObjectKey:  finalSession.ObjectKey,
		ResultETag: finalSession.ResultETag,
		Skipped:    false,
		TotalBytes: totalBytes,
	}, nil
}

func isSingleURLContentRange(s *protocol.UploadSession) bool {
	mode := strings.ToLower(strings.TrimSpace(s.UploadMode))
	if mode == protocol.UploadModeContentRange || mode == protocol.UploadModeResumable {
		return s.UploadURL != ""
	}
	return s.UploadURL != "" && len(s.Parts) == 0
}

func (u *Uploader) uploadContentRangeSequential(
	ctx context.Context,
	file *os.File,
	totalBytes int64,
	partSize int64,
	partCount int,
	session *protocol.UploadSession,
	tracker *progressTracker,
) ([]protocol.CompletedPart, error) {
	completed := make([]protocol.CompletedPart, 0, partCount)
	for partNum := 1; partNum <= partCount; partNum++ {
		offset := int64(partNum-1) * partSize
		length := min(partSize, totalBytes-offset)
		contentRange := fmt.Sprintf("bytes %d-%d/%d", offset, offset+length-1, totalBytes)

		grant := protocol.UploadPartGrant{
			PartNumber:   partNum,
			URL:          session.UploadURL,
			Method:       http.MethodPut,
			ContentRange: contentRange,
			Mode:         protocol.UploadModeContentRange,
		}
		etag, err := u.putPartWithRetry(ctx, file, offset, length, totalBytes, grant, nil)
		if err != nil {
			return nil, fmt.Errorf("upload content-range chunk %d/%d: %w", partNum, partCount, err)
		}
		tracker.Add(length)
		completed = append(completed, protocol.CompletedPart{
			PartNumber: partNum,
			ETag:       etag,
		})
	}
	return completed, nil
}

func (u *Uploader) uploadMultipartConcurrent(
	ctx context.Context,
	req UploadRequest,
	file *os.File,
	totalBytes int64,
	partSize int64,
	partCount int,
	session *protocol.UploadSession,
	tracker *progressTracker,
) ([]protocol.CompletedPart, error) {
	cache := newGrantCache(session.Parts, partCount, u.nowFn, func(ctx context.Context, parts []int) ([]protocol.UploadPartGrant, error) {
		return u.fetchPartGrants(ctx, req, session.ID, parts)
	})

	workCtx, cancel := context.WithCancel(ctx)
	defer cancel()

	jobs := make(chan int, partCount)
	for p := 1; p <= partCount; p++ {
		jobs <- p
	}
	close(jobs)

	var (
		mu        sync.Mutex
		completed = make([]protocol.CompletedPart, 0, partCount)
		firstErr  error
		errOnce   sync.Once
	)

	workers := min(u.cfg.Concurrency, partCount)
	var wg sync.WaitGroup
	wg.Add(workers)
	for range workers {
		go func() {
			defer wg.Done()
			for partNum := range jobs {
				if workCtx.Err() != nil {
					return
				}
				offset := int64(partNum-1) * partSize
				length := min(partSize, totalBytes-offset)

				grant, err := cache.Get(workCtx, partNum, false)
				if err != nil {
					errOnce.Do(func() {
						firstErr = fmt.Errorf("get part grant %d: %w", partNum, err)
						cancel()
					})
					return
				}

				etag, err := u.putPartWithRetry(workCtx, file, offset, length, totalBytes, grant, func(rctx context.Context) (protocol.UploadPartGrant, error) {
					return cache.Get(rctx, partNum, true)
				})
				if err != nil {
					errOnce.Do(func() {
						firstErr = fmt.Errorf("upload part %d/%d: %w", partNum, partCount, err)
						cancel()
					})
					return
				}

				tracker.Add(length)
				mu.Lock()
				completed = append(completed, protocol.CompletedPart{
					PartNumber: partNum,
					ETag:       etag,
				})
				mu.Unlock()
			}
		}()
	}
	wg.Wait()

	if firstErr != nil {
		return nil, firstErr
	}
	return completed, nil
}

func (u *Uploader) putPartWithRetry(
	ctx context.Context,
	file *os.File,
	offset int64,
	length int64,
	totalBytes int64,
	grant protocol.UploadPartGrant,
	renewFn func(context.Context) (protocol.UploadPartGrant, error),
) (string, error) {
	currentGrant := grant
	backoff := u.cfg.RetryBackoff

	for attempt := 0; attempt <= u.cfg.MaxRetries; attempt++ {
		if ctx.Err() != nil {
			return "", ctx.Err()
		}

		section := io.NewSectionReader(file, offset, length)
		method := currentGrant.Method
		if method == "" {
			method = http.MethodPut
		}
		httpReq, err := http.NewRequestWithContext(ctx, method, currentGrant.URL, section)
		if err != nil {
			return "", err
		}
		httpReq.ContentLength = length
		httpReq.GetBody = func() (io.ReadCloser, error) {
			return io.NopCloser(io.NewSectionReader(file, offset, length)), nil
		}

		for k, v := range currentGrant.Headers {
			httpReq.Header.Set(k, v)
		}
		if currentGrant.ContentRange != "" {
			httpReq.Header.Set("Content-Range", currentGrant.ContentRange)
		} else if strings.EqualFold(currentGrant.Mode, protocol.UploadModeContentRange) {
			httpReq.Header.Set("Content-Range", fmt.Sprintf("bytes %d-%d/%d", offset, offset+length-1, totalBytes))
		}

		resp, err := u.http.Do(httpReq)
		if err == nil {
			_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 8192))
			resp.Body.Close()

			if resp.StatusCode == http.StatusOK || resp.StatusCode == http.StatusCreated ||
				resp.StatusCode == http.StatusAccepted || resp.StatusCode == http.StatusNoContent ||
				resp.StatusCode == http.StatusPermanentRedirect {
				etag := strings.TrimSpace(resp.Header.Get("ETag"))
				if etag == "" {
					etag = fmt.Sprintf(`"part-%d-%d"`, currentGrant.PartNumber, length)
				}
				return etag, nil
			}

			// Expired presigned URL: renew grant and retry.
			if (resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden) &&
				renewFn != nil && attempt < u.cfg.MaxRetries {
				renewed, rerr := renewFn(ctx)
				if rerr != nil {
					return "", fmt.Errorf("renew expired part %d grant after HTTP %d: %w", currentGrant.PartNumber, resp.StatusCode, rerr)
				}
				currentGrant = renewed
				continue
			}

			// Non-retryable 4xx error.
			if resp.StatusCode >= 400 && resp.StatusCode < 500 &&
				resp.StatusCode != http.StatusRequestTimeout && resp.StatusCode != http.StatusTooManyRequests {
				return "", fmt.Errorf("storage rejected part %d with HTTP %d", currentGrant.PartNumber, resp.StatusCode)
			}
			err = fmt.Errorf("storage returned HTTP %d for part %d", resp.StatusCode, currentGrant.PartNumber)
		}

		if attempt == u.cfg.MaxRetries {
			return "", err
		}
		if sleepErr := u.sleep(ctx, backoff); sleepErr != nil {
			return "", sleepErr
		}
		backoff *= 2
	}
	return "", errors.New("exhausted part upload retries")
}

func (u *Uploader) createSession(
	ctx context.Context,
	req UploadRequest,
	totalBytes int64,
	partSize int64,
	idempotencyKey string,
) (*protocol.UploadSession, error) {
	body, err := json.Marshal(protocol.CreateUploadRequest{
		FileName:      req.FileName,
		ContentType:   req.ContentType,
		TotalBytes:    totalBytes,
		PartSizeBytes: partSize,
		FileIdx:       req.FileIdx,
		FileCount:     req.FileCount,
	})
	if err != nil {
		return nil, err
	}

	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPost, req.UploadBaseURL, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	httpReq.Header.Set("Authorization", "Bearer "+req.UploadToken)
	httpReq.Header.Set("Content-Type", "application/json")
	httpReq.Header.Set("Idempotency-Key", idempotencyKey)

	resp, err := u.http.Do(httpReq)
	if err != nil {
		return nil, fmt.Errorf("create upload session: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusCreated && resp.StatusCode != http.StatusOK {
		return nil, readAPIError("create upload session", resp)
	}
	var session protocol.UploadSession
	if err := json.NewDecoder(resp.Body).Decode(&session); err != nil {
		return nil, fmt.Errorf("decode upload session: %w", err)
	}
	return &session, nil
}

func (u *Uploader) fetchPartGrants(
	ctx context.Context,
	req UploadRequest,
	uploadID string,
	partNumbers []int,
) ([]protocol.UploadPartGrant, error) {
	endpoint := strings.TrimRight(req.UploadBaseURL, "/") + "/" + uploadID + "/part-grants"
	body, err := json.Marshal(protocol.PartGrantsRequest{PartNumbers: partNumbers})
	if err != nil {
		return nil, err
	}

	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	httpReq.Header.Set("Authorization", "Bearer "+req.UploadToken)
	httpReq.Header.Set("Content-Type", "application/json")

	resp, err := u.http.Do(httpReq)
	if err != nil {
		return nil, fmt.Errorf("request part grants: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusCreated && resp.StatusCode != http.StatusOK {
		return nil, readAPIError("request part grants", resp)
	}
	var out protocol.PartGrantsResponse
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		return nil, fmt.Errorf("decode part grants: %w", err)
	}
	return out.Grants, nil
}

func (u *Uploader) completeSession(
	ctx context.Context,
	req UploadRequest,
	uploadID string,
	parts []protocol.CompletedPart,
) (*protocol.UploadSession, error) {
	endpoint := strings.TrimRight(req.UploadBaseURL, "/") + "/" + uploadID + "/completion"
	body, err := json.Marshal(protocol.CompletionRequest{Parts: parts})
	if err != nil {
		return nil, err
	}

	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPut, endpoint, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	httpReq.Header.Set("Authorization", "Bearer "+req.UploadToken)
	httpReq.Header.Set("Content-Type", "application/json")

	resp, err := u.http.Do(httpReq)
	if err != nil {
		return nil, fmt.Errorf("complete upload session: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusCreated && resp.StatusCode != http.StatusOK {
		return nil, readAPIError("complete upload session", resp)
	}
	var session protocol.UploadSession
	if err := json.NewDecoder(resp.Body).Decode(&session); err != nil {
		return nil, fmt.Errorf("decode completed session: %w", err)
	}
	return &session, nil
}

func (u *Uploader) cancelSessionBestEffort(req UploadRequest, uploadID string) {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	endpoint := strings.TrimRight(req.UploadBaseURL, "/") + "/" + uploadID + "/cancellation"
	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPut, endpoint, nil)
	if err != nil {
		return
	}
	httpReq.Header.Set("Authorization", "Bearer "+req.UploadToken)
	resp, err := u.http.Do(httpReq)
	if err != nil {
		return
	}
	resp.Body.Close()
}

func readAPIError(op string, resp *http.Response) error {
	snippet, _ := io.ReadAll(io.LimitReader(resp.Body, 1024))
	return fmt.Errorf("%s failed with HTTP %d: %s", op, resp.StatusCode, strings.TrimSpace(string(snippet)))
}

type grantCache struct {
	mu        sync.Mutex
	grants    map[int]protocol.UploadPartGrant
	partCount int
	nowFn     func() time.Time
	fetchFn   func(ctx context.Context, parts []int) ([]protocol.UploadPartGrant, error)
}

func newGrantCache(
	initial []protocol.UploadPartGrant,
	partCount int,
	nowFn func() time.Time,
	fetchFn func(ctx context.Context, parts []int) ([]protocol.UploadPartGrant, error),
) *grantCache {
	m := make(map[int]protocol.UploadPartGrant, len(initial))
	for _, g := range initial {
		m[g.PartNumber] = g
	}
	return &grantCache{
		grants:    m,
		partCount: partCount,
		nowFn:     nowFn,
		fetchFn:   fetchFn,
	}
}

func (c *grantCache) Get(ctx context.Context, partNumber int, forceRenew bool) (protocol.UploadPartGrant, error) {
	c.mu.Lock()
	defer c.mu.Unlock()

	nowMs := c.nowFn().UnixMilli()
	if !forceRenew {
		if g, ok := c.grants[partNumber]; ok && (g.ExpiresAt == 0 || nowMs+defaultGrantBufferMs < g.ExpiresAt) {
			return g, nil
		}
	}

	// Batch upcoming missing/expired parts up to defaultMaxGrantBatch.
	batch := []int{partNumber}
	if !forceRenew {
		for p := partNumber + 1; p <= c.partCount && len(batch) < defaultMaxGrantBatch; p++ {
			g, ok := c.grants[p]
			if !ok || (g.ExpiresAt > 0 && nowMs+defaultGrantBufferMs >= g.ExpiresAt) {
				batch = append(batch, p)
			}
		}
	}

	fetched, err := c.fetchFn(ctx, batch)
	if err != nil {
		return protocol.UploadPartGrant{}, err
	}
	for _, g := range fetched {
		c.grants[g.PartNumber] = g
	}
	g, ok := c.grants[partNumber]
	if !ok {
		return protocol.UploadPartGrant{}, fmt.Errorf("server did not return grant for part %d", partNumber)
	}
	return g, nil
}

type progressTracker struct {
	totalBytes int64
	interval   time.Duration
	nowFn      func() time.Time
	cb         func(uploadedBytes, totalBytes, uploadBps int64)

	uploaded  atomic.Int64
	mu        sync.Mutex
	lastEmit  time.Time
	lastBytes int64
}

func newProgressTracker(
	totalBytes int64,
	interval time.Duration,
	nowFn func() time.Time,
	cb func(uploadedBytes, totalBytes, uploadBps int64),
) *progressTracker {
	return &progressTracker{
		totalBytes: totalBytes,
		interval:   interval,
		nowFn:      nowFn,
		cb:         cb,
		lastEmit:   nowFn(),
	}
}

func (p *progressTracker) Add(delta int64) {
	if p.cb == nil {
		return
	}
	uploaded := p.uploaded.Add(delta)
	p.mu.Lock()
	defer p.mu.Unlock()
	now := p.nowFn()
	elapsed := now.Sub(p.lastEmit)
	if elapsed < p.interval {
		return
	}
	bps := int64(0)
	if secs := elapsed.Seconds(); secs > 0 {
		bps = int64(float64(uploaded-p.lastBytes) / secs)
	}
	p.lastEmit = now
	p.lastBytes = uploaded
	p.cb(uploaded, p.totalBytes, bps)
}

func (p *progressTracker) Finish() {
	if p.cb == nil {
		return
	}
	p.cb(p.totalBytes, p.totalBytes, 0)
}

func sleepWithContext(ctx context.Context, d time.Duration) error {
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}
