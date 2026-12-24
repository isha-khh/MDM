package controller

import (
	"context"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"

	"github.com/anthropics/mdm-server/internal/config"
	"github.com/anthropics/mdm-server/internal/domain"
	"github.com/anthropics/mdm-server/internal/port"
)

func TestSafeReturnPath(t *testing.T) {
	for in, want := range map[string]string{
		"/asset/list?tab=2":    "/asset/list?tab=2",
		"/m/rentals":           "/m/rentals",
		"":                     "/dashboard",
		"/":                    "/dashboard",
		"/login":               "/dashboard",
		"/logged-out":          "/dashboard",
		"/api/logout":          "/dashboard",
		"https://evil.example": "/dashboard",
		"//evil.example":       "/dashboard",
		"/\\evil.example":      "/dashboard",
		"/\t/evil.example":     "/dashboard",
	} {
		if got := safeReturnPath(in); got != want {
			t.Errorf("safeReturnPath(%q) = %q, want %q", in, got, want)
		}
	}
}

type ssoUserRepo struct {
	port.UserRepository
	active bool
}

func (r ssoUserRepo) GetBySSOSub(context.Context, string) (*domain.User, error) {
	return &domain.User{ID: "u1", Username: "wang", IsActive: r.active}, nil
}

func fakeIdP(t *testing.T) *httptest.Server {
	var srv *httptest.Server
	srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/.well-known/openid-configuration":
			writeJSON(w, map[string]string{
				"authorization_endpoint": srv.URL + "/auth",
				"token_endpoint":         srv.URL + "/token",
				"userinfo_endpoint":      srv.URL + "/userinfo",
			})
		case "/token":
			writeJSON(w, map[string]string{"access_token": "at", "id_token": "idt"})
		case "/userinfo":
			writeJSON(w, map[string]string{"sub": "s1", "email": "wang@example.com"})
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(srv.Close)
	return srv
}

// signIn runs start + callback and returns the callback response.
func signIn(t *testing.T, c *SSOController, returnPath string) *http.Response {
	t.Helper()
	start := httptest.NewRecorder()
	c.handleStart(start, httptest.NewRequest(http.MethodGet, "/api/auth/sso?return="+url.QueryEscape(returnPath), nil))
	loc, err := url.Parse(start.Header().Get("Location"))
	if err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodGet, "/api/auth/sso/callback?code=abc&state="+loc.Query().Get("state"), nil)
	for _, cookie := range start.Result().Cookies() {
		req.AddCookie(cookie)
	}
	rec := httptest.NewRecorder()
	c.handleCallback(rec, req)
	return rec.Result()
}

func newSSOTestController(idpURL string, active, autoLogin bool) *SSOController {
	return NewSSOController(&config.Config{
		OIDCEnabled: true, OIDCIssuerURL: idpURL, OIDCClientID: "mdm",
		OIDCRedirectURL: "https://mdm.example.com/api/auth/sso/callback",
		OIDCAutoLogin:   autoLogin, JWTSecret: "test",
	}, ssoUserRepo{active: active}, nil, nil)
}

func TestSSOReturnsToRequestedPage(t *testing.T) {
	c := newSSOTestController(fakeIdP(t).URL, true, true)
	res := signIn(t, c, "/asset/list?tab=2")
	if got := res.Header.Get("Location"); got != "/asset/list?tab=2" {
		t.Errorf("Location = %q", got)
	}
}

// Redirecting to "/" would drop the error and start auto login again, forever.
func TestSSOInactiveUserLandsOnLoginPage(t *testing.T) {
	c := newSSOTestController(fakeIdP(t).URL, false, true)
	res := signIn(t, c, "/asset/list")
	if got := res.Header.Get("Location"); got != "/login?sso_error=inactive" {
		t.Errorf("Location = %q", got)
	}
}

func TestSSOSilentAttemptWithoutIdPSession(t *testing.T) {
	c := newSSOTestController(fakeIdP(t).URL, true, true)
	for _, silent := range []bool{true, false} {
		path := "/api/auth/sso?return=%2Fasset%2Flist"
		want := ssoFailedURL
		if silent {
			path += "&silent=1"
			want = "/login?next=%2Fasset%2Flist&sso=none"
		}
		start := httptest.NewRecorder()
		c.handleStart(start, httptest.NewRequest(http.MethodGet, path, nil))
		loc, err := url.Parse(start.Header().Get("Location"))
		if err != nil {
			t.Fatal(err)
		}
		if got := loc.Query().Get("prompt") == "none"; got != silent {
			t.Errorf("silent=%v: prompt=none is %v", silent, got)
		}
		req := httptest.NewRequest(http.MethodGet, "/api/auth/sso/callback?error=login_required&state="+loc.Query().Get("state"), nil)
		for _, cookie := range start.Result().Cookies() {
			if cookie.MaxAge >= 0 {
				req.AddCookie(cookie)
			}
		}
		rec := httptest.NewRecorder()
		c.handleCallback(rec, req)
		if got := rec.Header().Get("Location"); got != want {
			t.Errorf("silent=%v: Location = %q, want %q", silent, got, want)
		}
	}
}
