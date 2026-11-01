package main

import (
	"encoding/json"
	"net/http"
	"strconv"
	"strings"

	"webos/internal/jobs"
	jobv1 "webos/internal/pb/webos/job/v1"
	"webos/internal/rpc"
)

func jobList(in []*jobv1.Job) []jobs.Job {
	out := make([]jobs.Job, len(in))
	for i, j := range in {
		out[i] = jobs.FromProto(j)
	}
	return out
}

func (g *gateway) handleJobSubmit(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Type   string          `json:"type"`
		Params json.RawMessage `json:"params"`
	}
	if !decodeJSON(w, r, &b) {
		return
	}
	p := principalFrom(r.Context())
	params := b.Params
	if strings.HasPrefix(b.Type, "eda.") || strings.HasPrefix(b.Type, "git.") {
		var err error
		if params, err = withGroups(params, p.Groups); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
	}
	ctx := rpc.OutgoingContext(r.Context(), p)
	resp, err := g.jobs.Submit(ctx, &jobv1.SubmitRequest{Type: b.Type, Params: string(params)})
	if err != nil {
		g.rpcError(w, r, err)
		return
	}
	writeJSON(w, http.StatusAccepted, jobs.FromProto(resp.GetJob()))
}

func (g *gateway) handleJobList(w http.ResponseWriter, r *http.Request) {
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	ctx := rpc.OutgoingContext(r.Context(), principalFrom(r.Context()))
	resp, err := g.jobs.List(ctx, &jobv1.ListRequest{Limit: int32(min(max(limit, 0), 1000))})
	if err != nil {
		g.rpcError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"jobs": jobList(resp.GetJobs())})
}

func (g *gateway) handleJobGet(w http.ResponseWriter, r *http.Request) {
	ctx := rpc.OutgoingContext(r.Context(), principalFrom(r.Context()))
	resp, err := g.jobs.Get(ctx, &jobv1.GetRequest{Id: r.PathValue("id")})
	if err != nil {
		g.rpcError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, jobs.FromProto(resp.GetJob()))
}

func (g *gateway) handleJobCancel(w http.ResponseWriter, r *http.Request) {
	ctx := rpc.OutgoingContext(r.Context(), principalFrom(r.Context()))
	resp, err := g.jobs.Cancel(ctx, &jobv1.CancelRequest{Id: r.PathValue("id")})
	if err != nil {
		g.rpcError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, jobs.FromProto(resp.GetJob()))
}
