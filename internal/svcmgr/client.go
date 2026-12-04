package svcmgr

import (
	"context"
	"sync"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	smv1 "webos/internal/pb/webos/servicemanager/v1"
	"webos/internal/rpc"
)

// ErrMemoryMessage 是記憶體預算不足時呈現給使用者的訊息。
const ErrMemoryMessage = "記憶體不足，請關閉其他 App"

// FriendlyError 把 service-manager 的錯誤轉成可直接顯示給使用者的 gRPC status（訊息不含內部細節）。
func FriendlyError(err error) error {
	if err == nil {
		return nil
	}
	st, _ := status.FromError(err)
	switch st.Code() {
	case codes.ResourceExhausted:
		return status.Error(codes.ResourceExhausted, ErrMemoryMessage)
	case codes.DeadlineExceeded:
		return status.Error(codes.DeadlineExceeded, "服務啟動逾時，請稍後再試")
	case codes.Unavailable, codes.NotFound, codes.FailedPrecondition:
		return status.Error(st.Code(), "服務目前無法使用："+st.Message())
	}
	return err
}

// ServiceClient 是 Gateway／job-service 使用的客戶端：Ensure → 等 ready → 取得連線。
// 服務 socket 路徑由 manager（manifest）回報，呼叫端不得自行寫死。
type ServiceClient struct {
	Mgr smv1.ServiceManagerServiceClient

	mu    sync.Mutex
	conns map[string]*grpc.ClientConn // 以 socket 路徑為鍵
}

// NewServiceClient 建立客戶端。
func NewServiceClient(mgr smv1.ServiceManagerServiceClient) *ServiceClient {
	return &ServiceClient{Mgr: mgr, conns: map[string]*grpc.ClientConn{}}
}

// Conn 確保服務 ready 並回傳連線（連線快取並重用）。
func (c *ServiceClient) Conn(ctx context.Context, id string) (*grpc.ClientConn, error) {
	resp, err := c.Mgr.Ensure(ctx, &smv1.EnsureRequest{Service: id})
	if err != nil {
		return nil, err
	}
	return c.Dial(resp.GetInfo().GetSocket())
}

// Dial 回傳（快取並重用）到 socket 的連線；socket 必須來自 service-manager 的回應。
func (c *ServiceClient) Dial(socket string) (*grpc.ClientConn, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if conn := c.conns[socket]; conn != nil {
		return conn, nil
	}
	conn, err := rpc.DialAddr(socket)
	if err != nil {
		return nil, err
	}
	c.conns[socket] = conn
	return conn, nil
}

// ensureFresh 是 Lazy 連線在成功 Ensure 後跳過下一次 Ensure 的時間；服務在這段時間內停止時，
// 呼叫會以 Unavailable 失敗，下一次呼叫（超過此時間）再由 Ensure 重新啟動。
const ensureFresh = 2 * time.Second

// Lazy 回傳一個 grpc.ClientConnInterface：每次呼叫前先 Ensure 服務（等它 ready），再使用 manager
// 回報的 socket。可直接傳給產生的 NewXxxClient；建立時不連線，服務停止時下一次呼叫會把它啟動。
func (c *ServiceClient) Lazy(id string) grpc.ClientConnInterface {
	return &lazyConn{c: c, id: id}
}

type lazyConn struct {
	c  *ServiceClient
	id string

	mu     sync.Mutex
	conn   *grpc.ClientConn
	freshT time.Time
}

func (l *lazyConn) get(ctx context.Context) (*grpc.ClientConn, error) {
	l.mu.Lock()
	if l.conn != nil && time.Since(l.freshT) < ensureFresh {
		conn := l.conn
		l.mu.Unlock()
		return conn, nil
	}
	l.mu.Unlock()
	conn, err := l.c.Conn(ctx, l.id)
	if err != nil {
		return nil, FriendlyError(err)
	}
	l.mu.Lock()
	l.conn, l.freshT = conn, time.Now()
	l.mu.Unlock()
	return conn, nil
}

func (l *lazyConn) Invoke(ctx context.Context, method string, args, reply any, opts ...grpc.CallOption) error {
	conn, err := l.get(ctx)
	if err != nil {
		return err
	}
	return conn.Invoke(ctx, method, args, reply, opts...)
}

func (l *lazyConn) NewStream(ctx context.Context, desc *grpc.StreamDesc, method string, opts ...grpc.CallOption) (grpc.ClientStream, error) {
	conn, err := l.get(ctx)
	if err != nil {
		return nil, err
	}
	return conn.NewStream(ctx, desc, method, opts...)
}

// Close 關閉所有快取的連線。
func (c *ServiceClient) Close() {
	c.mu.Lock()
	defer c.mu.Unlock()
	for k, conn := range c.conns {
		conn.Close()
		delete(c.conns, k)
	}
}
