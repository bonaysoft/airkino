package main

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/bonaysoft/airkino/downloader/internal/engine"
	"github.com/bonaysoft/airkino/downloader/internal/node"
	"github.com/bonaysoft/airkino/downloader/internal/sessions"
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

	saved, ok, err := attachments.ForInstance(srv.URL)
	if err != nil || !ok {
		t.Fatalf("attachment = %v, %v", ok, err)
	}
	target := sessions.AttachmentTarget(key, saved)
	if saved.DownloaderID != "dl-1" || target.SessionURL != "ws://"+strings.TrimPrefix(srv.URL, "http://")+"/api/downloaders/dl-1/session" {
		t.Fatalf("session = %+v, want the saved attachment", target)
	}
	header, err := target.Authorize(context.Background())
	if err != nil || header.Get("DPoP") == "" || header.Get("Authorization") != "" {
		t.Fatalf("authorize = %v, %v", header, err)
	}
}

func thumbprint(jwk node.PublicJWK) string {
	sum := sha256.Sum256([]byte(`{"crv":"` + jwk.Crv + `","kty":"` + jwk.Kty + `","x":"` + jwk.X + `"}`))
	return base64.RawURLEncoding.EncodeToString(sum[:])
}
