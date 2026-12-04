package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	"webos/internal/common"
	edav1 "webos/internal/pb/webos/eda/v1"
	smv1 "webos/internal/pb/webos/servicemanager/v1"
	"webos/internal/rpc"
	"webos/internal/svcmgr"
)

// 瀏覽器端的 lease id（Gateway 會加上使用者前綴，使用者之間不會互相干擾）。
var clientLeaseRe = regexp.MustCompile(`^[A-Za-z0-9._-]{1,64}$`)

const serviceCallTimeout = 45 * time.Second

// serviceView 是對瀏覽器公開的服務狀態。一般使用者只看得到宣告了 used_by_apps 的服務，且不含內部細節。
type serviceView struct {
	ID          string   `json:"id"`
	DisplayName string   `json:"display_name"`
	State       string   `json:"state"`
	UsedByApps  []string `json:"used_by_apps"`
	LastStartMS int64    `json:"last_start_ms,omitempty"`

	// 以下只有 admin 看得到。
	StartMode   string   `json:"start_mode,omitempty"`
	PID         int32    `json:"pid,omitempty"`
	MemoryMB    *float64 `json:"memory_mb,omitempty"`
	MemoryEst   int32    `json:"memory_mb_estimate,omitempty"`
	CPU         *float64 `json:"cpu_percent,omitempty"`
	Leases      *int32   `json:"leases,omitempty"`
	Restarts    int32    `json:"restarts,omitempty"`
	LastError   string   `json:"last_error,omitempty"`
	IdleStopIn  int32    `json:"idle_stop_in_seconds,omitempty"`
	IdleTimeout string   `json:"idle_timeout,omitempty"`
	DependsOn   []string `json:"depends_on,omitempty"`
}

// visibleService 回傳使用者可以看到的服務資訊；不可見時回傳 false。
func visibleService(p common.Principal, in *smv1.ServiceInfo) (serviceView, bool) {
	admin := p.IsAdmin()
	if !admin && len(in.GetUsedByApps()) == 0 {
		return serviceView{}, false
	}
	v := serviceView{
		ID: in.GetId(), DisplayName: in.GetDisplayName(), State: in.GetState(),
		UsedByApps: in.GetUsedByApps(), LastStartMS: in.GetLastStartMs(),
	}
	if v.UsedByApps == nil {
		v.UsedByApps = []string{}
	}
	if admin {
		mem, cpu, leases := in.GetMemoryMbUsed(), in.GetCpuPercent(), in.GetLeases()
		v.StartMode, v.PID, v.MemoryMB, v.MemoryEst, v.CPU, v.Leases = in.GetStartMode(), in.GetPid(), &mem, in.GetMemoryMbEstimate(), &cpu, &leases
		v.Restarts, v.LastError, v.IdleStopIn = in.GetRestarts(), in.GetLastError(), in.GetIdleStopInSeconds()
		v.IdleTimeout, v.DependsOn = in.GetIdleTimeout(), in.GetDependsOn()
	}
	return v, true
}

func (g *gateway) requireSvcMgr(w http.ResponseWriter) bool {
	if g.svc == nil {
		writeError(w, http.StatusServiceUnavailable, "service manager is not configured")
		return false
	}
	return true
}

// serviceError 把 service-manager 的錯誤轉為 HTTP 回應：只回傳友善訊息，內部細節記在日誌。
func (g *gateway) serviceError(w http.ResponseWriter, r *http.Request, err error) {
	friendly := svcmgr.FriendlyError(err)
	st, _ := status.FromError(friendly)
	var code int
	switch st.Code() {
	case codes.ResourceExhausted:
		code = http.StatusTooManyRequests
	case codes.DeadlineExceeded:
		code = http.StatusGatewayTimeout
	case codes.Unavailable:
		code = http.StatusServiceUnavailable
	case codes.NotFound:
		code = http.StatusNotFound
	case codes.FailedPrecondition, codes.AlreadyExists:
		code = http.StatusConflict
	case codes.InvalidArgument:
		code = http.StatusBadRequest
	case codes.Canceled:
		code = 499
	default:
		g.logger.ErrorContext(r.Context(), "service manager error", "err", err)
		writeError(w, http.StatusInternalServerError, "internal error")
		return
	}
	if st.Code() == codes.Unavailable || st.Code() == codes.NotFound || st.Code() == codes.FailedPrecondition {
		g.logger.WarnContext(r.Context(), "service call failed", "code", st.Code().String(), "err", status.Convert(err).Message())
		if st.Code() == codes.Unavailable {
			writeError(w, code, "服務目前無法使用，請稍後再試")
			return
		}
	}
	writeError(w, code, st.Message())
}

func (g *gateway) handleServiceList(w http.ResponseWriter, r *http.Request) {
	if !g.requireSvcMgr(w) {
		return
	}
	resp, err := g.svc.List(r.Context(), &smv1.ListRequest{})
	if err != nil {
		g.serviceError(w, r, err)
		return
	}
	p := principalFrom(r.Context())
	views := []serviceView{}
	for _, in := range resp.GetServices() {
		if v, ok := visibleService(p, in); ok {
			views = append(views, v)
		}
	}
	out := map[string]any{"services": views}
	if p.IsAdmin() {
		out["memory_budget_mb"] = resp.GetMemoryBudgetMb()
		out["memory_in_use_mb"] = resp.GetMemoryInUseMb()
	}
	writeJSON(w, http.StatusOK, out)
}

// lookupService 取得使用者可見的服務；不可見與不存在一律回傳 404。
func (g *gateway) lookupService(w http.ResponseWriter, r *http.Request) (*smv1.ServiceInfo, bool) {
	if !g.requireSvcMgr(w) {
		return nil, false
	}
	resp, err := g.svc.Get(r.Context(), &smv1.GetRequest{Service: r.PathValue("id")})
	if err != nil {
		g.serviceError(w, r, err)
		return nil, false
	}
	if _, ok := visibleService(principalFrom(r.Context()), resp.GetInfo()); !ok {
		writeError(w, http.StatusNotFound, "not found")
		return nil, false
	}
	return resp.GetInfo(), true
}

type leaseBody struct {
	LeaseID    string `json:"lease_id"`
	TTLSeconds int32  `json:"ttl_seconds"`
}

func (g *gateway) leaseFor(w http.ResponseWriter, r *http.Request, b *leaseBody) (string, bool) {
	if !decodeJSON(w, r, b) {
		return "", false
	}
	if !clientLeaseRe.MatchString(b.LeaseID) {
		writeError(w, http.StatusBadRequest, "invalid lease_id")
		return "", false
	}
	return "web:" + principalFrom(r.Context()).UserID + ":" + b.LeaseID, true
}

// handleServiceAcquire 為使用者開啟的 App 取得服務租約並等到服務 ready（App 啟動流程使用）。
func (g *gateway) handleServiceAcquire(w http.ResponseWriter, r *http.Request) {
	var b leaseBody
	info, ok := g.lookupService(w, r)
	if !ok {
		return
	}
	lease, ok := g.leaseFor(w, r, &b)
	if !ok {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), serviceCallTimeout)
	defer cancel()
	resp, err := g.svc.Acquire(ctx, &smv1.AcquireRequest{
		Service: info.GetId(), LeaseId: lease, Owner: principalFrom(r.Context()).UserID, TtlSeconds: b.TTLSeconds,
	})
	if err != nil {
		g.serviceError(w, r, err)
		return
	}
	v, _ := visibleService(principalFrom(r.Context()), resp.GetInfo())
	writeJSON(w, http.StatusOK, v)
}

func (g *gateway) handleServiceHeartbeat(w http.ResponseWriter, r *http.Request) {
	var b leaseBody
	if _, ok := g.lookupService(w, r); !ok {
		return
	}
	lease, ok := g.leaseFor(w, r, &b)
	if !ok {
		return
	}
	if _, err := g.svc.Heartbeat(r.Context(), &smv1.HeartbeatRequest{LeaseId: lease}); err != nil {
		g.serviceError(w, r, err) // NotFound：租約已逾時，瀏覽器應重新 acquire
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (g *gateway) handleServiceRelease(w http.ResponseWriter, r *http.Request) {
	var b leaseBody
	if _, ok := g.lookupService(w, r); !ok {
		return
	}
	lease, ok := g.leaseFor(w, r, &b)
	if !ok {
		return
	}
	if _, err := g.svc.Release(r.Context(), &smv1.ReleaseRequest{LeaseId: lease}); err != nil {
		g.serviceError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

// ---- 服務管理員 App（R7，僅 admin；路由以 requireAdmin 包裝）----

// handleServiceControl 手動啟動／停止／重新啟動：POST /api/services/{id}/{start|stop|restart}。
func (g *gateway) handleServiceControl(action string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !g.requireSvcMgr(w) {
			return
		}
		id := r.PathValue("id")
		ctx, cancel := context.WithTimeout(r.Context(), serviceCallTimeout)
		defer cancel()
		var info *smv1.ServiceInfo
		var err error
		switch action {
		case "start":
			var resp *smv1.StartResponse
			if resp, err = g.svc.Start(ctx, &smv1.StartRequest{Service: id}); err == nil {
				info = resp.GetInfo()
			}
		case "stop":
			var resp *smv1.StopResponse
			if resp, err = g.svc.Stop(ctx, &smv1.StopRequest{Service: id}); err == nil {
				info = resp.GetInfo()
			}
		case "restart":
			var resp *smv1.RestartResponse
			if resp, err = g.svc.Restart(ctx, &smv1.RestartRequest{Service: id}); err == nil {
				info = resp.GetInfo()
			}
		}
		g.logger.InfoContext(r.Context(), "service admin action", "user", principalFrom(r.Context()).UserID, "action", action, "service", id, "ok", err == nil)
		if err != nil {
			g.serviceError(w, r, err)
			return
		}
		v, _ := visibleService(principalFrom(r.Context()), info)
		writeJSON(w, http.StatusOK, v)
	}
}

// handleServicePolicy 修改啟動方式與閒置逾時：PUT /api/services/{id}/policy {"start_mode","idle_timeout"}。
// service-manager 會保存覆寫，重啟後仍有效。
func (g *gateway) handleServicePolicy(w http.ResponseWriter, r *http.Request) {
	if !g.requireSvcMgr(w) {
		return
	}
	var b struct {
		StartMode   string `json:"start_mode"`
		IdleTimeout string `json:"idle_timeout"`
	}
	if !decodeJSON(w, r, &b) {
		return
	}
	id := r.PathValue("id")
	resp, err := g.svc.SetPolicy(r.Context(), &smv1.SetPolicyRequest{Service: id, StartMode: b.StartMode, IdleTimeout: b.IdleTimeout})
	g.logger.InfoContext(r.Context(), "service admin action", "user", principalFrom(r.Context()).UserID, "action", "policy",
		"service", id, "start_mode", b.StartMode, "idle_timeout", b.IdleTimeout, "ok", err == nil)
	if err != nil {
		g.serviceError(w, r, err)
		return
	}
	v, _ := visibleService(principalFrom(r.Context()), resp.GetInfo())
	writeJSON(w, http.StatusOK, v)
}

// handleServiceLogs 回傳服務最近的輸出：GET /api/services/{id}/logs?lines=（預設 200）。
func (g *gateway) handleServiceLogs(w http.ResponseWriter, r *http.Request) {
	if !g.requireSvcMgr(w) {
		return
	}
	n, _ := strconv.Atoi(r.URL.Query().Get("lines"))
	resp, err := g.svc.Logs(r.Context(), &smv1.LogsRequest{Service: r.PathValue("id"), Lines: int32(min(max(n, 0), 5000))})
	if err != nil {
		g.serviceError(w, r, err)
		return
	}
	lines := resp.GetLines()
	if lines == nil {
		lines = []string{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"lines": lines})
}

// handleEdaInfo 以 ServiceClient（Ensure → 等 ready → 呼叫）查詢 eda-service；socket 路徑來自 manager。
func (g *gateway) handleEdaInfo(w http.ResponseWriter, r *http.Request) {
	if g.services == nil {
		writeError(w, http.StatusServiceUnavailable, "service manager is not configured")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), serviceCallTimeout)
	defer cancel()
	conn, err := g.services.Conn(ctx, "eda-service")
	if err != nil {
		g.serviceError(w, r, err)
		return
	}
	resp, err := edav1.NewEdaServiceClient(conn).Info(rpc.OutgoingContext(ctx, principalFrom(r.Context())), &edav1.InfoRequest{})
	if err != nil {
		g.rpcError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"version": resp.GetVersion(), "kicad_cli_available": resp.GetKicadCliAvailable(),
		"kicad_cli_version": resp.GetKicadCliVersion(), "sch_kinds": resp.GetSchKinds(), "pcb_kinds": resp.GetPcbKinds(),
	})
}

// withGroups 把 params（JSON 物件）的 groups 欄位覆寫為工作階段的群組；使用者提供的值一律捨棄。
// eda 任務由 job-service 代表使用者呼叫 eda-service，需要完整身分才能通過 VFS 權限檢查。
func withGroups(params json.RawMessage, groups []string) (json.RawMessage, error) {
	obj := map[string]json.RawMessage{}
	if t := strings.TrimSpace(string(params)); t != "" && t != "null" {
		if err := json.Unmarshal(params, &obj); err != nil || obj == nil {
			return nil, errors.New("params must be a JSON object")
		}
	}
	if groups == nil {
		groups = []string{}
	}
	g, err := json.Marshal(groups)
	if err != nil {
		return nil, err
	}
	obj["groups"] = g
	return json.Marshal(obj)
}

type partJSON struct {
	Lib         string `json:"lib"`
	Kind        string `json:"kind"`
	Name        string `json:"name"`
	Description string `json:"description,omitempty"`
	Keywords    string `json:"keywords,omitempty"`
}

// edaClient 取得 eda-service 的客戶端（Ensure → 等 ready）；失敗時已寫入回應並回傳 false。
func (g *gateway) edaClient(w http.ResponseWriter, r *http.Request) (edav1.EdaServiceClient, context.Context, context.CancelFunc, bool) {
	if g.services == nil {
		writeError(w, http.StatusServiceUnavailable, "service manager is not configured")
		return nil, nil, nil, false
	}
	ctx, cancel := context.WithTimeout(r.Context(), serviceCallTimeout)
	conn, err := g.services.Conn(ctx, "eda-service")
	if err != nil {
		cancel()
		g.serviceError(w, r, err)
		return nil, nil, nil, false
	}
	return edav1.NewEdaServiceClient(conn), rpc.OutgoingContext(ctx, principalFrom(r.Context())), cancel, true
}

// handleEdaPartsSearch 搜尋函式庫元件索引（SQLite FTS5）：GET /api/eda/parts?q=&kind=&limit=
func (g *gateway) handleEdaPartsSearch(w http.ResponseWriter, r *http.Request) {
	cl, ctx, cancel, ok := g.edaClient(w, r)
	if !ok {
		return
	}
	defer cancel()
	q := r.URL.Query()
	limit, _ := strconv.Atoi(q.Get("limit"))
	resp, err := cl.SearchParts(ctx, &edav1.SearchPartsRequest{Query: q.Get("q"), Kind: q.Get("kind"), Limit: int32(min(max(limit, 0), 500))})
	if err != nil {
		g.rpcError(w, r, err)
		return
	}
	out := make([]partJSON, 0, len(resp.GetParts()))
	for _, p := range resp.GetParts() {
		out = append(out, partJSON{Lib: p.GetLib(), Kind: p.GetKind(), Name: p.GetName(), Description: p.GetDescription(), Keywords: p.GetKeywords()})
	}
	writeJSON(w, http.StatusOK, map[string]any{"parts": out})
}

// handleEdaPartsIndex 把元件寫入索引（僅 admin；索引是全站共用，所以只用於共用的官方函式庫）。
func (g *gateway) handleEdaPartsIndex(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Parts []partJSON `json:"parts"`
	}
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<20))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&b); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	cl, ctx, cancel, ok := g.edaClient(w, r)
	if !ok {
		return
	}
	defer cancel()
	req := &edav1.IndexPartsRequest{}
	for _, p := range b.Parts {
		req.Parts = append(req.Parts, &edav1.Part{Lib: p.Lib, Kind: p.Kind, Name: p.Name, Description: p.Description, Keywords: p.Keywords})
	}
	resp, err := cl.IndexParts(ctx, req)
	if err != nil {
		g.rpcError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"indexed": resp.GetIndexed()})
}
