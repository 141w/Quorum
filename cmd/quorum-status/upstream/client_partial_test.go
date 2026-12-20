package upstream

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestFetchSnapshotAllowsOptionalGroupFailure(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v1/agents":
			fmt.Fprint(w, `{"agents":[{"id":"a","runtime":"codex"}]}`)
		case "/v1/threads":
			fmt.Fprint(w, `{"threads":[{"id":"t","status":"working"}]}`)
		case "/v1/group/messages":
			http.Error(w, "unavailable", http.StatusServiceUnavailable)
		case "/v1/quorum/status":
			fmt.Fprint(w, `{"enabled":true,"running":true}`)
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()
	client := NewClient(func() (string, string, int64, error) { return server.URL, "", 0, nil })
	snap, err := client.FetchSnapshot(context.Background())
	if err != nil {
		t.Fatalf("optional group failure must not discard required status: %v", err)
	}
	if len(snap.Agents) != 1 || len(snap.Threads) != 1 || !snap.Quorum.Running || len(snap.Group) != 0 {
		t.Fatalf("unexpected degraded snapshot: %+v", snap)
	}
}

func TestFetchSnapshotStillRejectsRequiredEndpointFailure(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v1/agents":
			fmt.Fprint(w, `{"agents":[]}`)
		case "/v1/threads":
			http.Error(w, "unavailable", http.StatusServiceUnavailable)
		case "/v1/group/messages":
			fmt.Fprint(w, `{"group_messages":[]}`)
		case "/v1/quorum/status":
			fmt.Fprint(w, `{}`)
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()
	client := NewClient(func() (string, string, int64, error) { return server.URL, "", 0, nil })
	if _, err := client.FetchSnapshot(context.Background()); err == nil {
		t.Fatal("required endpoint failure must fail the snapshot")
	}
}
