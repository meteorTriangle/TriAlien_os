package jobs

import (
	"context"
	"reflect"
	"testing"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	smv1 "webos/internal/pb/webos/servicemanager/v1"
)

func TestWithServicesHoldsLeasesForJobDuration(t *testing.T) {
	m := &fakeMgr{}
	h := WithServices(m, []string{"a-service", "b-service"}, nil, func(ctx context.Context, j Job, r Report) (any, error) {
		m.log("run")
		return "ok", nil
	})
	res, err := h(context.Background(), Job{ID: "j9", Owner: "bob"}, func(float64, string) {})
	if err != nil || res != "ok" {
		t.Fatal(res, err)
	}
	want := []string{
		"acquire:a-service:job:j9:a-service:bob", "acquire:b-service:job:j9:b-service:bob",
		"run", "release:job:j9:b-service", "release:job:j9:a-service",
	}
	if got := m.eventList(); !reflect.DeepEqual(got, want) {
		t.Fatalf("got %v", got)
	}
}

type failSecond struct{ *fakeMgr }

func (f failSecond) Acquire(ctx context.Context, in *smv1.AcquireRequest, o ...grpc.CallOption) (*smv1.AcquireResponse, error) {
	if in.GetService() == "b-service" {
		f.log("acquire-fail:" + in.GetService())
		return nil, status.Error(codes.ResourceExhausted, "budget")
	}
	return f.fakeMgr.Acquire(ctx, in, o...)
}

func TestWithServicesReleasesOnAcquireFailure(t *testing.T) {
	m := &fakeMgr{}
	h := WithServices(failSecond{m}, []string{"a-service", "b-service"}, nil, func(ctx context.Context, j Job, r Report) (any, error) {
		t.Fatal("handler must not run")
		return nil, nil
	})
	_, err := h(context.Background(), Job{ID: "j9", Owner: "bob"}, func(float64, string) {})
	if err == nil || err.Error() != "記憶體不足，請關閉其他 App" {
		t.Fatalf("err = %v", err)
	}
	want := []string{"acquire:a-service:job:j9:a-service:bob", "acquire-fail:b-service", "release:job:j9:a-service"}
	if got := m.eventList(); !reflect.DeepEqual(got, want) {
		t.Fatalf("got %v", got)
	}
}
