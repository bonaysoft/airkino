package uploader

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/bonaysoft/airkino/downloader/internal/protocol"
)

func TestUploaderConcurrentMultipartWithRenewalAndRetry(t *testing.T) {
	dir := t.TempDir()
	filePath := filepath.Join(dir, "movie.mkv")
	payload := bytes.Repeat([]byte("0123456789abcdef"), 4) // 64 bytes -> 4 parts of 16 bytes
	if err := os.WriteFile(filePath, payload, 0o644); err != nil {
		t.Fatalf("write fixture: %v", err)
	}

	var (
		mu              sync.Mutex
		uploadedParts   = make(map[int][]byte)
		part2Attempts   atomic.Int32
		part3ExpiredHit atomic.Bool
		grantRenewCalls atomic.Int32
		completedBody   protocol.CompletionRequest
	)

	var srv *httptest.Server
	srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		// Create upload session: return initial grants for parts 1..2 only; part 3 and 4 require renewal.
		case r.Method == http.MethodPost && r.URL.Path == "/api/downloads/dl-1/uploads":
			if r.Header.Get("Authorization") != "Bearer tok-1" {
				w.WriteHeader(http.StatusUnauthorized)
				return
			}
			var req protocol.CreateUploadRequest
			if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			w.WriteHeader(http.StatusCreated)
			_ = json.NewEncoder(w).Encode(protocol.UploadSession{
				ID:            "up-1",
				DownloadID:    "dl-1",
				StorageID:     "st-1",
				ObjectKey:     "downloads/dl-1/movie.mkv",
				FileName:      req.FileName,
				TotalBytes:    req.TotalBytes,
				PartSizeBytes: 16,
				PartCount:     4,
				Status:        protocol.UploadStatusOpen,
				Parts: []protocol.UploadPartGrant{
					{PartNumber: 1, URL: srv.URL + "/s3/part/1?v=1", Method: http.MethodPut, ExpiresAt: time.Now().Add(time.Hour).UnixMilli()},
					{PartNumber: 2, URL: srv.URL + "/s3/part/2?v=1", Method: http.MethodPut, ExpiresAt: time.Now().Add(time.Hour).UnixMilli()},
					// Part 3 starts with an already-revoked URL to test 403 -> renew -> retry!
					{PartNumber: 3, URL: srv.URL + "/s3/part/3?v=expired", Method: http.MethodPut, ExpiresAt: time.Now().Add(time.Hour).UnixMilli()},
				},
			})

		case r.Method == http.MethodPost && r.URL.Path == "/api/downloads/dl-1/uploads/up-1/part-grants":
			grantRenewCalls.Add(1)
			var req protocol.PartGrantsRequest
			_ = json.NewDecoder(r.Body).Decode(&req)
			grants := make([]protocol.UploadPartGrant, 0, len(req.PartNumbers))
			for _, pn := range req.PartNumbers {
				grants = append(grants, protocol.UploadPartGrant{
					PartNumber: pn,
					URL:        fmt.Sprintf("%s/s3/part/%d?v=fresh", srv.URL, pn),
					Method:     http.MethodPut,
					ExpiresAt:  time.Now().Add(time.Hour).UnixMilli(),
				})
			}
			w.WriteHeader(http.StatusCreated)
			_ = json.NewEncoder(w).Encode(protocol.PartGrantsResponse{UploadID: "up-1", Grants: grants})

		case r.Method == http.MethodPut && strings.HasPrefix(r.URL.Path, "/s3/part/"):
			partNum, _ := strconv.Atoi(strings.TrimPrefix(r.URL.Path, "/s3/part/"))
			body, _ := io.ReadAll(r.Body)

			// Simulate transient 503 on first attempt of part 2.
			if partNum == 2 && part2Attempts.Add(1) == 1 {
				w.WriteHeader(http.StatusServiceUnavailable)
				return
			}
			// Simulate expired presigned URL on part 3.
			if partNum == 3 && r.URL.Query().Get("v") == "expired" {
				part3ExpiredHit.Store(true)
				w.WriteHeader(http.StatusForbidden)
				return
			}

			mu.Lock()
			uploadedParts[partNum] = body
			mu.Unlock()
			w.Header().Set("ETag", fmt.Sprintf(`"etag-%d"`, partNum))
			w.WriteHeader(http.StatusOK)

		case r.Method == http.MethodPut && r.URL.Path == "/api/downloads/dl-1/uploads/up-1/completion":
			_ = json.NewDecoder(r.Body).Decode(&completedBody)
			w.WriteHeader(http.StatusCreated)
			_ = json.NewEncoder(w).Encode(protocol.UploadSession{
				ID:         "up-1",
				ObjectKey:  "downloads/dl-1/movie.mkv",
				Status:     protocol.UploadStatusCompleted,
				ResultETag: `"complete-64"`,
			})

		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	u := New(Config{
		Concurrency:   3,
		PartSizeBytes: 16,
		MaxRetries:    3,
		RetryBackoff:  time.Millisecond,
		SleepFn:       func(context.Context, time.Duration) error { return nil },
	})

	res, err := u.Upload(context.Background(), UploadRequest{
		UploadBaseURL: srv.URL + "/api/downloads/dl-1/uploads",
		UploadToken:   "tok-1",
		FilePath:      filePath,
		FileName:      "movie.mkv",
		ContentType:   "video/x-matroska",
	})
	if err != nil {
		t.Fatalf("Upload: %v", err)
	}
	if res.Skipped || res.ResultETag != `"complete-64"` {
		t.Fatalf("unexpected result: %+v", res)
	}
	if !part3ExpiredHit.Load() {
		t.Fatal("expected part 3 expired grant path to be exercised")
	}
	if grantRenewCalls.Load() < 2 {
		t.Fatalf("expected part-grants renewal for missing part 4 and expired part 3, got %d calls", grantRenewCalls.Load())
	}
	if len(completedBody.Parts) != 4 {
		t.Fatalf("expected 4 completed parts, got %+v", completedBody.Parts)
	}

	var reassembled []byte
	for i := 1; i <= 4; i++ {
		if completedBody.Parts[i-1].PartNumber != i {
			t.Fatalf("parts not sorted: %+v", completedBody.Parts)
		}
		reassembled = append(reassembled, uploadedParts[i]...)
	}
	if !bytes.Equal(reassembled, payload) {
		t.Fatalf("reassembled payload mismatch")
	}
}

func TestUploaderSingleURLContentRangeMode(t *testing.T) {
	dir := t.TempDir()
	filePath := filepath.Join(dir, "episode.mp4")
	payload := []byte("0123456789abcdefghij") // 20 bytes -> 3 chunks (8, 8, 4)
	if err := os.WriteFile(filePath, payload, 0o644); err != nil {
		t.Fatalf("write fixture: %v", err)
	}

	var receivedRanges []string
	var assembled []byte
	var srv *httptest.Server
	srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/api/downloads/dl-cr/uploads":
			w.WriteHeader(http.StatusCreated)
			_ = json.NewEncoder(w).Encode(protocol.UploadSession{
				ID:            "up-cr",
				DownloadID:    "dl-cr",
				ObjectKey:     "gdrive/episode.mp4",
				TotalBytes:    int64(len(payload)),
				PartSizeBytes: 8,
				PartCount:     3,
				Status:        protocol.UploadStatusOpen,
				UploadMode:    protocol.UploadModeContentRange,
				UploadURL:     srv.URL + "/gdrive/resumable/session-1",
			})
		case r.Method == http.MethodPut && r.URL.Path == "/gdrive/resumable/session-1":
			receivedRanges = append(receivedRanges, r.Header.Get("Content-Range"))
			chunk, _ := io.ReadAll(r.Body)
			assembled = append(assembled, chunk...)
			if len(assembled) < len(payload) {
				w.WriteHeader(http.StatusPermanentRedirect) // 308 Resume Incomplete
				return
			}
			w.Header().Set("ETag", `"gdrive-final"`)
			w.WriteHeader(http.StatusOK)
		case r.Method == http.MethodPut && r.URL.Path == "/api/downloads/dl-cr/uploads/up-cr/completion":
			w.WriteHeader(http.StatusCreated)
			_ = json.NewEncoder(w).Encode(protocol.UploadSession{
				ID:         "up-cr",
				ObjectKey:  "gdrive/episode.mp4",
				Status:     protocol.UploadStatusCompleted,
				ResultETag: `"gdrive-final"`,
			})
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	u := New(Config{PartSizeBytes: 8})
	res, err := u.Upload(context.Background(), UploadRequest{
		UploadBaseURL: srv.URL + "/api/downloads/dl-cr/uploads",
		UploadToken:   "tok-cr",
		FilePath:      filePath,
		FileName:      "episode.mp4",
		ContentType:   "video/mp4",
	})
	if err != nil {
		t.Fatalf("Upload: %v", err)
	}
	if res.ResultETag != `"gdrive-final"` {
		t.Fatalf("unexpected result: %+v", res)
	}
	wantRanges := []string{"bytes 0-7/20", "bytes 8-15/20", "bytes 16-19/20"}
	if strings.Join(receivedRanges, ",") != strings.Join(wantRanges, ",") {
		t.Fatalf("Content-Range headers = %v, want %v", receivedRanges, wantRanges)
	}
	if !bytes.Equal(assembled, payload) {
		t.Fatalf("assembled bytes mismatch: got %q", assembled)
	}
}

func TestUploaderSkipsOnInstantUploadHit(t *testing.T) {
	dir := t.TempDir()
	filePath := filepath.Join(dir, "instant.mkv")
	if err := os.WriteFile(filePath, []byte("instant content"), 0o644); err != nil {
		t.Fatalf("write fixture: %v", err)
	}

	var putOrCompleteCalled atomic.Bool
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost && r.URL.Path == "/api/downloads/dl-instant/uploads" {
			w.WriteHeader(http.StatusOK)
			_ = json.NewEncoder(w).Encode(protocol.UploadSession{
				ID:            "up-instant",
				ObjectKey:     "zpan/instant.mkv",
				Status:        protocol.UploadStatusCompleted,
				InstantUpload: true,
				ResultETag:    `"instant-etag"`,
			})
			return
		}
		putOrCompleteCalled.Store(true)
		w.WriteHeader(http.StatusInternalServerError)
	}))
	defer srv.Close()

	u := New(Config{})
	res, err := u.Upload(context.Background(), UploadRequest{
		UploadBaseURL: srv.URL + "/api/downloads/dl-instant/uploads",
		UploadToken:   "tok-instant",
		FilePath:      filePath,
		FileName:      "instant.mkv",
	})
	if err != nil {
		t.Fatalf("Upload: %v", err)
	}
	if !res.Skipped || res.ResultETag != `"instant-etag"` {
		t.Fatalf("expected skipped instant upload result, got %+v", res)
	}
	if putOrCompleteCalled.Load() {
		t.Fatal("expected no part PUT or completion calls on instant upload hit")
	}
}
