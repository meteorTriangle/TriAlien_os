package sysinfo

import (
	"context"
	"log/slog"
	"sync"
	"time"

	"google.golang.org/protobuf/types/known/timestamppb"

	"webos/internal/eventbus"
	sysv1 "webos/internal/pb/webos/sys/v1"
	"webos/internal/rpc"
)

// SnapshotTopic 是取樣結果在匯流排上的主題；訊息資料為 Snapshot。
const SnapshotTopic = "sys.snapshot"

// Service 週期性取樣並以 gRPC 提供 SysService。
type Service struct {
	sysv1.UnimplementedSysServiceServer
	c        *Collector
	interval time.Duration
	bus      *eventbus.Bus
	logger   *slog.Logger

	mu     sync.Mutex
	latest Snapshot
}

// NewService 建立服務；呼叫 Run 開始取樣。
func NewService(c *Collector, interval time.Duration, logger *slog.Logger) *Service {
	if interval <= 0 {
		interval = 2 * time.Second
	}
	if logger == nil {
		logger = slog.New(slog.DiscardHandler)
	}
	return &Service{c: c, interval: interval, bus: eventbus.New(), logger: logger}
}

func (s *Service) sample() {
	snap := s.c.Sample()
	s.mu.Lock()
	s.latest = snap
	s.mu.Unlock()
	s.bus.Publish(SnapshotTopic, snap)
}

// Run 立即取樣一次，之後每個週期取樣並推送，直到 ctx 結束。
func (s *Service) Run(ctx context.Context) {
	s.sample()
	t := time.NewTicker(s.interval)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			s.sample()
		}
	}
}

// Latest 回傳最新取樣。
func (s *Service) Latest() Snapshot {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.latest
}

// Close 結束所有 Watch 串流。
func (s *Service) Close() { s.bus.Close() }

func (s *Service) Get(ctx context.Context, _ *sysv1.GetRequest) (*sysv1.GetResponse, error) {
	if _, err := rpc.RequirePrincipal(ctx); err != nil {
		return nil, err
	}
	return &sysv1.GetResponse{Snapshot: ToProto(s.Latest())}, nil
}

// Watch 先送出最新取樣，再推送每次新取樣；慢客戶端只會收到最新的一筆。
func (s *Service) Watch(_ *sysv1.WatchRequest, stream sysv1.SysService_WatchServer) error {
	ctx := stream.Context()
	if _, err := rpc.RequirePrincipal(ctx); err != nil {
		return err
	}
	sub := s.bus.Subscribe(eventbus.SubscribeOptions{Topics: []string{SnapshotTopic}, Buffer: 1, Policy: eventbus.DropOldest})
	defer sub.Close()
	if err := stream.SendHeader(nil); err != nil {
		return err
	}
	if latest := s.Latest(); !latest.Time.IsZero() {
		if err := stream.Send(&sysv1.WatchResponse{Snapshot: ToProto(latest)}); err != nil {
			return err
		}
	}
	for {
		select {
		case <-ctx.Done():
			return nil
		case m, ok := <-sub.C():
			if !ok {
				return nil
			}
			if err := stream.Send(&sysv1.WatchResponse{Snapshot: ToProto(m.Data.(Snapshot))}); err != nil {
				return err
			}
		}
	}
}

// ToProto 轉換 Snapshot。
func ToProto(s Snapshot) *sysv1.Snapshot {
	p := &sysv1.Snapshot{
		Time: timestamppb.New(s.Time), CpuPercent: s.CPUPercent, CpuCores: s.CPUCores, LoadAvg: s.LoadAvg,
		UptimeSeconds: s.UptimeSeconds,
		Memory: &sysv1.Memory{TotalBytes: s.Memory.Total, AvailableBytes: s.Memory.Available, UsedBytes: s.Memory.Used,
			SwapTotalBytes: s.Memory.SwapTotal, SwapUsedBytes: s.Memory.SwapUsed},
	}
	for _, d := range s.Disks {
		p.Disks = append(p.Disks, &sysv1.Disk{Name: d.Name, TotalBytes: d.Total, FreeBytes: d.Free, UsedBytes: d.Used})
	}
	for _, t := range s.Temperatures {
		p.Temperatures = append(p.Temperatures, &sysv1.Temperature{Name: t.Name, Celsius: t.Celsius})
	}
	for _, n := range s.Net {
		p.Net = append(p.Net, &sysv1.NetInterface{Name: n.Name, RxBytes: n.RxBytes, TxBytes: n.TxBytes, RxBytesPerSec: n.RxPerSec, TxBytesPerSec: n.TxPerSec})
	}
	return p
}

// FromProto 轉換 Snapshot（切片一律非 nil，JSON 輸出為 []）。
func FromProto(p *sysv1.Snapshot) Snapshot {
	m := p.GetMemory()
	s := Snapshot{
		Time: p.GetTime().AsTime(), CPUPercent: p.GetCpuPercent(),
		CPUCores: append([]float64{}, p.GetCpuCores()...), LoadAvg: append([]float64{}, p.GetLoadAvg()...),
		UptimeSeconds: p.GetUptimeSeconds(),
		Memory: Memory{Total: m.GetTotalBytes(), Available: m.GetAvailableBytes(), Used: m.GetUsedBytes(),
			SwapTotal: m.GetSwapTotalBytes(), SwapUsed: m.GetSwapUsedBytes()},
		Disks: []Disk{}, Temperatures: []Temperature{}, Net: []NetInterface{},
	}
	for _, d := range p.GetDisks() {
		s.Disks = append(s.Disks, Disk{Name: d.GetName(), Total: d.GetTotalBytes(), Free: d.GetFreeBytes(), Used: d.GetUsedBytes()})
	}
	for _, t := range p.GetTemperatures() {
		s.Temperatures = append(s.Temperatures, Temperature{Name: t.GetName(), Celsius: t.GetCelsius()})
	}
	for _, n := range p.GetNet() {
		s.Net = append(s.Net, NetInterface{Name: n.GetName(), RxBytes: n.GetRxBytes(), TxBytes: n.GetTxBytes(), RxPerSec: n.GetRxBytesPerSec(), TxPerSec: n.GetTxBytesPerSec()})
	}
	return s
}
