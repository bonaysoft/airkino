package poll

import (
	"context"
	"testing"
	"time"
)

const interval = 5 * time.Millisecond

func Until(ctx context.Context, cond func() bool) bool {
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for !cond() {
		select {
		case <-ctx.Done():
			return cond()
		case <-ticker.C:
		}
	}
	return true
}

func Within(timeout time.Duration, cond func() bool) bool {
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	return Until(ctx, cond)
}

func Require(t testing.TB, timeout time.Duration, what string, cond func() bool) {
	t.Helper()
	if !Within(timeout, cond) {
		t.Fatalf("timed out waiting until %s", what)
	}
}
