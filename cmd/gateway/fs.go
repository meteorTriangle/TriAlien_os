package main

import (
	"errors"
	"mime"
	"net/http"
	"path"
	"strconv"
	"strings"

	"webos/internal/fsservice"
	fsv1 "webos/internal/pb/webos/fs/v1"
	"webos/internal/rpc"
	"webos/internal/vfs"
)

// rpcError 把 gRPC／VFS 錯誤轉為 HTTP 回應；伺服器端錯誤只記錄日誌、回傳通用訊息。
func (g *gateway) rpcError(w http.ResponseWriter, r *http.Request, err error) {
	code, msg, internal := rpc.HTTPStatus(rpc.ToStatus(err))
	if internal {
		var pe *vfs.PathError
		if errors.As(err, &pe) {
			err = pe.Cause() // 僅記錄於伺服器日誌
		}
		g.logger.ErrorContext(r.Context(), "file operation failed", "err", err)
	}
	writeError(w, code, msg)
}

func infoList(in []*fsv1.FileInfo) []vfs.FileInfo {
	out := make([]vfs.FileInfo, len(in))
	for i, fi := range in {
		out[i] = fsservice.FromProto(fi)
	}
	return out
}

func (g *gateway) handleFSStat(w http.ResponseWriter, r *http.Request) {
	ctx := rpc.OutgoingContext(r.Context(), principalFrom(r.Context()))
	resp, err := g.fs.Stat(ctx, &fsv1.StatRequest{Path: r.URL.Query().Get("path")})
	if err != nil {
		g.rpcError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, fsservice.FromProto(resp.GetInfo()))
}

func (g *gateway) handleFSList(w http.ResponseWriter, r *http.Request) {
	ctx := rpc.OutgoingContext(r.Context(), principalFrom(r.Context()))
	resp, err := g.fs.List(ctx, &fsv1.ListRequest{Path: r.URL.Query().Get("path")})
	if err != nil {
		g.rpcError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"entries": infoList(resp.GetEntries())})
}

func (g *gateway) handleFSSearch(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	limit, _ := strconv.Atoi(q.Get("limit"))
	ctx := rpc.OutgoingContext(r.Context(), principalFrom(r.Context()))
	resp, err := g.fs.Search(ctx, &fsv1.SearchRequest{Path: q.Get("path"), Query: q.Get("q"), Limit: int32(min(max(limit, 0), 1000))})
	if err != nil {
		g.rpcError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"entries": infoList(resp.GetEntries())})
}

type pathBody struct {
	Path string `json:"path"`
}

type srcDstBody struct {
	Src string `json:"src"`
	Dst string `json:"dst"`
}

func (g *gateway) handleFSMkdir(w http.ResponseWriter, r *http.Request) {
	var b pathBody
	if !decodeJSON(w, r, &b) {
		return
	}
	ctx := rpc.OutgoingContext(r.Context(), principalFrom(r.Context()))
	resp, err := g.fs.Mkdir(ctx, &fsv1.MkdirRequest{Path: b.Path})
	if err != nil {
		g.rpcError(w, r, err)
		return
	}
	writeJSON(w, http.StatusCreated, fsservice.FromProto(resp.GetInfo()))
}

func (g *gateway) handleFSMove(w http.ResponseWriter, r *http.Request) {
	var b srcDstBody
	if !decodeJSON(w, r, &b) {
		return
	}
	ctx := rpc.OutgoingContext(r.Context(), principalFrom(r.Context()))
	if _, err := g.fs.Move(ctx, &fsv1.MoveRequest{Src: b.Src, Dst: b.Dst}); err != nil {
		g.rpcError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (g *gateway) handleFSCopy(w http.ResponseWriter, r *http.Request) {
	var b srcDstBody
	if !decodeJSON(w, r, &b) {
		return
	}
	ctx := rpc.OutgoingContext(r.Context(), principalFrom(r.Context()))
	if _, err := g.fs.Copy(ctx, &fsv1.CopyRequest{Src: b.Src, Dst: b.Dst}); err != nil {
		g.rpcError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (g *gateway) handleFSDelete(w http.ResponseWriter, r *http.Request) {
	var b pathBody
	if !decodeJSON(w, r, &b) {
		return
	}
	ctx := rpc.OutgoingContext(r.Context(), principalFrom(r.Context()))
	if _, err := g.fs.Delete(ctx, &fsv1.DeleteRequest{Path: b.Path}); err != nil {
		g.rpcError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// deniedExtension 回報檔名是否以禁止的副檔名結尾（不分大小寫）。
func (g *gateway) deniedExtension(name string) bool {
	name = strings.ToLower(name)
	for _, ext := range g.cfg.Upload.DenyExtensions {
		if ext != "" && strings.HasSuffix(name, strings.ToLower(ext)) {
			return true
		}
	}
	return false
}

// handleFSUpload 以請求本文（原始位元組）串流寫入 ?path=；Gateway 直接經 VFS 寫入，不經 gRPC。
// 已存在的檔案需帶 ?overwrite=1。大小受 upload.max_bytes 限制；名稱由 VFS 驗證。
func (g *gateway) handleFSUpload(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p := principalFrom(ctx)
	q := r.URL.Query()
	vp, err := vfs.ParsePath(q.Get("path"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid path")
		return
	}
	if g.deniedExtension(path.Base(vp.Path)) {
		writeError(w, http.StatusUnsupportedMediaType, "file type not allowed")
		return
	}
	max := g.cfg.Upload.MaxBytes
	if r.ContentLength > max {
		writeError(w, http.StatusRequestEntityTooLarge, "file too large")
		return
	}
	if q.Get("overwrite") != "1" {
		if _, err := g.vfs.Stat(ctx, p, vp.String()); err == nil {
			writeError(w, http.StatusConflict, "file already exists")
			return
		} else if !errors.Is(err, vfs.ErrNotFound) {
			g.rpcError(w, r, err)
			return
		}
	}
	fi, err := g.vfs.Write(ctx, p, vp.String(), http.MaxBytesReader(w, r.Body, max))
	if err != nil {
		var pe *vfs.PathError
		var mbe *http.MaxBytesError
		if errors.As(err, &pe) && errors.As(pe.Cause(), &mbe) {
			writeError(w, http.StatusRequestEntityTooLarge, "file too large")
			return
		}
		g.rpcError(w, r, err)
		return
	}
	writeJSON(w, http.StatusCreated, fi)
}

// inlineTypes 是可以 inline 顯示的媒體類型白名單（依副檔名，不分大小寫）。
// 只有瀏覽器當作被動內容處理的圖片／影片／音訊；SVG、HTML、PDF 等可執行腳本的類型不在其中。
var inlineTypes = map[string]string{
	".png":  "image/png",
	".jpg":  "image/jpeg",
	".jpeg": "image/jpeg",
	".gif":  "image/gif",
	".webp": "image/webp",
	".avif": "image/avif",
	".bmp":  "image/bmp",
	".ico":  "image/x-icon",
	".mp4":  "video/mp4",
	".m4v":  "video/mp4",
	".webm": "video/webm",
	".ogv":  "video/ogg",
	".mov":  "video/quicktime",
	".mkv":  "video/x-matroska",
	".mp3":  "audio/mpeg",
	".m4a":  "audio/mp4",
	".aac":  "audio/aac",
	".ogg":  "audio/ogg",
	".oga":  "audio/ogg",
	".opus": "audio/ogg",
	".wav":  "audio/wav",
	".flac": "audio/flac",
	".weba": "audio/webm",
}

// handleFSDownload 經 VFS 開啟檔案並以 http.ServeContent 串流（支援 Range／條件式請求）。
// 預設以 attachment 與 octet-stream 回應；?inline=1 且副檔名在媒體白名單中時，以對應的類型 inline 回應
// （供圖片／影片／音訊檢視）。兩者都加上 sandbox CSP 與 nosniff，避免使用者檔案在本站來源執行。
func (g *gateway) handleFSDownload(w http.ResponseWriter, r *http.Request) {
	f, fi, err := g.vfs.Open(r.Context(), principalFrom(r.Context()), r.URL.Query().Get("path"))
	if err != nil {
		g.rpcError(w, r, err)
		return
	}
	defer f.Close()
	dispType, ctype := "attachment", "application/octet-stream"
	if t, ok := inlineTypes[strings.ToLower(path.Ext(fi.Name))]; ok && r.URL.Query().Get("inline") == "1" {
		dispType, ctype = "inline", t
	}
	disp := mime.FormatMediaType(dispType, map[string]string{"filename": fi.Name})
	if disp == "" {
		disp = dispType
	}
	h := w.Header()
	h.Set("Content-Type", ctype)
	h.Set("Content-Disposition", disp)
	h.Set("Content-Security-Policy", "default-src 'none'; sandbox")
	h.Set("Cross-Origin-Resource-Policy", "same-origin")
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Cache-Control", "private, no-cache")
	http.ServeContent(w, r, fi.Name, fi.ModTime, f)
}

// handleFSDownloadByPath 與 /api/fs/download 相同（Range、權限、安全標頭），但虛擬路徑放在 URL 路徑中：
// /api/fs/files/<volume>/<path...>。最後一段就是檔名，讓只看 URL 的客戶端（例如 KiCanvas 依檔名判斷類型）能運作。
func (g *gateway) handleFSDownloadByPath(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	q.Set("path", r.PathValue("volume")+":/"+r.PathValue("path"))
	r2 := r.Clone(r.Context())
	r2.URL.RawQuery = q.Encode()
	g.handleFSDownload(w, r2)
}

// handleFSVolumes 列出呼叫者可讀取的 volume（名稱、可否寫入、是否有回收桶）。
func (g *gateway) handleFSVolumes(w http.ResponseWriter, r *http.Request) {
	vols := g.vfs.Volumes(principalFrom(r.Context()))
	if vols == nil {
		vols = []vfs.VolumeInfo{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"volumes": vols})
}

func (g *gateway) handleRegistry(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"services": g.reg.List()})
}
