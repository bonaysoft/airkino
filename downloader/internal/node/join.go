package node

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// NodeInfo describes the node to the instance it joins.
type NodeInfo struct {
	NodeName     string
	AgentVersion string
	Platform     string
}

// JoinError is a join the instance refused, with its RFC 9457 problem.
type JoinError struct {
	Status int
	Type   string
	Detail string
}

func (e *JoinError) Error() string {
	return fmt.Sprintf("join refused (HTTP %d, %s): %s", e.Status, e.Type, e.Detail)
}

// ParseJoinToken splits a join token, `<instanceUrl>#<joinCode>`.
func ParseJoinToken(token string) (instanceURL, joinCode string, err error) {
	token = strings.TrimSpace(token)
	instanceURL, joinCode, found := strings.Cut(token, "#")
	if !found || joinCode == "" {
		return "", "", fmt.Errorf("join token %q is not <instance-url>#<join-code>", redact(token))
	}
	instanceURL, err = normalizeInstanceURL(instanceURL)
	if err != nil {
		return "", "", err
	}
	return instanceURL, joinCode, nil
}

// Join binds the node key to the downloader of a join code (ADR 0007,
// Contract 1) and returns the attachment to save.
func Join(ctx context.Context, client *http.Client, key *Key, instanceURL, joinCode string, info NodeInfo, now time.Time) (Attachment, error) {
	return join(ctx, client, key, instanceURL, "", map[string]any{"joinCode": strings.TrimSpace(joinCode)}, info, now, SourceManual)
}

// JoinCloud joins the instance as the hosted-download service asked
// (ADR 0008, Contract 3): it posts the join code to joinURL and returns an
// attachment with source "cloud" that carries the service's attachment id.
func JoinCloud(ctx context.Context, client *http.Client, key *Key, instanceURL, joinURL, joinCode, attachmentID string, info NodeInfo, now time.Time) (Attachment, error) {
	if strings.TrimSpace(attachmentID) == "" {
		return Attachment{}, errors.New("join request omitted attachmentId")
	}
	endpoint, err := url.Parse(strings.TrimSpace(joinURL))
	if err != nil || endpoint.Host == "" || (endpoint.Scheme != "http" && endpoint.Scheme != "https") {
		return Attachment{}, fmt.Errorf("join URL %q must be an http(s) URL", joinURL)
	}
	attachment, err := join(ctx, client, key, instanceURL, endpoint.String(), map[string]any{"joinCode": strings.TrimSpace(joinCode)}, info, now, SourceCloud)
	if err != nil {
		return Attachment{}, err
	}
	attachment.AttachmentID = attachmentID
	return attachment, nil
}

// ExchangeAgentToken migrates an agent set up before node keys: it binds the
// node key to the downloader of a legacy agent token, which stops working, and
// returns the attachment to save (ADR 0007, migration from agent tokens).
func ExchangeAgentToken(ctx context.Context, client *http.Client, key *Key, agent LegacyAgent, info NodeInfo, now time.Time) (Attachment, error) {
	credentials := map[string]any{"downloaderId": agent.DownloaderID, "agentToken": agent.Token}
	attachment, err := join(ctx, client, key, agent.InstanceURL, "", credentials, info, now, SourceLegacy)
	if err == nil && attachment.DownloaderID != agent.DownloaderID {
		return Attachment{}, errors.New("the instance bound the key to another downloader than the agent token's")
	}
	return attachment, err
}

// join posts the credentials to endpoint, which defaults to the instance's
// /api/downloaders/joins.
func join(ctx context.Context, client *http.Client, key *Key, instanceURL, endpoint string, credentials map[string]any, info NodeInfo, now time.Time, source string) (Attachment, error) {
	instanceURL, err := normalizeInstanceURL(instanceURL)
	if err != nil {
		return Attachment{}, err
	}
	if client == nil {
		client = http.DefaultClient
	}
	if endpoint == "" {
		endpoint = instanceURL + "/api/downloaders/joins"
	}
	proof, err := key.Proof(http.MethodPost, endpoint, now)
	if err != nil {
		return Attachment{}, err
	}
	fields := map[string]any{
		"nodePublicKey": key.PublicJWK(),
		"nodeName":      info.NodeName,
		"agentVersion":  info.AgentVersion,
		"platform":      info.Platform,
	}
	for name, value := range credentials {
		fields[name] = value
	}
	body, err := json.Marshal(fields)
	if err != nil {
		return Attachment{}, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return Attachment{}, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("DPoP", proof)
	resp, err := client.Do(req)
	if err != nil {
		return Attachment{}, fmt.Errorf("join %s: %w", instanceURL, err)
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return Attachment{}, fmt.Errorf("join %s: %w", instanceURL, err)
	}
	if resp.StatusCode != http.StatusCreated {
		var problem struct {
			Type   string `json:"type"`
			Detail string `json:"detail"`
		}
		_ = json.Unmarshal(data, &problem)
		return Attachment{}, &JoinError{Status: resp.StatusCode, Type: problem.Type, Detail: problem.Detail}
	}
	var joined struct {
		DownloaderID      string `json:"downloaderId"`
		SessionURL        string `json:"sessionUrl"`
		NodeKeyThumbprint string `json:"nodeKeyThumbprint"`
	}
	if err := json.Unmarshal(data, &joined); err != nil {
		return Attachment{}, fmt.Errorf("join %s: parse response: %w", instanceURL, err)
	}
	if joined.DownloaderID == "" || joined.SessionURL == "" {
		return Attachment{}, errors.New("join response omitted downloaderId or sessionUrl")
	}
	if joined.NodeKeyThumbprint != key.Thumbprint() {
		return Attachment{}, errors.New("the instance bound a key other than this node's")
	}
	return Attachment{
		InstanceURL:  instanceURL,
		DownloaderID: joined.DownloaderID,
		SessionURL:   joined.SessionURL,
		JoinedAt:     now.UTC(),
		Source:       source,
	}, nil
}

func normalizeInstanceURL(raw string) (string, error) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") {
		return "", fmt.Errorf("instance URL %q must be an http(s) URL", raw)
	}
	return strings.TrimRight(u.Scheme+"://"+u.Host+u.Path, "/"), nil
}

// redact keeps a join code out of logs and errors.
func redact(token string) string {
	if instance, _, found := strings.Cut(token, "#"); found {
		return instance + "#…"
	}
	return "…"
}
