package main

import (
	"bytes"
	"crypto/rand"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"webos/internal/common"
	"webos/internal/registry"
	"webos/internal/vfs"
)

type fsEnv struct {
	g     *gateway
	srv   *httptest.Server
	alice *client
	root  *client
	stop  func()
}

func newFSEnv(t *testing.T) *fsEnv {
	t.Helper()
	g := newTestGateway(t)
	stop := startFSService(t, g.cfg)
	srv := httptest.NewServer(g.handler())
	t.Cleanup(srv.Close)
	a, r := newClient(t, srv), newClient(t, srv)
	a.login("alice")
	r.login("root")
	return &fsEnv{g: g, srv: srv, alice: a, root: r, stop: stop}
}

func q(p string) string { return url.QueryEscape(p) }

func upload(c *client, p string, body []byte, extra string) *http.Response {
	return c.do(http.MethodPost, "/api/fs/upload?path="+q(p)+extra, body)
}

func TestFSFlow(t *testing.T) {
	e := newFSEnv(t)
	a := e.alice

	expectStatus(t, a.do(http.MethodPost, "/api/fs/mkdir", map[string]string{"path": "user:/docs"}), http.StatusCreated)
	resp := upload(a, "user:/docs/hello.txt", []byte("hello world"), "")
	expectStatus(t, resp, http.StatusCreated)
	if fi := decode[vfs.FileInfo](t, resp); fi.Size != 11 || fi.Path != "user:/docs/hello.txt" {
		t.Fatalf("%+v", fi)
	}

	resp = a.do(http.MethodGet, "/api/fs/list?path="+q("user:/docs"), nil)
	expectStatus(t, resp, http.StatusOK)
	if l := decode[struct{ Entries []vfs.FileInfo }](t, resp); len(l.Entries) != 1 || l.Entries[0].Name != "hello.txt" {
		t.Fatalf("%+v", l)
	}
	resp = a.do(http.MethodGet, "/api/fs/stat?path="+q("user:/docs/hello.txt"), nil)
	expectStatus(t, resp, http.StatusOK)

	// 下載（完整與 Range）。
	resp = a.do(http.MethodGet, "/api/fs/download?path="+q("user:/docs/hello.txt"), nil)
	expectStatus(t, resp, http.StatusOK)
	if b, _ := io.ReadAll(resp.Body); string(b) != "hello world" {
		t.Fatal(string(b))
	}
	h := resp.Header
	if h.Get("Content-Type") != "application/octet-stream" || !strings.HasPrefix(h.Get("Content-Disposition"), "attachment") ||
		!strings.Contains(h.Get("Content-Security-Policy"), "sandbox") || h.Get("Accept-Ranges") != "bytes" {
		t.Fatalf("headers %v", h)
	}
	req, _ := http.NewRequest(http.MethodGet, e.srv.URL+"/api/fs/download?path="+q("user:/docs/hello.txt"), nil)
	req.Header.Set("Range", "bytes=6-")
	rr, err := a.c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer rr.Body.Close()
	if rr.StatusCode != http.StatusPartialContent || rr.Header.Get("Content-Range") != "bytes 6-10/11" {
		t.Fatal(rr.Status, rr.Header)
	}
	if b, _ := io.ReadAll(rr.Body); string(b) != "world" {
		t.Fatal(string(b))
	}

	expectStatus(t, a.do(http.MethodPost, "/api/fs/copy", map[string]string{"src": "user:/docs/hello.txt", "dst": "user:/docs/copy.txt"}), http.StatusNoContent)
	expectStatus(t, a.do(http.MethodPost, "/api/fs/move", map[string]string{"src": "user:/docs/copy.txt", "dst": "shared:/moved.txt"}), http.StatusNoContent)
	resp = a.do(http.MethodGet, "/api/fs/search?path="+q("shared:/")+"&q=moved&limit=5", nil)
	expectStatus(t, resp, http.StatusOK)
	if l := decode[struct{ Entries []vfs.FileInfo }](t, resp); len(l.Entries) != 1 {
		t.Fatalf("%+v", l)
	}
	expectStatus(t, a.do(http.MethodPost, "/api/fs/delete", map[string]string{"path": "user:/docs/hello.txt"}), http.StatusNoContent)
	expectStatus(t, a.do(http.MethodGet, "/api/fs/stat?path="+q("user:/docs/hello.txt"), nil), http.StatusNotFound)
}

func TestFSRequiresSessionAndCSRF(t *testing.T) {
	e := newFSEnv(t)
	anon := newClient(t, e.srv)
	for _, r := range []struct{ m, p string }{
		{"GET", "/api/fs/list?path=user:/"}, {"GET", "/api/fs/stat?path=user:/"}, {"GET", "/api/fs/search?path=user:/&q=a"},
		{"POST", "/api/fs/mkdir"}, {"POST", "/api/fs/move"}, {"POST", "/api/fs/copy"}, {"POST", "/api/fs/delete"},
		{"POST", "/api/fs/upload?path=user:/a"}, {"GET", "/api/fs/download?path=user:/a"}, {"GET", "/api/registry"},
		{"GET", "/api/fs/volumes"}, {"GET", "/api/fs/download?path=user:/a.png&inline=1"},
	} {
		expectStatus(t, anon.do(r.m, r.p, nil), http.StatusUnauthorized)
	}
	// 已登入但缺 CSRF 標頭的上傳被拒。
	req, _ := http.NewRequest(http.MethodPost, e.srv.URL+"/api/fs/upload?path="+q("user:/x.txt"), strings.NewReader("x"))
	resp, err := e.alice.c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusForbidden {
		t.Fatal(resp.Status)
	}
}

func TestFSAttacks(t *testing.T) {
	e := newFSEnv(t)
	a := e.alice
	expectStatus(t, upload(e.root, "user:/secret.txt", []byte("root secret"), ""), http.StatusCreated)

	for _, p := range []string{"user:/../root/secret.txt", "user:/%2e%2e/root/secret.txt", "user:/..%2froot%2fsecret.txt", "/etc/passwd", "user:/\x00"} {
		for _, path := range []string{"/api/fs/download?path=" + q(p), "/api/fs/stat?path=" + q(p), "/api/fs/list?path=" + q(p)} {
			resp := a.do(http.MethodGet, path, nil)
			if resp.StatusCode != http.StatusBadRequest {
				t.Errorf("%s: %d", path, resp.StatusCode)
			}
		}
		if resp := upload(a, p, []byte("x"), ""); resp.StatusCode != http.StatusBadRequest {
			t.Errorf("upload %q: %d", p, resp.StatusCode)
		}
	}
	// 符號連結逃逸：錯誤不含實體路徑。
	link := filepath.Join(e.g.cfg.DataDir, "shared", "escape")
	if err := os.Symlink("/etc", link); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{"/api/fs/download?path=" + q("shared:/escape/passwd"), "/api/fs/list?path=" + q("shared:/escape")} {
		resp := a.do(http.MethodGet, path, nil)
		b, _ := io.ReadAll(resp.Body)
		if resp.StatusCode != http.StatusForbidden || bytes.Contains(b, []byte(e.g.cfg.DataDir)) {
			t.Errorf("%s: %d %s", path, resp.StatusCode, b)
		}
	}
	if resp := upload(a, "shared:/escape/x", []byte("x"), ""); resp.StatusCode != http.StatusForbidden {
		t.Errorf("upload through link: %d", resp.StatusCode)
	}
	// 一般使用者的 user: 看不到 root 的檔案（各自的家目錄）。
	expectStatus(t, a.do(http.MethodGet, "/api/fs/download?path="+q("user:/secret.txt"), nil), http.StatusNotFound)
	// 目錄不能下載。
	expectStatus(t, a.do(http.MethodGet, "/api/fs/download?path="+q("user:/"), nil), http.StatusConflict)
	// 無效 JSON。
	expectStatus(t, a.do(http.MethodPost, "/api/fs/mkdir", []byte(`{"path":1}`)), http.StatusBadRequest)
	expectStatus(t, a.do(http.MethodPost, "/api/fs/move", []byte(`{"bogus":1}`)), http.StatusBadRequest)
	expectStatus(t, a.do(http.MethodPost, "/api/fs/copy", []byte(`x`)), http.StatusBadRequest)
	expectStatus(t, a.do(http.MethodPost, "/api/fs/delete", []byte(``)), http.StatusBadRequest)
}

func TestUploadLimits(t *testing.T) {
	e := newFSEnv(t)
	e.g.cfg.Upload.MaxBytes = 1024
	e.g.cfg.Upload.DenyExtensions = []string{".exe", ".BAT"}
	a := e.alice

	expectStatus(t, upload(a, "user:/a.EXE", []byte("x"), ""), http.StatusUnsupportedMediaType)
	expectStatus(t, upload(a, "user:/a.bat", []byte("x"), ""), http.StatusUnsupportedMediaType)

	// Content-Length 超過上限：直接拒絕。
	expectStatus(t, upload(a, "user:/big.bin", make([]byte, 2048), ""), http.StatusRequestEntityTooLarge)
	// 分塊傳輸（無 Content-Length）超過上限：串流中途拒絕，不留下檔案。
	resp := a.do(http.MethodPost, "/api/fs/upload?path="+q("user:/big.bin"), io.MultiReader(bytes.NewReader(make([]byte, 2048))))
	expectStatus(t, resp, http.StatusRequestEntityTooLarge)
	expectStatus(t, a.do(http.MethodGet, "/api/fs/stat?path="+q("user:/big.bin"), nil), http.StatusNotFound)
	home := filepath.Join(e.g.cfg.DataDir, "home", "alice")
	if ents, _ := os.ReadDir(home); len(ents) != 0 {
		t.Fatalf("leftover files: %v", ents)
	}

	// 已存在：需 overwrite=1。
	expectStatus(t, upload(a, "user:/f.txt", []byte("v1"), ""), http.StatusCreated)
	expectStatus(t, upload(a, "user:/f.txt", []byte("v2"), ""), http.StatusConflict)
	expectStatus(t, upload(a, "user:/f.txt", []byte("v2"), "&overwrite=1"), http.StatusCreated)
	if b, _ := io.ReadAll(a.do(http.MethodGet, "/api/fs/download?path="+q("user:/f.txt"), nil).Body); string(b) != "v2" {
		t.Fatal(string(b))
	}
	// 父目錄不存在。
	expectStatus(t, upload(a, "user:/no/such/f.txt", []byte("x"), ""), http.StatusNotFound)
}

func TestUploadPermission(t *testing.T) {
	e := newFSEnv(t)
	// 唯讀 volume：寫入回 403。
	ro := filepath.Join(e.g.cfg.DataDir, "ro")
	os.MkdirAll(ro, 0o750)
	v, err := vfs.New([]common.VolumeConfig{{Name: "ro", Root: ro, ReadGroups: []string{"users"}}}, vfs.Options{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { v.Close() })
	e.g.vfs = v
	expectStatus(t, upload(e.alice, "ro:/x.txt", []byte("x"), ""), http.StatusForbidden)
}

func TestLargeUploadStreams(t *testing.T) {
	if testing.Short() {
		t.Skip("short")
	}
	e := newFSEnv(t)
	const size = 64 << 20
	resp := e.alice.do(http.MethodPost, "/api/fs/upload?path="+q("user:/big.bin"), io.LimitReader(rand.Reader, size))
	expectStatus(t, resp, http.StatusCreated)
	if fi := decode[vfs.FileInfo](t, resp); fi.Size != size {
		t.Fatal(fi.Size)
	}
}

func TestFSVolumes(t *testing.T) {
	e := newFSEnv(t)
	type vols struct {
		Volumes []vfs.VolumeInfo `json:"volumes"`
	}
	resp := e.alice.do(http.MethodGet, "/api/fs/volumes", nil)
	expectStatus(t, resp, http.StatusOK)
	got := decode[vols](t, resp).Volumes
	// kicad：官方函式庫，一般使用者唯讀
	want := []vfs.VolumeInfo{{Name: "kicad"}, {Name: "shared", Writable: true, Trash: true}, {Name: "user", Writable: true}}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("%+v", got)
	}
	// 沒有任何權限的使用者得到空陣列（而非 null）。
	ro := filepath.Join(e.g.cfg.DataDir, "ro")
	os.MkdirAll(ro, 0o750)
	v, err := vfs.New([]common.VolumeConfig{{Name: "ro", Root: ro, ReadGroups: []string{"staff"}}}, vfs.Options{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { v.Close() })
	e.g.vfs = v
	resp = e.alice.do(http.MethodGet, "/api/fs/volumes", nil)
	if b, _ := io.ReadAll(resp.Body); strings.TrimSpace(string(b)) != `{"volumes":[]}` {
		t.Fatal(string(b))
	}
}

func TestDownloadInline(t *testing.T) {
	e := newFSEnv(t)
	a := e.alice
	for _, n := range []string{"p.PNG", "v.mp4", "s.mp3", "x.svg", "x.html", "x.txt", "noext"} {
		expectStatus(t, upload(a, "user:/"+n, []byte("<script>alert(1)</script>"), ""), http.StatusCreated)
	}
	get := func(p, extra string) http.Header {
		t.Helper()
		resp := a.do(http.MethodGet, "/api/fs/download?path="+q(p)+extra, nil)
		expectStatus(t, resp, http.StatusOK)
		h := resp.Header
		if !strings.Contains(h.Get("Content-Security-Policy"), "sandbox") || h.Get("X-Content-Type-Options") != "nosniff" ||
			h.Get("Cross-Origin-Resource-Policy") != "same-origin" {
			t.Errorf("%s: headers %v", p, h)
		}
		return h
	}
	for p, want := range map[string]string{"user:/p.PNG": "image/png", "user:/v.mp4": "video/mp4", "user:/s.mp3": "audio/mpeg"} {
		h := get(p, "&inline=1")
		if h.Get("Content-Type") != want || !strings.HasPrefix(h.Get("Content-Disposition"), "inline") {
			t.Errorf("%s: %v", p, h)
		}
		// 沒有 inline=1 時仍是下載。
		if h := get(p, ""); h.Get("Content-Type") != "application/octet-stream" || !strings.HasPrefix(h.Get("Content-Disposition"), "attachment") {
			t.Errorf("%s: %v", p, h)
		}
	}
	// 不在白名單中的類型（可執行腳本的 SVG／HTML 等）即使要求 inline 也只能下載。
	for _, p := range []string{"user:/x.svg", "user:/x.html", "user:/x.txt", "user:/noext"} {
		for _, extra := range []string{"&inline=1", "&inline=true"} {
			if h := get(p, extra); h.Get("Content-Type") != "application/octet-stream" || !strings.HasPrefix(h.Get("Content-Disposition"), "attachment") {
				t.Errorf("%s%s: %v", p, extra, h)
			}
		}
	}
	// Range 在 inline 模式同樣可用（影片串流）。
	req, _ := http.NewRequest(http.MethodGet, e.srv.URL+"/api/fs/download?inline=1&path="+q("user:/v.mp4"), nil)
	req.Header.Set("Range", "bytes=0-7")
	rr, err := a.c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer rr.Body.Close()
	if b, _ := io.ReadAll(rr.Body); rr.StatusCode != http.StatusPartialContent || string(b) != "<script>" || rr.Header.Get("Content-Type") != "video/mp4" {
		t.Fatalf("%d %q %v", rr.StatusCode, b, rr.Header)
	}
	// 權限與穿越檢查與一般下載相同。
	expectStatus(t, a.do(http.MethodGet, "/api/fs/download?inline=1&path="+q("user:/../root/p.png"), nil), http.StatusBadRequest)
	expectStatus(t, upload(e.root, "user:/r.png", []byte("x"), ""), http.StatusCreated)
	expectStatus(t, a.do(http.MethodGet, "/api/fs/download?inline=1&path="+q("user:/r.png"), nil), http.StatusNotFound)
}

func TestFSServiceUnavailable(t *testing.T) {
	e := newFSEnv(t)
	e.stop()
	expectStatus(t, e.alice.do(http.MethodGet, "/api/fs/list?path="+q("user:/"), nil), http.StatusServiceUnavailable)
	// 上傳／下載不經 fs-service，仍可運作。
	expectStatus(t, upload(e.alice, "user:/ok.txt", []byte("x"), ""), http.StatusCreated)
}

func TestRegistryEndpoint(t *testing.T) {
	e := newFSEnv(t)
	if _, err := e.g.reg.Register(registry.Service{Name: "text-editor", Version: "1", Extensions: []string{".txt"},
		Actions: []registry.Action{{ID: "open", Title: "Open"}}}); err != nil {
		t.Fatal(err)
	}
	resp := e.alice.do(http.MethodGet, "/api/registry", nil)
	expectStatus(t, resp, http.StatusOK)
	got := decode[struct {
		Services []registry.Entry `json:"services"`
	}](t, resp)
	if len(got.Services) != 1 || got.Services[0].Name != "text-editor" || got.Services[0].Extensions[0] != ".txt" {
		t.Fatalf("%+v", got)
	}
}

// /api/fs/files/<volume>/<path...>：與 download 相同的權限與安全標頭，檔名是 URL 的最後一段。
func TestFSFilesByPath(t *testing.T) {
	e := newFSEnv(t)
	a := e.alice
	expectStatus(t, a.do(http.MethodPost, "/api/fs/mkdir", map[string]string{"path": "user:/proj"}), http.StatusCreated)
	expectStatus(t, upload(a, "user:/proj/my board.kicad_sch", []byte("(kicad_sch)"), ""), http.StatusCreated)
	expectStatus(t, upload(e.root, "user:/secret.txt", []byte("root secret"), ""), http.StatusCreated)

	resp := a.do(http.MethodGet, "/api/fs/files/user/proj/my%20board.kicad_sch", nil)
	expectStatus(t, resp, http.StatusOK)
	if b, _ := io.ReadAll(resp.Body); string(b) != "(kicad_sch)" {
		t.Fatal(string(b))
	}
	if !strings.Contains(resp.Header.Get("Content-Security-Policy"), "sandbox") || resp.Header.Get("X-Content-Type-Options") != "nosniff" ||
		resp.Header.Get("Accept-Ranges") != "bytes" {
		t.Fatalf("download hardening headers missing: %v", resp.Header)
	}
	// 不存在、他人的檔案、無權限的 volume、穿越。
	expectStatus(t, a.do(http.MethodGet, "/api/fs/files/user/proj/missing.kicad_sch", nil), http.StatusNotFound)
	expectStatus(t, a.do(http.MethodGet, "/api/fs/files/user/secret.txt", nil), http.StatusNotFound)
	expectStatus(t, a.do(http.MethodGet, "/api/fs/files/nosuchvolume/x", nil), http.StatusNotFound)
	for _, p := range []string{"/api/fs/files/user/%2e%2e/root/secret.txt", "/api/fs/files/user/proj%2f..%2f..%2fsecret.txt", "/api/fs/files/user/proj/..%2fsecret.txt"} {
		if r := a.do(http.MethodGet, p, nil); r.StatusCode == http.StatusOK {
			t.Errorf("%s was served", p)
		}
	}
	// 需要登入。
	expectStatus(t, newClient(t, e.srv).do(http.MethodGet, "/api/fs/files/user/proj/my%20board.kicad_sch", nil), http.StatusUnauthorized)
}
