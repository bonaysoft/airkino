package protocol

const (
	TypeNodeHello         = "node.hello"
	TypeCloudWelcome      = "cloud.welcome"
	TypeJoinRequest       = "join.request"
	TypeJoinResult        = "join.result"
	TypeDetachRequest     = "detach.request"
	TypeAttachmentRevoked = "attachment.revoked"
	TypeUsageReport       = "usage.report"
	TypeTaskStart         = "task.start"
	TypeTaskReleased      = "task.released"
)

const (
	TaskStateRunning = "running"
	TaskStatePaused  = "paused"
)

const (
	ReleasedUnknownAttachment   = "unknown_attachment"
	ReleasedInstanceUnreachable = "instance_unreachable"
	ReleasedClaimTimeout        = "claim_timeout"
	ReleasedRefused             = "refused"
)

type CloudAttachment struct {
	AttachmentID string `json:"attachmentId"`
	InstanceURL  string `json:"instanceUrl"`
	DownloaderID string `json:"downloaderId"`
}

type CloudActiveTask struct {
	AttachmentID string `json:"attachmentId"`
	DownloadID   string `json:"downloadId"`
}

type NodeHello struct {
	Type              string            `json:"type"`
	NodeKeyThumbprint string            `json:"nodeKeyThumbprint"`
	AgentVersion      string            `json:"agentVersion"`
	Platform          string            `json:"platform"`
	Attachments       []CloudAttachment `json:"attachments"`
	ActiveTasks       []CloudActiveTask `json:"activeTasks"`
}

type CloudWelcome struct {
	Type       string `json:"type"`
	NodeID     string `json:"nodeId"`
	ServerTime int64  `json:"serverTime"`
}

type JoinRequest struct {
	Type         string `json:"type"`
	RequestID    string `json:"requestId"`
	AttachmentID string `json:"attachmentId"`
	InstanceURL  string `json:"instanceUrl"`
	JoinURL      string `json:"joinUrl"`
	JoinCode     string `json:"joinCode"`
}

type JoinResult struct {
	Type         string `json:"type"`
	RequestID    string `json:"requestId"`
	AttachmentID string `json:"attachmentId"`
	OK           bool   `json:"ok"`
	DownloaderID string `json:"downloaderId,omitempty"`
	Error        string `json:"error,omitempty"`
}

type DetachRequest struct {
	Type         string `json:"type"`
	AttachmentID string `json:"attachmentId"`
}

type AttachmentRevoked struct {
	Type         string `json:"type"`
	AttachmentID string `json:"attachmentId"`
	Status       int    `json:"status"`
}

type UsageReport struct {
	Type            string `json:"type"`
	AttachmentID    string `json:"attachmentId"`
	DownloadID      string `json:"downloadId"`
	DownloadedBytes int64  `json:"downloadedBytes"`
	UploadedBytes   int64  `json:"uploadedBytes"`
	TotalBytes      int64  `json:"totalBytes,omitempty"`
	State           string `json:"state"`
	Final           bool   `json:"final"`
}

type TaskStart struct {
	Type         string `json:"type"`
	AttachmentID string `json:"attachmentId"`
	DownloadID   string `json:"downloadId"`
	Resume       bool   `json:"resume"`
}

type TaskReleased struct {
	Type         string `json:"type"`
	AttachmentID string `json:"attachmentId"`
	DownloadID   string `json:"downloadId"`
	Reason       string `json:"reason"`
}

type CloudTaskAbort struct {
	Type         string `json:"type"`
	AttachmentID string `json:"attachmentId"`
	DownloadID   string `json:"downloadId"`
	Reason       string `json:"reason"`
}
