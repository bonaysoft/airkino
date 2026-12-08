package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const repositoryRoot = "../../.."

func releasedVersion(t *testing.T) string {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join(repositoryRoot, "package.json"))
	if err != nil {
		t.Fatalf("read package.json: %v", err)
	}
	var pkg struct {
		Version string `json:"version"`
	}
	if err := json.Unmarshal(raw, &pkg); err != nil {
		t.Fatalf("parse package.json: %v", err)
	}
	return pkg.Version
}

func TestVersionMatchesPackageJSON(t *testing.T) {
	want := releasedVersion(t)
	if version != want {
		t.Fatalf("version = %q but package.json says %q: release-please bumps downloader/cmd/downloader/version.json and package.json together, so a difference means one of them was edited by hand", version, want)
	}
}

func TestVersionIsBumpedByReleasePlease(t *testing.T) {
	config, err := os.ReadFile(filepath.Join(repositoryRoot, "release-please-config.json"))
	if err != nil {
		t.Fatalf("read release-please-config.json: %v", err)
	}
	if !strings.Contains(string(config), "downloader/cmd/downloader/version.json") {
		t.Fatalf("release-please-config.json lists no extra-file for downloader/cmd/downloader/version.json, so a release leaves the downloader on its old version")
	}
}
