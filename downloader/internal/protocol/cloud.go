package protocol

// Frames of the node ↔ hosted-download channel (ADR 0008, Contract 3, as
// ADR 0014 amends it).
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

// States of a task in a usage.report. A paused task frees its place.
const (
	TaskStateRunning = "running"
	TaskStatePaused  = "paused"
)

// Reasons of a task.released the node itself gives; a refused claim passes on
// the instance's reason.
const (
	ReleasedUnknownAttachment   = "unknown_attachment"
	ReleasedInstanceUnreachable = "instance_unreachable"
	ReleasedClaimTimeout        = "claim_timeout"
	ReleasedRefused             = "refused"
)

// CloudAttachment is an attachment the hosted-download service made, as
// node.hello lists it.
type CloudAttachment struct {
	AttachmentID string `json:"attachmentId"`
	InstanceURL  string `json:"instanceUrl"`
	DownloaderID string `json:"downloaderId"`
}

// NodeHello is the node's first frame on the channel.
type NodeHello struct {
	Type              string            `json:"type"`
	NodeKeyThumbprint string            `json:"nodeKeyThumbprint"`
	AgentVersion      string            `json:"agentVersion"`
	Platform          string            `json:"platform"`
	Attachments       []CloudAttachment `json:"attachments"`
}

// CloudWelcome answers node.hello.
type CloudWelcome struct {
	Type       string `json:"type"`
	NodeID     string `json:"nodeId"`
	ServerTime int64  `json:"serverTime"`
}

// JoinRequest asks the node to join an instance with a join code.
type JoinRequest struct {
	Type         string `json:"type"`
	RequestID    string `json:"requestId"`
	AttachmentID string `json:"attachmentId"`
	InstanceURL  string `json:"instanceUrl"`
	JoinURL      string `json:"joinUrl"`
	JoinCode     string `json:"joinCode"`
}

// JoinResult answers a join.request.
type JoinResult struct {
	Type         string `json:"type"`
	RequestID    string `json:"requestId"`
	AttachmentID string `json:"attachmentId"`
	OK           bool   `json:"ok"`
	DownloaderID string `json:"downloaderId,omitempty"`
	Error        string `json:"error,omitempty"`
}

// DetachRequest has the node forget an attachment without telling its instance.
type DetachRequest struct {
	Type         string `json:"type"`
	AttachmentID string `json:"attachmentId"`
}

// AttachmentRevoked reports that the instance refused the attachment's session.
type AttachmentRevoked struct {
	Type         string `json:"type"`
	AttachmentID string `json:"attachmentId"`
	Status       int    `json:"status"`
}

// UsageReport carries a task's cumulative byte counters.
type UsageReport struct {
	Type            string `json:"type"`
	AttachmentID    string `json:"attachmentId"`
	DownloadID      string `json:"downloadId"`
	DownloadedBytes int64  `json:"downloadedBytes"`
	UploadedBytes   int64  `json:"uploadedBytes"`
	TotalBytes      int64  `json:"totalBytes,omitempty"`
	// State is running or paused.
	State string `json:"state"`
	Final bool   `json:"final"`
}

// TaskStart has the node claim a hosted task from the attachment's instance,
// continuing it from its kept data when Resume is set.
type TaskStart struct {
	Type         string `json:"type"`
	AttachmentID string `json:"attachmentId"`
	DownloadID   string `json:"downloadId"`
	Resume       bool   `json:"resume"`
}

// TaskReleased tells the service that a task it started did not run.
type TaskReleased struct {
	Type         string `json:"type"`
	AttachmentID string `json:"attachmentId"`
	DownloadID   string `json:"downloadId"`
	Reason       string `json:"reason"`
}

// CloudTaskAbort (type task.abort) has the node stop one task of an attachment.
type CloudTaskAbort struct {
	Type         string `json:"type"`
	AttachmentID string `json:"attachmentId"`
	DownloadID   string `json:"downloadId"`
	Reason       string `json:"reason"`
}
