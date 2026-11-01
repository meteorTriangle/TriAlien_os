// Package term 以 pty 提供互動式 shell（TermService），僅限 admin。
package term

import (
	"errors"
	"log/slog"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/creack/pty"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	termv1 "webos/internal/pb/webos/term/v1"
	"webos/internal/rpc"
)

const (
	maxDim        = 1000
	readBuf       = 32 << 10
	killGrace     = 2 * time.Second
	drainTimeout  = 500 * time.Millisecond
	ReasonExited  = "exited"
	ReasonIdle    = "idle_timeout"
	ReasonClosed  = "closed"
	defaultMaxSes = 8
)

// Options 設定終端機服務。
type Options struct {
	Shell       string
	IdleTimeout time.Duration // 雙向都沒有資料的時間超過此值即結束；0 表示不逾時
	MaxSessions int           // 同時開啟的上限；0 表示預設 8
	Dir         string        // 起始目錄；空字串表示服務帳號的家目錄
	Logger      *slog.Logger
}

// Server 實作 termv1.TermServiceServer。
type Server struct {
	termv1.UnimplementedTermServiceServer
	opts Options
	sem  chan struct{}
	done chan struct{}
	once sync.Once
}

// New 建立服務；Shell 必須是可執行檔。
func New(o Options) (*Server, error) {
	if o.Shell == "" {
		return nil, errors.New("term: shell not configured")
	}
	if _, err := exec.LookPath(o.Shell); err != nil {
		return nil, err
	}
	if o.MaxSessions <= 0 {
		o.MaxSessions = defaultMaxSes
	}
	if o.Logger == nil {
		o.Logger = slog.New(slog.DiscardHandler)
	}
	if o.Dir == "" {
		o.Dir, _ = os.UserHomeDir()
		if o.Dir == "" {
			o.Dir = "/"
		}
	}
	return &Server{opts: o, sem: make(chan struct{}, o.MaxSessions), done: make(chan struct{})}, nil
}

// Close 結束所有工作階段（服務關閉時呼叫，讓 GracefulStop 不被卡住）。
func (s *Server) Close() { s.once.Do(func() { close(s.done) }) }

// env 建立最小環境變數，不繼承服務行程的其他變數（避免洩漏設定或機密）。
func (s *Server) env() []string {
	env := []string{"TERM=xterm-256color", "COLORTERM=truecolor", "HOME=" + s.opts.Dir, "SHELL=" + s.opts.Shell}
	for _, k := range []string{"USER", "LOGNAME", "LANG"} {
		if v, ok := os.LookupEnv(k); ok {
			env = append(env, k+"="+v)
		}
	}
	path, ok := os.LookupEnv("PATH")
	if !ok {
		path = "/usr/local/bin:/usr/bin:/bin"
	}
	return append(env, "PATH="+path)
}

func winsize(sz *termv1.Size) (*pty.Winsize, error) {
	if sz == nil || sz.GetCols() == 0 || sz.GetRows() == 0 || sz.GetCols() > maxDim || sz.GetRows() > maxDim {
		return nil, status.Error(codes.InvalidArgument, "invalid terminal size")
	}
	return &pty.Winsize{Cols: uint16(sz.GetCols()), Rows: uint16(sz.GetRows())}, nil
}

// signalSession 對工作階段 sid 中的所有行程送出訊號。互動式 shell 會把背景工作放到獨立的行程群組，
// 因此只對行程群組送訊號不夠。核心在 sid 仍被使用時不會重複分配該 PID，所以不會誤殺其他行程。
func signalSession(sid int, sig syscall.Signal) {
	ents, err := os.ReadDir("/proc")
	if err != nil {
		_ = syscall.Kill(-sid, sig)
		return
	}
	for _, e := range ents {
		pid, err := strconv.Atoi(e.Name())
		if err != nil {
			continue
		}
		if s, ok := sessionOf(pid); ok && s == sid {
			_ = syscall.Kill(pid, sig)
		}
	}
}

// sessionOf 從 /proc/<pid>/stat 讀取 session id（comm 後的第 4 個欄位）。
func sessionOf(pid int) (int, bool) {
	b, err := os.ReadFile("/proc/" + strconv.Itoa(pid) + "/stat")
	if err != nil {
		return 0, false
	}
	return parseStatSession(string(b))
}

func parseStatSession(stat string) (int, bool) {
	i := strings.LastIndexByte(stat, ')')
	if i < 0 {
		return 0, false
	}
	// ") state ppid pgrp session ..."
	f := strings.Fields(stat[i+1:])
	if len(f) < 4 {
		return 0, false
	}
	sid, err := strconv.Atoi(f[3])
	return sid, err == nil
}

// Session 處理一個終端機工作階段。
func (s *Server) Session(stream termv1.TermService_SessionServer) error {
	ctx := stream.Context()
	p, err := rpc.RequirePrincipal(ctx)
	if err != nil {
		return err
	}
	if !p.IsAdmin() {
		s.opts.Logger.Warn("terminal denied", "user", p.UserID)
		return status.Error(codes.PermissionDenied, "terminal requires admin")
	}
	select {
	case s.sem <- struct{}{}:
		defer func() { <-s.sem }()
	default:
		return status.Error(codes.ResourceExhausted, "too many terminal sessions")
	}
	first, err := stream.Recv()
	if err != nil {
		return err
	}
	ws, err := winsize(first.GetOpen())
	if err != nil {
		return err
	}

	cmd := exec.Command(s.opts.Shell)
	cmd.Env = s.env()
	cmd.Dir = s.opts.Dir
	f, err := pty.StartWithSize(cmd, ws) // Setsid：shell 是新工作階段與行程群組的 leader
	if err != nil {
		s.opts.Logger.Error("start terminal", "err", err)
		return status.Error(codes.Internal, "cannot start shell")
	}
	pid := cmd.Process.Pid
	start := time.Now()
	s.opts.Logger.Info("terminal opened", "user", p.UserID, "pid", pid)

	var lastActive atomic.Int64
	touch := func() { lastActive.Store(time.Now().UnixNano()) }
	touch()

	exited := make(chan struct{})
	var waitErr error
	go func() { waitErr = cmd.Wait(); close(exited) }()

	var killOnce sync.Once
	kill := func() {
		killOnce.Do(func() {
			// 對整個工作階段送 SIGHUP（如同關閉終端機），寬限後對 shell 行程群組 SIGKILL。
			signalSession(pid, syscall.SIGHUP)
			go func() {
				select {
				case <-exited:
				case <-time.After(killGrace):
					_ = syscall.Kill(-pid, syscall.SIGKILL)
				}
			}()
		})
	}

	outDone := make(chan struct{})
	go func() {
		defer close(outDone)
		buf := make([]byte, readBuf)
		for {
			n, err := f.Read(buf)
			if n > 0 {
				touch()
				if serr := stream.Send(&termv1.SessionResponse{Msg: &termv1.SessionResponse_Output{Output: append([]byte(nil), buf[:n]...)}}); serr != nil {
					kill()
					return
				}
			}
			if err != nil {
				return
			}
		}
	}()

	go func() {
		for {
			req, err := stream.Recv()
			if err != nil {
				kill() // 客戶端離開
				return
			}
			switch m := req.GetMsg().(type) {
			case *termv1.SessionRequest_Input:
				touch()
				if _, err := f.Write(m.Input); err != nil {
					return
				}
			case *termv1.SessionRequest_Resize:
				if ws, err := winsize(m.Resize); err == nil {
					touch()
					_ = pty.Setsize(f, ws)
				}
			}
		}
	}()

	reason := ReasonExited
	var tick <-chan time.Time
	if s.opts.IdleTimeout > 0 {
		t := time.NewTicker(min(s.opts.IdleTimeout/4, time.Second))
		defer t.Stop()
		tick = t.C
	}
wait:
	for {
		select {
		case <-exited:
			break wait
		case <-ctx.Done():
			reason = ReasonClosed
			kill()
		case <-s.done:
			reason = ReasonClosed
			kill()
		case <-tick:
			if time.Since(time.Unix(0, lastActive.Load())) > s.opts.IdleTimeout {
				reason = ReasonIdle
				kill()
			}
		}
	}
	// shell 已結束：停用 kill（pid 已回收），結束仍佔用此 pty 的背景行程，讀完剩餘輸出後關閉 pty。
	killOnce.Do(func() {})
	signalSession(pid, syscall.SIGHUP)
	select {
	case <-outDone:
	case <-time.After(drainTimeout):
	}
	f.Close()
	<-outDone

	code := 0
	var ee *exec.ExitError
	if errors.As(waitErr, &ee) {
		code = ee.ExitCode()
	}
	s.opts.Logger.Info("terminal closed", "user", p.UserID, "pid", pid, "reason", reason, "code", code, "duration", time.Since(start).Round(time.Second).String())
	if ctx.Err() != nil {
		return nil
	}
	_ = stream.Send(&termv1.SessionResponse{Msg: &termv1.SessionResponse_Exit{Exit: &termv1.Exit{Code: int32(code), Reason: reason}}})
	return nil
}
