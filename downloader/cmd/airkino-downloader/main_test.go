package main

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/bonaysoft/airkino/downloader/internal/engine"
	"github.com/bonaysoft/airkino/downloader/internal/node"
)

func env(values map[string]string) func(string) string {
	return func(key string) string { return values[key] }
}

func TestParseSeedPolicyDefaultsToNoSeeding(t *testing.T) {
	policy, err := parseSeedPolicy(nil, env(nil))
	if err != nil || policy.Enabled() {
		t.Fatalf("policy = %+v err=%v", policy, err)
	}
}

func TestParseSeedPolicyReadsEnvAndFlagsOverrideIt(t *testing.T) {
	vars := env(map[string]string{"AIRKINO_SEED_RATIO": "1.5", "AIRKINO_SEED_TIME": "2h"})
	policy, err := parseSeedPolicy(nil, vars)
	if err != nil || policy != (engine.SeedPolicy{Ratio: 1.5, Time: 2 * time.Hour}) {
		t.Fatalf("from env: %+v err=%v", policy, err)
	}
	policy, err = parseSeedPolicy([]string{"-seed-ratio", "0.5", "-seed-time=30m"}, vars)
	if err != nil || policy != (engine.SeedPolicy{Ratio: 0.5, Time: 30 * time.Minute}) {
		t.Fatalf("flags over env: %+v err=%v", policy, err)
	}
}

func TestParseSeedPolicyRejectsInvalidValues(t *testing.T) {
	for _, tc := range []struct {
		args []string
		vars map[string]string
	}{
		{nil, map[string]string{"AIRKINO_SEED_RATIO": "lots"}},
		{nil, map[string]string{"AIRKINO_SEED_TIME": "forever"}},
		{[]string{"-seed-ratio=-1"}, nil},
		{[]string{"-unknown"}, nil},
	} {
		if _, err := parseSeedPolicy(tc.args, env(tc.vars)); err == nil {
			t.Errorf("args=%v vars=%v: expected an error", tc.args, tc.vars)
		}
	}
}

func TestJoinFromEnvJoinsEachNewInstanceOnce(t *testing.T) {
	joins := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		joins++
		var body struct {
			NodePublicKey node.PublicJWK `json:"nodePublicKey"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		w.WriteHeader(http.StatusCreated)
		_ = json.NewEncoder(w).Encode(map[string]string{
			"downloaderId":      "dl-1",
			"sessionUrl":        "ws://" + r.Host + "/api/downloaders/dl-1/session",
			"nodeKeyThumbprint": thumbprint(body.NodePublicKey),
		})
	}))
	defer srv.Close()

	stateDir := t.TempDir()
	key, err := node.LoadOrCreateKey(stateDir)
	if err != nil {
		t.Fatal(err)
	}
	attachments := node.OpenAttachments(stateDir)
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	tokens := srv.URL + "#akj_one, not-a-token,"
	joinFromEnv(context.Background(), key, attachments, tokens, logger)
	joinFromEnv(context.Background(), key, attachments, tokens, logger)
	if joins != 1 {
		t.Fatalf("joins = %d, want 1 (an instance already joined is skipped)", joins)
	}

	session, err := nextSession(context.Background(), key, attachments, &session{url: "legacy"}, logger)
	if err != nil {
		t.Fatal(err)
	}
	if session.downloaderID != "dl-1" || session.url != "ws://"+strings.TrimPrefix(srv.URL, "http://")+"/api/downloaders/dl-1/session" {
		t.Fatalf("session = %+v, want the saved attachment over the legacy token", session)
	}
	header, err := session.authorize(context.Background())
	if err != nil || header.Get("DPoP") == "" || header.Get("Authorization") != "" {
		t.Fatalf("authorize = %v, %v", header, err)
	}
}

func TestNextSessionFallsBackToTheLegacyTokenAndWaitsWithoutOne(t *testing.T) {
	stateDir := t.TempDir()
	key, _ := node.LoadOrCreateKey(stateDir)
	attachments := node.OpenAttachments(stateDir)
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	legacy := &session{url: "ws://legacy"}
	if got, _ := nextSession(context.Background(), key, attachments, legacy, logger); got != legacy {
		t.Fatalf("session = %+v, want the legacy one", got)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	if _, err := nextSession(ctx, key, attachments, nil, logger); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("nextSession without any session = %v, want to wait until canceled", err)
	}
}

func TestLegacySessionReadsUpstreamURLAndAgentToken(t *testing.T) {
	t.Setenv("UPSTREAM_URL", "")
	t.Setenv("AGENT_TOKEN", "")
	if got, err := legacySession(); got != nil || err != nil {
		t.Fatalf("legacySession without env = %v, %v", got, err)
	}
	t.Setenv("UPSTREAM_URL", "https://airkino.example/api/downloaders/d/session")
	if _, err := legacySession(); err == nil {
		t.Fatal("UPSTREAM_URL without AGENT_TOKEN was accepted")
	}
	t.Setenv("AGENT_TOKEN", "airkino_agt_x")
	got, err := legacySession()
	if err != nil || got.url != "wss://airkino.example/api/downloaders/d/session" {
		t.Fatalf("legacySession = %+v, %v", got, err)
	}
	header, _ := got.authorize(context.Background())
	if header.Get("Authorization") != "Bearer airkino_agt_x" {
		t.Fatalf("authorize = %v", header)
	}
}

func thumbprint(jwk node.PublicJWK) string {
	sum := sha256.Sum256([]byte(`{"crv":"` + jwk.Crv + `","kty":"` + jwk.Kty + `","x":"` + jwk.X + `"}`))
	return base64.RawURLEncoding.EncodeToString(sum[:])
}
