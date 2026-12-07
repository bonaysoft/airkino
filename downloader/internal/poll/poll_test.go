package poll

import (
	"context"
	"sync/atomic"
	"testing"
	"time"
)

func TestWithinReturnsOnceTheConditionHolds(t *testing.T) {
	var calls atomic.Int32
	if !Within(5*time.Second, func() bool { return calls.Add(1) >= 3 }) {
		t.Fatal("Within gave up on a condition that came to hold")
	}
	if got := calls.Load(); got != 3 {
		t.Fatalf("condition checked %d times, want 3", got)
	}
}

func TestWithinGivesUpAtItsDeadline(t *testing.T) {
	if Within(20*time.Millisecond, func() bool { return false }) {
		t.Fatal("Within reported a condition that never held")
	}
}

func TestUntilStopsWhenItsContextIsCanceled(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if Until(ctx, func() bool { return false }) {
		t.Fatal("Until reported a condition that never held")
	}
}
