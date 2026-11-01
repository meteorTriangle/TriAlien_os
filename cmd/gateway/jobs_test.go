package main

import (
	"net/http"
	"testing"

	"webos/internal/jobs"
)

func TestJobsAPI(t *testing.T) {
	e := newWSEnv(t)
	a, b, r := e.alice, e.bob, e.root

	resp := a.do(http.MethodPost, "/api/jobs", map[string]any{"type": "demo.sleep", "params": map[string]any{"seconds": 30}})
	expectStatus(t, resp, http.StatusAccepted)
	j := decode[jobs.Job](t, resp)
	if j.Owner != "alice" || j.State != jobs.StateQueued || j.ID == "" {
		t.Fatalf("submit = %+v", j)
	}

	resp = a.do(http.MethodGet, "/api/jobs/"+j.ID, nil)
	expectStatus(t, resp, http.StatusOK)
	if g := decode[jobs.Job](t, resp); g.ID != j.ID || string(g.Params) != `{"seconds":30}` {
		t.Fatalf("get = %+v", g)
	}
	// 他人任務：不可見、不可取消（404，不洩漏存在）；admin 可見
	expectStatus(t, b.do(http.MethodGet, "/api/jobs/"+j.ID, nil), http.StatusNotFound)
	expectStatus(t, b.do(http.MethodPost, "/api/jobs/"+j.ID+"/cancel", nil), http.StatusNotFound)
	expectStatus(t, r.do(http.MethodGet, "/api/jobs/"+j.ID, nil), http.StatusOK)

	resp = b.do(http.MethodGet, "/api/jobs", nil)
	expectStatus(t, resp, http.StatusOK)
	if l := decode[struct{ Jobs []jobs.Job }](t, resp); len(l.Jobs) != 0 {
		t.Fatalf("bob list = %+v", l)
	}
	resp = a.do(http.MethodGet, "/api/jobs?limit=5", nil)
	expectStatus(t, resp, http.StatusOK)
	if l := decode[struct{ Jobs []jobs.Job }](t, resp); len(l.Jobs) != 1 {
		t.Fatalf("alice list = %+v", l)
	}

	resp = a.do(http.MethodPost, "/api/jobs/"+j.ID+"/cancel", nil)
	expectStatus(t, resp, http.StatusOK)
	deadline := 0
	for {
		resp = a.do(http.MethodGet, "/api/jobs/"+j.ID, nil)
		if decode[jobs.Job](t, resp).State == jobs.StateCanceled {
			break
		}
		if deadline++; deadline > 500 {
			t.Fatal("job not canceled")
		}
	}
	expectStatus(t, a.do(http.MethodPost, "/api/jobs/"+j.ID+"/cancel", nil), http.StatusConflict)
}

func TestJobsAPIErrors(t *testing.T) {
	e := newWSEnv(t)
	a := e.alice
	expectStatus(t, a.do(http.MethodPost, "/api/jobs", map[string]any{"type": "rm.rf"}), http.StatusBadRequest)
	expectStatus(t, a.do(http.MethodPost, "/api/jobs", map[string]any{"type": "demo.sleep", "params": map[string]any{"seconds": -1}}), http.StatusAccepted) // 參數由處理器驗證，任務失敗
	expectStatus(t, a.do(http.MethodPost, "/api/jobs", map[string]any{"type": "demo.sleep", "extra": 1}), http.StatusBadRequest)
	expectStatus(t, a.do(http.MethodPost, "/api/jobs", []byte("{")), http.StatusBadRequest)
	expectStatus(t, a.do(http.MethodGet, "/api/jobs/nope", nil), http.StatusNotFound)

	// 缺 CSRF 標頭
	req, _ := http.NewRequest(http.MethodPost, e.srv.URL+"/api/jobs", nil)
	resp, err := a.c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusForbidden {
		t.Fatalf("csrf: %d", resp.StatusCode)
	}
	anon := newClient(t, e.srv)
	expectStatus(t, anon.do(http.MethodGet, "/api/jobs", nil), http.StatusUnauthorized)

	e.stopJobs()
	expectStatus(t, a.do(http.MethodGet, "/api/jobs", nil), http.StatusServiceUnavailable)
}
