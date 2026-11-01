package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"time"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	"webos/internal/common"
	edav1 "webos/internal/pb/webos/eda/v1"
	smv1 "webos/internal/pb/webos/servicemanager/v1"
	"webos/internal/rpc"
)

// EdaExportType 是以 kicad-cli 匯出 KiCad 專案的任務類型。
const EdaExportType = "eda.export"

// EdaServiceID 是 eda-service 在 service-manager 中的 id。
const EdaServiceID = "eda-service"

const (
	edaLeaseTTL       = 30 * time.Second
	edaHeartbeatEvery = edaLeaseTTL / 3
)

// EdaExportParams 是 eda.export 的任務參數。Groups 由 Gateway 在提交時以工作階段的群組覆寫，
// 使用者提供的值不會被採用；job-service 只信任 Gateway 提交的任務。
type EdaExportParams struct {
	Input     string   `json:"input"`
	Kind      string   `json:"kind"`
	OutputDir string   `json:"output_dir,omitempty"`
	Groups    []string `json:"groups,omitempty"`
}

// EdaExport 是 eda.export 的處理器：任務執行期間持有 eda-service 的 lease（不會被閒置停止），
// 並串流轉發 eda-service 的進度；取消任務會取消 RPC，進而終止 kicad-cli。
type EdaExport struct {
	Mgr    smv1.ServiceManagerServiceClient
	Dial   func(socket string) (edav1.EdaServiceClient, error)
	Logger *slog.Logger
	// HeartbeatEvery 為 0 時使用預設值（僅供測試縮短）。
	HeartbeatEvery time.Duration
}

// Handle 實作 Handler。
func (h *EdaExport) Handle(ctx context.Context, j Job, report Report) (any, error) {
	var p EdaExportParams
	if err := json.Unmarshal(j.Params, &p); err != nil || p.Input == "" || p.Kind == "" {
		return nil, errors.New("params: input and kind are required")
	}
	if !common.ValidUserID(j.Owner) {
		return nil, errors.New("job has no valid owner")
	}
	principal := common.Principal{UserID: j.Owner, Groups: p.Groups}

	leaseID := "job:" + j.ID
	report(0, "starting eda-service")
	info, err := h.acquire(ctx, leaseID, j.Owner)
	if err != nil {
		return nil, friendly(err)
	}
	defer func() {
		rctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
		defer cancel()
		if _, err := h.Mgr.Release(rctx, &smv1.ReleaseRequest{LeaseId: leaseID}); err != nil && h.Logger != nil {
			h.Logger.Warn("release eda lease", "job", j.ID, "err", err)
		}
	}()
	hbCtx, stopHB := context.WithCancel(ctx)
	defer stopHB()
	go h.heartbeat(hbCtx, leaseID, j.Owner)

	cl, err := h.Dial(info.GetInfo().GetSocket())
	if err != nil {
		return nil, fmt.Errorf("connect to eda-service: %w", err)
	}
	stream, err := cl.Export(rpc.OutgoingContext(ctx, principal), &edav1.ExportRequest{Input: p.Input, Kind: p.Kind, OutputDir: p.OutputDir})
	if err != nil {
		return nil, friendly(err)
	}
	var last *edav1.ExportResponse
	for {
		msg, err := stream.Recv()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			if ctx.Err() != nil {
				return nil, ctx.Err()
			}
			return nil, friendly(err)
		}
		last = msg
		report(msg.GetProgress(), msg.GetMessage())
	}
	if last == nil || !last.GetDone() {
		return nil, errors.New("eda-service ended without a result")
	}
	type outFile struct {
		Path string `json:"path"`
		Size int64  `json:"size"`
	}
	res := struct {
		Outputs    []outFile `json:"outputs"`
		Violations int32     `json:"violations"`
	}{Outputs: []outFile{}, Violations: last.GetViolations()}
	for _, o := range last.GetOutputs() {
		res.Outputs = append(res.Outputs, outFile{Path: o.GetPath(), Size: o.GetSize()})
	}
	return res, nil
}

func (h *EdaExport) acquire(ctx context.Context, leaseID, owner string) (*smv1.AcquireResponse, error) {
	return h.Mgr.Acquire(ctx, &smv1.AcquireRequest{
		Service: EdaServiceID, LeaseId: leaseID, Owner: owner, TtlSeconds: int32(edaLeaseTTL / time.Second),
	})
}

// heartbeat 定期延長 lease；若 service-manager 重啟而遺失 lease（NotFound）就重新取得。
func (h *EdaExport) heartbeat(ctx context.Context, leaseID, owner string) {
	every := h.HeartbeatEvery
	if every <= 0 {
		every = edaHeartbeatEvery
	}
	t := time.NewTicker(every)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
		_, err := h.Mgr.Heartbeat(ctx, &smv1.HeartbeatRequest{LeaseId: leaseID})
		if status.Code(err) == codes.NotFound {
			_, err = h.acquire(ctx, leaseID, owner)
		}
		if err != nil && ctx.Err() == nil && h.Logger != nil {
			h.Logger.Warn("eda lease heartbeat failed", "lease", leaseID, "err", err)
		}
	}
}

// friendly 把 gRPC 錯誤轉成任務錯誤訊息（只含 status 訊息，不含內部細節）。
func friendly(err error) error {
	st, ok := status.FromError(err)
	if !ok {
		return err
	}
	if st.Code() == codes.ResourceExhausted {
		return errors.New("記憶體不足，請關閉其他 App")
	}
	return errors.New(st.Message())
}
