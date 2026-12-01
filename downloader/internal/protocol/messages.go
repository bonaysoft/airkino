package protocol

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"strings"
)

const (
	TypeWorkerHello  = "worker.hello"
	TypeHubWelcome   = "hub.welcome"
	TypeHubError     = "hub.error"
	TypeTaskAssign   = "task.assign"
	TypeTaskMetadata = "task.metadata"
	TypeTaskProgress = "task.progress"
	TypeTaskFailed   = "task.failed"
	TypeTaskCancel   = "task.cancel"
	TypeTaskAbort    = "task.abort"
	TypeStreamWant   = "stream.want"
)

const (
	StageDownloading = "downloading"
	StageUploading   = "uploading"
)

const (
	SourceTypeMagnet     = "magnet"
	SourceTypeTorrentURL = "torrent_url"
	SourceTypeHTTP       = "http"
)

const (
	UploadStatusOpen      = "open"
	UploadStatusCompleted = "completed"
	UploadStatusCanceled  = "canceled"
)

const (
	UploadModeMultipart    = "multipart"
	UploadModeContentRange = "content_range"
	UploadModeResumable    = "resumable"
)

// Envelope extracts the discriminator from any JSON frame.
type Envelope struct {
	Type string `json:"type"`
}

// WorkerHello is sent by the worker immediately after establishing a WebSocket session.
type WorkerHello struct {
	Type         string   `json:"type"`
	AgentVersion string   `json:"agentVersion,omitempty"`
	Capabilities []string `json:"capabilities,omitempty"`
	Platform     string   `json:"platform,omitempty"`
}

// HubWelcome is returned by DownloaderHub in response to worker.hello.
type HubWelcome struct {
	Type         string `json:"type"`
	DownloaderID string `json:"downloaderId"`
	ServerTime   int64  `json:"serverTime"`
}

// HubError is returned by DownloaderHub when a frame cannot be processed.
type HubError struct {
	Type   string `json:"type"`
	Detail string `json:"detail"`
}

// MediaMeta describes optional structured media metadata for Emby/Plex organization.
type MediaMeta struct {
	Type         string `json:"type,omitempty"` // "movie", "tv", "music", "other"
	Title        string `json:"title,omitempty"`
	Year         int    `json:"year,omitempty"`
	Season       int    `json:"season,omitempty"`
	Episode      int    `json:"episode,omitempty"`
	EpisodeTitle string `json:"episodeTitle,omitempty"`
	Artist       string `json:"artist,omitempty"`
	Album        string `json:"album,omitempty"`
}

// TaskResource describes the downloadable source attached to a task.assign frame.
type TaskResource struct {
	SourceType   string     `json:"sourceType"`
	URI          string     `json:"uri"`
	Title        string     `json:"title,omitempty"`
	TargetFolder string     `json:"targetFolder,omitempty"`
	MediaMeta    *MediaMeta `json:"mediaMeta,omitempty"`
}

// TaskAssign is sent by DownloaderHub to dispatch a download job to the worker.
type TaskAssign struct {
	Type          string       `json:"type"`
	DownloadID    string       `json:"downloadId"`
	StorageID     string       `json:"storageId"`
	UploadToken   string       `json:"uploadToken"`
	UploadBaseURL string       `json:"uploadBaseUrl"`
	Resource      TaskResource `json:"resource"`
	MediaMeta     *MediaMeta   `json:"mediaMeta,omitempty"`
	// Stream is set on a task started to be streamed: the agent fetches the
	// file's beginning first.
	Stream   *TaskStream `json:"stream,omitempty"`
	IssuedAt int64       `json:"issuedAt"`
}

// TaskStream names the file a streamed task plays.
type TaskStream struct {
	FileIdx int `json:"fileIdx"`
}

// StreamWant is sent by DownloaderHub when a player waits at a position of a
// file: the agent fetches the pieces from there on first and uploads them.
type StreamWant struct {
	Type       string `json:"type"`
	DownloadID string `json:"downloadId"`
	FileIdx    int    `json:"fileIdx"`
	Offset     int64  `json:"offset"`
	Length     int64  `json:"length"`
}

// EffectiveMediaMeta returns top-level MediaMeta if present, otherwise Resource.MediaMeta.
func (a TaskAssign) EffectiveMediaMeta() *MediaMeta {
	if a.MediaMeta != nil {
		return a.MediaMeta
	}
	return a.Resource.MediaMeta
}

// TaskMetadata reports torrent/file metadata discovered by the download engine.
type TaskMetadata struct {
	Type       string `json:"type"`
	DownloadID string `json:"downloadId"`
	InfoHash   string `json:"infoHash,omitempty"`
	TotalBytes int64  `json:"totalBytes,omitempty"`
	Name       string `json:"name,omitempty"`
	// The torrent's piece layout, which lets Airkino map a player's byte
	// range onto pieces. Absent for a download that is not a torrent.
	PieceLength int64         `json:"pieceLength,omitempty"`
	PieceCount  int           `json:"pieceCount,omitempty"`
	Files       []TorrentFile `json:"files,omitempty"`
}

// TorrentFile is a file of a torrent at its position in the info dictionary
// (padding files included).
type TorrentFile struct {
	Index  int    `json:"index"`
	Path   string `json:"path"`
	Offset int64  `json:"offset"`
	Length int64  `json:"length"`
}

// TaskProgress reports throttled download or upload progress.
type TaskProgress struct {
	Type                 string `json:"type"`
	DownloadID           string `json:"downloadId"`
	Stage                string `json:"stage,omitempty"`
	DownloadedBytes      int64  `json:"downloadedBytes,omitempty"`
	StorageUploadedBytes int64  `json:"storageUploadedBytes,omitempty"`
	TotalBytes           int64  `json:"totalBytes,omitempty"`
	DownloadBps          int64  `json:"downloadBps,omitempty"`
	StorageUploadBps     int64  `json:"storageUploadBps,omitempty"`
}

// TaskFailed reports a terminal task failure to DownloaderHub.
type TaskFailed struct {
	Type       string `json:"type"`
	DownloadID string `json:"downloadId"`
	Error      string `json:"error"`
}

// TaskControl is used for task.cancel and task.abort messages in both directions.
type TaskControl struct {
	Type       string `json:"type"`
	DownloadID string `json:"downloadId"`
	Reason     string `json:"reason,omitempty"`
}

// CreateUploadRequest matches Airkino's strict POST /api/downloads/{downloadId}/uploads schema.
type CreateUploadRequest struct {
	FileName      string `json:"fileName"`
	ContentType   string `json:"contentType,omitempty"`
	TotalBytes    int64  `json:"totalBytes"`
	PartSizeBytes int64  `json:"partSizeBytes,omitempty"`
	// FileIdx is the file's position in its torrent's info dictionary.
	FileIdx *int `json:"fileIdx,omitempty"`
	// FileCount is how many files the download archives (omitted: one).
	FileCount int `json:"fileCount,omitempty"`
}

// UploadPartGrant represents a presigned upload grant for a single part or Content-Range chunk.
type UploadPartGrant struct {
	PartNumber   int               `json:"partNumber"`
	URL          string            `json:"url"`
	Method       string            `json:"method"`
	Headers      map[string]string `json:"headers,omitempty"`
	ContentRange string            `json:"contentRange,omitempty"`
	RangeStart   *int64            `json:"rangeStart,omitempty"`
	RangeEnd     *int64            `json:"rangeEnd,omitempty"`
	Mode         string            `json:"mode,omitempty"`
	ExpiresAt    int64             `json:"expiresAt"`
}

// UploadSession represents the canonical upload session returned by Airkino.
type UploadSession struct {
	ID            string            `json:"id"`
	DownloadID    string            `json:"downloadId"`
	StorageID     string            `json:"storageId"`
	ObjectKey     string            `json:"objectKey"`
	FileName      string            `json:"fileName"`
	ContentType   string            `json:"contentType"`
	TotalBytes    int64             `json:"totalBytes"`
	PartSizeBytes int64             `json:"partSizeBytes"`
	PartCount     int               `json:"partCount"`
	Status        string            `json:"status"`
	ResultETag    string            `json:"resultEtag"`
	InstantUpload bool              `json:"instantUpload,omitempty"`
	Skipped       bool              `json:"skipped,omitempty"`
	UploadMode    string            `json:"uploadMode,omitempty"`
	UploadURL     string            `json:"uploadUrl,omitempty"`
	ExpiresAt     int64             `json:"expiresAt"`
	CompletedAt   *int64            `json:"completedAt"`
	CanceledAt    *int64            `json:"canceledAt"`
	Parts         []UploadPartGrant `json:"parts,omitempty"`
}

// IsInstantUpload reports whether the upload session was already satisfied server-side.
func (s UploadSession) IsInstantUpload() bool {
	return s.InstantUpload || s.Skipped || s.Status == UploadStatusCompleted
}

// PartGrantsRequest requests fresh presigned URLs for the specified 1-based part numbers.
type PartGrantsRequest struct {
	PartNumbers []int `json:"partNumbers"`
}

// PartGrantsResponse is returned by POST .../part-grants.
type PartGrantsResponse struct {
	UploadID string            `json:"uploadId"`
	Grants   []UploadPartGrant `json:"grants"`
}

// CompletedPart records a successfully uploaded part number and its returned ETag.
type CompletedPart struct {
	PartNumber int    `json:"partNumber"`
	ETag       string `json:"etag"`
}

// CompletionRequest is sent to PUT .../completion to finalize a multipart upload.
type CompletionRequest struct {
	Parts []CompletedPart `json:"parts"`
}

// DecodeEnvelope parses the message type discriminator from a raw JSON frame.
func DecodeEnvelope(raw []byte) (string, error) {
	var env Envelope
	if err := json.Unmarshal(raw, &env); err != nil {
		return "", fmt.Errorf("decode envelope: %w", err)
	}
	if env.Type == "" {
		return "", errors.New("missing message type")
	}
	return env.Type, nil
}

// ResolveSessionURL normalizes UPSTREAM_URL (and optional DOWNLOADER_ID) into a ws:// or wss:// session URL.
func ResolveSessionURL(upstreamURL, downloaderID string) (string, error) {
	raw := strings.TrimSpace(upstreamURL)
	if raw == "" {
		return "", errors.New("UPSTREAM_URL is required")
	}
	u, err := url.Parse(raw)
	if err != nil {
		return "", fmt.Errorf("invalid UPSTREAM_URL: %w", err)
	}
	if u.Host == "" {
		return "", fmt.Errorf("UPSTREAM_URL must include a host: %q", raw)
	}
	switch strings.ToLower(u.Scheme) {
	case "https", "wss":
		u.Scheme = "wss"
	case "http", "ws":
		u.Scheme = "ws"
	default:
		return "", fmt.Errorf("unsupported UPSTREAM_URL scheme %q", u.Scheme)
	}

	trimmedPath := strings.TrimRight(u.Path, "/")
	if strings.HasSuffix(trimmedPath, "/session") && strings.Contains(trimmedPath, "/api/downloaders/") {
		u.Path = trimmedPath
		return u.String(), nil
	}

	id := strings.TrimSpace(downloaderID)
	if id == "" {
		return "", errors.New("DOWNLOADER_ID is required when UPSTREAM_URL is not a full /api/downloaders/{id}/session URL")
	}
	u.Path = trimmedPath + "/api/downloaders/" + url.PathEscape(id) + "/session"
	return u.String(), nil
}

// StreamPieceURL is where a verified piece of the task's torrent is uploaded
// for streaming: next to the task's upload session collection.
func StreamPieceURL(uploadBaseURL string, piece int) (string, error) {
	base := strings.TrimRight(uploadBaseURL, "/")
	if !strings.HasSuffix(base, "/uploads") {
		return "", fmt.Errorf("upload base URL %q does not end in /uploads", uploadBaseURL)
	}
	return fmt.Sprintf("%s/stream-pieces/%d", strings.TrimSuffix(base, "/uploads"), piece), nil
}

// ResolveUploadBaseURL returns the upload session collection URL for a task assignment.
func ResolveUploadBaseURL(assign TaskAssign, upstreamURL string) (string, error) {
	if base := strings.TrimRight(strings.TrimSpace(assign.UploadBaseURL), "/"); base != "" {
		return base, nil
	}
	u, err := url.Parse(strings.TrimSpace(upstreamURL))
	if err != nil || u.Host == "" {
		return "", fmt.Errorf("cannot derive uploadBaseUrl from UPSTREAM_URL %q", upstreamURL)
	}
	scheme := "https"
	if strings.EqualFold(u.Scheme, "http") || strings.EqualFold(u.Scheme, "ws") {
		scheme = "http"
	}
	return fmt.Sprintf("%s://%s/api/downloads/%s/uploads", scheme, u.Host, url.PathEscape(assign.DownloadID)), nil
}
