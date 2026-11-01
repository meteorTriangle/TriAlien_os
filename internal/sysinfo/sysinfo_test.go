package sysinfo

import (
	"context"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	"webos/internal/common"
	sysv1 "webos/internal/pb/webos/sys/v1"
	"webos/internal/rpc"
)

const procStat1 = `cpu  100 0 100 800 0 0 0 0 0 0
cpu0 50 0 50 400 0 0 0 0 0 0
cpu1 50 0 50 400 0 0 0 0 0 0
intr 12345
ctxt 999
`

// 第二次：整體 +100 busy +100 idle（50%）；cpu0 全忙，cpu1 全閒
const procStat2 = `cpu  200 0 100 900 0 0 0 0 10 10
cpu0 150 0 50 400 0 0 0 0 0 0
cpu1 50 0 50 500 0 0 0 0 0 0
`

const meminfo = `MemTotal:        4000000 kB
MemFree:          500000 kB
MemAvailable:    3000000 kB
Buffers:          100000 kB
SwapTotal:       1000000 kB
SwapFree:         250000 kB
garbage line
`

const netdev1 = `Inter-|   Receive                                                |  Transmit
 face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed
    lo: 999 1 0 0 0 0 0 0 999 1 0 0 0 0 0 0
  wlan0: 1000 10 0 0 0 0 0 0 2000 20 0 0 0 0 0 0
  eth0: 5000 10 0 0 0 0 0 0 7000 20 0 0 0 0 0 0
`

const netdev2 = `  eth0: 7000 10 0 0 0 0 0 0 8000 20 0 0 0 0 0 0
  wlan0: 500 10 0 0 0 0 0 0 2000 20 0 0 0 0 0 0
`

func TestParseProcStat(t *testing.T) {
	total, cores, err := ParseProcStat(strings.NewReader(procStat1))
	if err != nil || total.Total != 1000 || total.Idle != 800 || len(cores) != 2 {
		t.Fatalf("%+v %+v %v", total, cores, err)
	}
	// guest/guest_nice 不重複計入
	total2, _, _ := ParseProcStat(strings.NewReader(procStat2))
	if total2.Total != 1200 {
		t.Fatalf("total2 = %d", total2.Total)
	}
	if p := cpuPercent(total, total2); p != 50 {
		t.Fatalf("cpu%% = %v", p)
	}
	if p := cpuPercent(total2, total); p != 0 { // 計數器倒退
		t.Fatalf("backwards = %v", p)
	}
	for _, bad := range []string{"", "intr 1\n", "cpu a b c d e\n"} {
		if _, _, err := ParseProcStat(strings.NewReader(bad)); err == nil {
			t.Errorf("accepted %q", bad)
		}
	}
}

func TestParseMeminfo(t *testing.T) {
	m, err := ParseMeminfo(strings.NewReader(meminfo))
	if err != nil {
		t.Fatal(err)
	}
	want := Memory{Total: 4000000 * 1024, Available: 3000000 * 1024, Used: 1000000 * 1024, SwapTotal: 1000000 * 1024, SwapUsed: 750000 * 1024}
	if m != want {
		t.Fatalf("%+v", m)
	}
	// 沒有 MemAvailable 的舊核心
	m, _ = ParseMeminfo(strings.NewReader("MemTotal: 100 kB\nMemFree: 10 kB\nBuffers: 5 kB\nCached: 5 kB\n"))
	if m.Available != 20*1024 || m.Used != 80*1024 {
		t.Fatalf("%+v", m)
	}
	// 異常值不得產生下溢
	m, _ = ParseMeminfo(strings.NewReader("MemTotal: 10 kB\nMemAvailable: 99 kB\nSwapTotal: 1 kB\nSwapFree: 5 kB\n"))
	if m.Used != 0 || m.SwapUsed != 0 {
		t.Fatalf("%+v", m)
	}
	if _, err := ParseMeminfo(strings.NewReader("nothing")); err == nil {
		t.Fatal("accepted missing MemTotal")
	}
}

func TestParseNetDevLoadUptime(t *testing.T) {
	n, err := ParseNetDev(strings.NewReader(netdev1))
	if err != nil || len(n) != 2 || n[0].Name != "eth0" || n[0].RxBytes != 5000 || n[0].TxBytes != 7000 || n[1].Name != "wlan0" {
		t.Fatalf("%+v %v", n, err)
	}
	l, err := ParseLoadAvg(strings.NewReader("0.50 1.25 2.00 1/123 4567\n"))
	if err != nil || l[0] != 0.5 || l[2] != 2 {
		t.Fatalf("%v %v", l, err)
	}
	for _, bad := range []string{"", "1 2", "a b c"} {
		if _, err := ParseLoadAvg(strings.NewReader(bad)); err == nil {
			t.Errorf("loadavg accepted %q", bad)
		}
	}
	u, err := ParseUptime(strings.NewReader("12345.67 999.00\n"))
	if err != nil || u != 12345.67 {
		t.Fatalf("%v %v", u, err)
	}
	if _, err := ParseUptime(strings.NewReader("")); err == nil {
		t.Fatal("uptime accepted empty")
	}
}

func TestReadThermal(t *testing.T) {
	sys := fstest.MapFS{
		"class/thermal/thermal_zone0/temp": {Data: []byte("48312\n")},
		"class/thermal/thermal_zone0/type": {Data: []byte("cpu-thermal\n")},
		"class/thermal/thermal_zone1/temp": {Data: []byte("garbage")},
		"class/thermal/thermal_zone2/temp": {Data: []byte("-5000")},
	}
	got := ReadThermal(sys)
	if len(got) != 2 || got[0] != (Temperature{"cpu-thermal", 48.312}) || got[1] != (Temperature{"thermal_zone2", -5}) {
		t.Fatalf("%+v", got)
	}
	if got := ReadThermal(fstest.MapFS{}); len(got) != 0 {
		t.Fatalf("%+v", got)
	}
}

func TestStatfs(t *testing.T) {
	d, err := Statfs("data", t.TempDir())
	if err != nil || d.Name != "data" || d.Total == 0 || d.Free > d.Total || d.Used > d.Total {
		t.Fatalf("%+v %v", d, err)
	}
	if _, err := Statfs("x", "/nonexistent/path"); err == nil {
		t.Fatal("expected error")
	}
}

func TestCollectorRates(t *testing.T) {
	proc := fstest.MapFS{
		"stat":    {Data: []byte(procStat1)},
		"meminfo": {Data: []byte(meminfo)},
		"loadavg": {Data: []byte("1 2 3 1/1 1")},
		"uptime":  {Data: []byte("100.5 1")},
		"net/dev": {Data: []byte(netdev1)},
	}
	now := time.Unix(1000, 0)
	c := NewCollector(Options{Proc: proc, Sys: fstest.MapFS{}, Disks: []DiskSpec{{"data", t.TempDir()}, {"gone", "/nonexistent"}}, Now: func() time.Time { return now }})
	s := c.Sample()
	if s.CPUPercent != 0 || len(s.CPUCores) != 2 || s.Memory.Total == 0 || s.UptimeSeconds != 100.5 || len(s.Disks) != 1 || s.Net[0].RxPerSec != 0 {
		t.Fatalf("first sample %+v", s)
	}
	proc["stat"] = &fstest.MapFile{Data: []byte(procStat2)}
	proc["net/dev"] = &fstest.MapFile{Data: []byte(netdev2)}
	now = now.Add(2 * time.Second)
	s = c.Sample()
	if s.CPUPercent != 50 || s.CPUCores[0] != 100 || s.CPUCores[1] != 0 {
		t.Fatalf("cpu %v %v", s.CPUPercent, s.CPUCores)
	}
	if s.Net[0].Name != "eth0" || s.Net[0].RxPerSec != 1000 || s.Net[0].TxPerSec != 500 {
		t.Fatalf("eth0 %+v", s.Net[0])
	}
	if s.Net[1].RxPerSec != 0 { // 計數器重置（介面重新啟動）不得產生巨大速率
		t.Fatalf("wlan0 %+v", s.Net[1])
	}
	// 所有來源都不存在時仍回傳有效（空）結果
	empty := NewCollector(Options{Proc: fstest.MapFS{}, Sys: fstest.MapFS{}}).Sample()
	if empty.CPUCores == nil || empty.Net == nil || empty.Disks == nil || empty.Temperatures == nil {
		t.Fatal("nil slices would encode as null")
	}
}

func TestCollectorRealSystem(t *testing.T) {
	c := NewCollector(Options{})
	c.Sample()
	time.Sleep(50 * time.Millisecond)
	s := c.Sample()
	if s.Memory.Total == 0 || len(s.CPUCores) == 0 || s.UptimeSeconds <= 0 || s.CPUPercent < 0 || s.CPUPercent > 100 {
		t.Fatalf("%+v", s)
	}
}

func TestProtoRoundTrip(t *testing.T) {
	s := Snapshot{Time: time.Unix(5, 0).UTC(), CPUPercent: 12.5, CPUCores: []float64{1, 2}, LoadAvg: []float64{1, 2, 3},
		UptimeSeconds: 9, Memory: Memory{1, 2, 3, 4, 5}, Disks: []Disk{{"d", 1, 2, 3}},
		Temperatures: []Temperature{{"t", 40}}, Net: []NetInterface{{"eth0", 1, 2, 3, 4}}}
	g := FromProto(ToProto(s))
	if !g.Time.Equal(s.Time) || g.CPUPercent != 12.5 || g.Memory != s.Memory || g.Disks[0] != s.Disks[0] || g.Temperatures[0] != s.Temperatures[0] || g.Net[0] != s.Net[0] || len(g.LoadAvg) != 3 {
		t.Fatalf("%+v", g)
	}
	if e := FromProto(&sysv1.Snapshot{}); e.CPUCores == nil || e.Disks == nil {
		t.Fatal("nil slices")
	}
}

func TestServiceGRPC(t *testing.T) {
	proc := fstest.MapFS{"stat": {Data: []byte(procStat1)}, "meminfo": {Data: []byte(meminfo)}}
	svc := NewService(NewCollector(Options{Proc: proc, Sys: fstest.MapFS{}}), 20*time.Millisecond, nil)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go svc.Run(ctx)

	sd, _ := os.MkdirTemp("", "sys")
	defer os.RemoveAll(sd)
	ln, err := rpc.Listen(filepath.Join(sd, "sys.sock"))
	if err != nil {
		t.Fatal(err)
	}
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	srv := grpc.NewServer(rpc.ServerOptions(logger)...)
	sysv1.RegisterSysServiceServer(srv, svc)
	go srv.Serve(ln)
	defer srv.Stop()
	conn, err := rpc.Dial(filepath.Join(sd, "sys.sock"))
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	cl := sysv1.NewSysServiceClient(conn)

	if _, err := cl.Get(context.Background(), &sysv1.GetRequest{}); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("anonymous get: %v", err)
	}
	user := rpc.OutgoingContext(context.Background(), common.Principal{UserID: "alice", Groups: []string{"users"}})
	st, err := cl.Watch(user, &sysv1.WatchRequest{})
	if err != nil {
		t.Fatal(err)
	}
	var last time.Time
	for i := range 3 {
		r, err := st.Recv()
		if err != nil {
			t.Fatal(err)
		}
		ts := r.GetSnapshot().GetTime().AsTime()
		if i > 0 && !ts.After(last) {
			t.Fatalf("snapshot %d not newer", i)
		}
		last = ts
	}
	g, err := cl.Get(user, &sysv1.GetRequest{})
	if err != nil || g.GetSnapshot().GetMemory().GetTotalBytes() != 4000000*1024 {
		t.Fatalf("get = %v, %v", g, err)
	}
	svc.Close() // 結束 Watch
	for {
		if _, err := st.Recv(); err != nil {
			if err != io.EOF {
				t.Fatalf("stream end: %v", err)
			}
			break
		}
	}
}
