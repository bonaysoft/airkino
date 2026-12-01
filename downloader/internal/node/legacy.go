package node

import (
	"errors"
	"fmt"
	"net/url"
	"strings"

	"github.com/bonaysoft/airkino/downloader/internal/protocol"
)

// LegacyAgent is an agent configured before node keys, by UPSTREAM_URL,
// AGENT_TOKEN and DOWNLOADER_ID. A node reads it only to exchange the token
// for its key once (ADR 0007, Contract 2).
type LegacyAgent struct {
	InstanceURL  string
	DownloaderID string
	Token        string
}

// ParseLegacyAgent reads the legacy settings; nil when neither UPSTREAM_URL
// nor AGENT_TOKEN is set. UPSTREAM_URL is the session URL, or the instance URL
// with DOWNLOADER_ID.
func ParseLegacyAgent(upstreamURL, agentToken, downloaderID string) (*LegacyAgent, error) {
	upstreamURL = strings.TrimSpace(upstreamURL)
	agentToken = strings.TrimSpace(agentToken)
	if upstreamURL == "" && agentToken == "" {
		return nil, nil
	}
	if agentToken == "" {
		return nil, errors.New("AGENT_TOKEN is required with UPSTREAM_URL")
	}
	sessionURL, err := protocol.ResolveSessionURL(upstreamURL, downloaderID)
	if err != nil {
		return nil, err
	}
	u, err := url.Parse(sessionURL)
	if err != nil {
		return nil, err
	}
	prefix, rest, found := strings.Cut(u.Path, "/api/downloaders/")
	id, err := url.PathUnescape(strings.TrimSuffix(rest, "/session"))
	if !found || err != nil || id == "" || strings.Contains(id, "/") {
		return nil, fmt.Errorf("UPSTREAM_URL %q does not name a downloader session", upstreamURL)
	}
	scheme := "https"
	if u.Scheme == "ws" {
		scheme = "http"
	}
	return &LegacyAgent{InstanceURL: scheme + "://" + u.Host + prefix, DownloaderID: id, Token: agentToken}, nil
}
