package main

import (
	"testing"
	"time"

	"github.com/bonaysoft/airkino/downloader/internal/engine"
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
