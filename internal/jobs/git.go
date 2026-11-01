package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"

	"google.golang.org/grpc"

	"webos/internal/common"
	"webos/internal/git"
	gitv1 "webos/internal/pb/webos/git/v1"
	"webos/internal/rpc"
)

// Git 任務類型（GIT_API.md §2：clone、fetch、pull、push 是背景任務）。
const (
	GitCloneType = "git.clone"
	GitFetchType = "git.fetch"
	GitPullType  = "git.pull"
	GitPushType  = "git.push"
)

// GitServiceID 是 git-service 在 service-manager 中的 id。
const GitServiceID = "git-service"

// gitMaxMsg 是 job-service 接收 git-service 訊息的上限（結果 JSON 很小，這裡只是保險）。
const gitMaxMsg = 8 << 20

// GitOp 是 git.* 任務的處理器：以任務擁有者的身分呼叫 git-service 的 Run（串流進度），取消任務會取消 RPC，進而終止 git。
// git-service 是 always 服務，所以不需要 lease；Dial 會確保它已啟動。
type GitOp struct {
	// Op 是 git-service 的操作名稱：clone｜fetch｜pull｜push。
	Op     string
	Dial   func(ctx context.Context) (gitv1.GitServiceClient, error)
	Logger *slog.Logger
}

// NewGitOps 為四種任務類型各建立一個處理器，回傳 type → handler。
func NewGitOps(dial func(ctx context.Context) (gitv1.GitServiceClient, error), logger *slog.Logger) map[string]Handler {
	out := map[string]Handler{}
	for typ, op := range map[string]string{GitCloneType: "clone", GitFetchType: "fetch", GitPullType: "pull", GitPushType: "push"} {
		h := &GitOp{Op: op, Dial: dial, Logger: logger}
		out[typ] = h.Handle
	}
	return out
}

// Handle 實作 Handler。Gateway 提交時把 groups 覆寫為工作階段的群組；其餘參數原樣交給 git-service。
func (h *GitOp) Handle(ctx context.Context, j Job, report Report) (any, error) {
	params := map[string]json.RawMessage{}
	if len(j.Params) > 0 {
		if err := json.Unmarshal(j.Params, &params); err != nil || params == nil {
			return nil, errors.New("params must be a JSON object")
		}
	}
	var groups []string
	if raw, ok := params["groups"]; ok {
		_ = json.Unmarshal(raw, &groups)
		delete(params, "groups")
	}
	if !common.ValidUserID(j.Owner) {
		return nil, errors.New("job has no valid owner")
	}
	body, err := json.Marshal(params)
	if err != nil {
		return nil, err
	}
	principal := common.Principal{UserID: j.Owner, Groups: groups}

	report(0, "starting git "+h.Op)
	cl, err := h.Dial(ctx)
	if err != nil {
		return nil, gitJobError(err)
	}
	stream, err := cl.Run(rpc.OutgoingContext(ctx, principal), &gitv1.RunRequest{Op: h.Op, ParamsJson: string(body)}, grpc.MaxCallRecvMsgSize(gitMaxMsg))
	if err != nil {
		return nil, gitJobError(err)
	}
	var last *gitv1.RunResponse
	for {
		msg, err := stream.Recv()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			if ctx.Err() != nil {
				return nil, ctx.Err()
			}
			return nil, gitJobError(err)
		}
		last = msg
		if !msg.GetDone() {
			report(msg.GetProgress(), msg.GetMessage())
		}
	}
	if last == nil || !last.GetDone() {
		return nil, errors.New("git-service ended without a result")
	}
	if last.GetResultJson() == "" {
		return map[string]any{}, nil
	}
	return json.RawMessage(last.GetResultJson()), nil
}

// gitJobError 把 git-service 的錯誤轉成任務錯誤訊息：「[錯誤碼] 訊息」，不含內部細節。
func gitJobError(err error) error {
	if code, msg, _, ok := git.FromStatus(err); ok {
		return fmt.Errorf("[%s] %s", code, msg)
	}
	return friendly(err)
}
