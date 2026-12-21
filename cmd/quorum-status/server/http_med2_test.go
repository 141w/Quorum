package server

import (
	"net/http"
	"strings"
	"testing"
	"time"
)

type deadlineWriter struct {
	header    http.Header
	body      strings.Builder
	deadlines []time.Time
	flushed   int
}

func (w *deadlineWriter) Header() http.Header {
	if w.header == nil {
		w.header = http.Header{}
	}
	return w.header
}
func (w *deadlineWriter) Write(p []byte) (int, error) { return w.body.Write(p) }
func (w *deadlineWriter) WriteHeader(int)             {}
func (w *deadlineWriter) Flush()                      { w.flushed++ }
func (w *deadlineWriter) SetWriteDeadline(deadline time.Time) error {
	w.deadlines = append(w.deadlines, deadline)
	return nil
}

func TestWriteSSESetsWriteDeadline(t *testing.T) {
	w := &deadlineWriter{}
	if err := writeSSE(w, http.NewResponseController(w), w, ": connected\n\n"); err != nil {
		t.Fatal(err)
	}
	if len(w.deadlines) != 1 || w.flushed != 1 {
		t.Fatalf("expected exactly one deadline and flush, got %+v", w)
	}
	if remaining := time.Until(w.deadlines[0]); remaining <= 0 || remaining > sseWriteTimeout {
		t.Fatalf("unexpected write deadline: %v", w.deadlines[0])
	}
	if !strings.Contains(w.body.String(), "connected") {
		t.Fatalf("missing SSE payload: %q", w.body.String())
	}
}
