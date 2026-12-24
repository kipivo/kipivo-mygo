package host

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestCloseDuringDeviceCodeRequest(t *testing.T) {
	h := reviewHost(t)
	issuing, release := make(chan struct{}), make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		close(issuing)
		<-release
		io.WriteString(w, `{"device_code":"synthetic","user_code":"ABCDEFG2","expires_in":60,"interval":1}`)
	}))
	defer server.Close()
	h.auth.site = issuer(server.URL)
	visited := false
	h.auth.dialogs.Browse = func(string) error { visited = true; return nil }
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	done := make(chan error, 1)
	go func() { _, err := h.Account(ctx, h.space.version, "begin", "en"); done <- err }()
	select {
	case <-issuing:
	case err := <-done:
		close(release)
		t.Fatalf("login failed before issuing a code: %v", err)
	case <-ctx.Done():
		close(release)
		t.Fatal("no login request")
	}
	closed := make(chan struct{})
	go func() { h.Close(); close(closed) }()
	// Close invalidates in-flight logins before waiting for the workspace.
	for !h.turns.busy() && ctx.Err() == nil {
		time.Sleep(time.Millisecond)
	}
	close(release)
	err := <-done
	<-closed
	if ctx.Err() != nil || err != errGone || visited || h.auth.flow.Load() != nil {
		t.Fatalf("late login survived close: error=%v visited=%t", err, visited)
	}
}
