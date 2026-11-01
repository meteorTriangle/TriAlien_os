package main

import (
	"io"
	"io/fs"
	"net/http"
	"os"
	"path"
	"strings"
)

// webCSP 是前端頁面的內容安全政策：只允許同源的腳本與樣式（建置輸出沒有 inline script／style；
// 'wasm-unsafe-eval' 只允許編譯 WebAssembly，不允許 eval，供 Clipper2 等 WASM 使用），
// iframe 只能載入同源的 App，且本站只能被同源頁面嵌入。
const webCSP = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data: blob:; " +
	"media-src 'self' blob:; font-src 'self' data:; connect-src 'self'; frame-src 'self'; " +
	"frame-ancestors 'self'; object-src 'none'; base-uri 'none'; form-action 'self'"

// inlineStylePages 是允許 inline style 屬性的 App 頁面前綴。KiCanvas（第三方 Web Component）以 style 屬性
// 設定畫布與版面尺寸；只放寬 style-src（不影響 script-src），且只限該 App 的頁面。
var inlineStylePages = []string{"apps/kicad/"}

func cspFor(name string) string {
	for _, p := range inlineStylePages {
		if strings.HasPrefix(name, p) {
			return strings.Replace(webCSP, "style-src 'self';", "style-src 'self' 'unsafe-inline';", 1)
		}
	}
	return webCSP
}

// staticHandler 提供前端建置輸出（gateway.web_dir）。透過 os.Root 存取，符號連結無法逃出該目錄；
// 不列出目錄、不提供隱藏檔；/assets/ 下的檔名含雜湊，可長期快取。web_dir 為空時回傳 nil。
func (g *gateway) staticHandler() http.Handler {
	dir := g.cfg.Gateway.WebDir
	if dir == "" {
		return nil
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		g.logger.Warn("web_dir not available; frontend disabled (run `make web`)", "err", err)
		return http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			http.Error(w, "frontend not built", http.StatusServiceUnavailable)
		})
	}
	fsys := root.FS()
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.Header().Set("Allow", "GET, HEAD")
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		name := strings.TrimPrefix(path.Clean("/"+r.URL.Path), "/")
		if name == "" {
			name = "."
		}
		for _, seg := range strings.Split(name, "/") {
			if strings.HasPrefix(seg, ".") && seg != "." {
				http.NotFound(w, r)
				return
			}
		}
		fi, err := fs.Stat(fsys, name)
		if err == nil && fi.IsDir() {
			name = path.Join(name, "index.html")
			fi, err = fs.Stat(fsys, name)
		}
		if err != nil || !fi.Mode().IsRegular() {
			http.NotFound(w, r)
			return
		}
		f, err := fsys.Open(name)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		defer f.Close()
		rs, ok := f.(io.ReadSeeker)
		if !ok {
			http.NotFound(w, r)
			return
		}
		h := w.Header()
		h.Set("Content-Security-Policy", cspFor(name))
		if strings.HasPrefix(name, "assets/") {
			h.Set("Cache-Control", "public, max-age=31536000, immutable")
		} else {
			h.Set("Cache-Control", "no-cache")
		}
		http.ServeContent(w, r, name, fi.ModTime(), rs)
	})
}
