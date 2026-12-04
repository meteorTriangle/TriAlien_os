package jobs

import (
	"context"
	"log/slog"

	smv1 "webos/internal/pb/webos/servicemanager/v1"
	"webos/internal/svcmgr"
)

// WithServices 讓任務類型宣告它依賴的服務（R4）：任務執行期間對每個服務持有一個 lease
// （lease id "job:<任務 id>:<服務>"，擁有者為任務擁有者），服務因此會被啟動且不會被閒置停止；
// 任務結束、失敗或取消時釋放。任一服務無法取得 lease 時任務失敗，已取得的會被釋放。
func WithServices(mgr smv1.ServiceManagerServiceClient, services []string, logger *slog.Logger, h Handler) Handler {
	return func(ctx context.Context, j Job, report Report) (any, error) {
		for _, svc := range services {
			lh := svcmgr.LeaseHolder{Mgr: mgr, Service: svc, LeaseID: "job:" + j.ID + ":" + svc, Owner: j.Owner, Logger: logger}
			_, release, err := lh.Hold(ctx)
			if err != nil {
				return nil, friendly(err)
			}
			defer release()
		}
		return h(ctx, j, report)
	}
}
