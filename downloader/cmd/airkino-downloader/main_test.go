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

	session, err := nextSession(context.Background(), key, attachments, logger)
	if err != nil {
		t.Fatal(err)
	}
	if session.downloaderID != "dl-1" || session.url != "ws://"+strings.TrimPrefix(srv.URL, "http://")+"/api/downloaders/dl-1/session" {
		t.Fatalf("session = %+v, want the saved attachment", session)
	}
	header, err := session.authorize(context.Background())
	if err != nil || header.Get("DPoP") == "" || header.Get("Authorization") != "" {
		t.Fatalf("authorize = %v, %v", header, err)
	}
}

func TestNextSessionWaitsWithoutAnAttachment(t *testing.T) {
	stateDir := t.TempDir()
	key, _ := node.LoadOrCreateKey(stateDir)
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	if _, err := nextSession(ctx, key, node.OpenAttachments(stateDir), logger); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("nextSession without any attachment = %v, want to wait until canceled", err)
	}
}

// [spec: nodes/legacy-agent-migration] An agent started with UPSTREAM_URL and
// AGENT_TOKEN exchanges the token for its key once and then connects with the key.
func TestMigrateLegacyAgentExchangesTheTokenForTheKeyOnce(t *testing.T) {
	exchanges := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		if r.Method != http.MethodPost || r.URL.Path != "/api/downloaders/joins" || r.Header.Get("DPoP") == "" ||
			r.Header.Get("Authorization") != "" || body["downloaderId"] != "dl-1" || body["agentToken"] != "airkino_agt_x" ||
			body["joinCode"] != nil {
			t.Errorf("unexpected exchange request %s %s %v", r.Method, r.URL.Path, body)
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		exchanges++
		raw, _ := json.Marshal(body["nodePublicKey"])
		var jwk node.PublicJWK
		_ = json.Unmarshal(raw, &jwk)
		w.WriteHeader(http.StatusCreated)
		_ = json.NewEncoder(w).Encode(map[string]string{
			"downloaderId":      "dl-1",
			"sessionUrl":        "ws://" + r.Host + "/api/downloaders/dl-1/session",
			"nodeKeyThumbprint": thumbprint(jwk),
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
	legacy, err := node.ParseLegacyAgent(srv.URL, "airkino_agt_x", "dl-1")
	if err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if err := migrateLegacyAgent(context.Background(), key, attachments, legacy, logger); err != nil {
			t.Fatal(err)
		}
	}
	if exchanges != 1 {
		t.Fatalf("exchanges = %d, want 1 (a node with an attachment ignores AGENT_TOKEN)", exchanges)
	}
	saved, ok, err := attachments.ForInstance(srv.URL)
	if err != nil || !ok || saved.Source != node.SourceLegacy || saved.DownloaderID != "dl-1" {
		t.Fatalf("attachment = %+v ok=%v err=%v, want a legacy attachment for dl-1", saved, ok, err)
	}

	session, err := nextSession(context.Background(), key, attachments, logger)
	if err != nil {
		t.Fatal(err)
	}
	header, err := session.authorize(context.Background())
	if err != nil || header.Get("DPoP") == "" || header.Get("Authorization") != "" {
		t.Fatalf("session %s authorize = %v, %v; want a key proof and no agent token", session.url, header, err)
	}
}

func TestMigrateLegacyAgentStopsWhenTheTokenIsRefused(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/problem+json")
		w.WriteHeader(http.StatusUnauthorized)
		_ = json.NewEncoder(w).Encode(map[string]string{"type": "https://airkino.test/problems/invalid-agent-token"})
	}))
	defer srv.Close()

	stateDir := t.TempDir()
	key, _ := node.LoadOrCreateKey(stateDir)
	attachments := node.OpenAttachments(stateDir)
	legacy, _ := node.ParseLegacyAgent(srv.URL+"/api/downloaders/dl-1/session", "airkino_agt_spent", "")
	err := migrateLegacyAgent(context.Background(), key, attachments, legacy, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err == nil || !strings.Contains(err.Error(), "join with a join code") || strings.Contains(err.Error(), "airkino_agt_spent") {
		t.Fatalf("err = %v, want a refusal that points to join codes without the token", err)
	}
	if items, _ := attachments.List(); len(items) != 0 {
		t.Fatalf("attachments = %+v, want none", items)
	}
	if err := migrateLegacyAgent(context.Background(), key, attachments, nil, nil); err != nil {
		t.Fatalf("no legacy settings: %v", err)
	}
}

func thumbprint(jwk node.PublicJWK) string {
	sum := sha256.Sum256([]byte(`{"crv":"` + jwk.Crv + `","kty":"` + jwk.Kty + `","x":"` + jwk.X + `"}`))
	return base64.RawURLEncoding.EncodeToString(sum[:])
}
