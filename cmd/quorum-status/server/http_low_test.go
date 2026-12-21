package server

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"quorum-status/status"
)

func newAuthTestServer(token string) http.Handler {
	return New(status.NewEngine(), func() string { return token }, "test", "127.0.0.1:0").Handler()
}

func authRequest(t *testing.T, handler http.Handler, header string) int {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, "/v1/status/snapshot", nil)
	if header != "" {
		req.Header.Set("Authorization", header)
	}
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	return rec.Code
}

// RFC 7235：认证方案名大小写不敏感，`bearer` / `BEARER` 与 `Bearer` 等价。
func TestAuthSchemeIsCaseInsensitive(t *testing.T) {
	handler := newAuthTestServer("secret-token")
	for _, header := range []string{
		"Bearer secret-token",
		"bearer secret-token",
		"BEARER secret-token",
		"bEaReR   secret-token  ",
	} {
		if code := authRequest(t, handler, header); code != http.StatusOK {
			t.Fatalf("authorization %q must be accepted, got %d", header, code)
		}
	}
}

func TestAuthRejectsWrongSchemeAndToken(t *testing.T) {
	handler := newAuthTestServer("secret-token")
	for _, header := range []string{
		"",
		"secret-token",
		"Bearer",
		"Bearer ",
		"Bearer wrong-token",
		"Basic secret-token",
		"Bearer-secret-token",
	} {
		if code := authRequest(t, handler, header); code != http.StatusUnauthorized {
			t.Fatalf("authorization %q must be rejected, got %d", header, code)
		}
	}
}
