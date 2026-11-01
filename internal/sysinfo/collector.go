package sysinfo

import (
	"bytes"
	"io/fs"
	"os"
	"sync"
	"time"
)

// DiskSpec 指定要回報容量的目錄；Name 是對外顯示名稱（例如 volume 名稱），不揭露實體路徑。
type DiskSpec struct {
	Name string
	Dir  string
}

// Options 設定 Collector。
type Options struct {
	Proc  fs.FS // 預設 os.DirFS("/proc")
	Sys   fs.FS // 預設 os.DirFS("/sys")
	Disks []DiskSpec
	Now   func() time.Time
}

// Collector 取樣系統狀態；CPU 使用率與網路速率以前一次取樣的差值計算。
type Collector struct {
	opts Options

	mu        sync.Mutex
	prevTotal CPUTimes
	prevCores []CPUTimes
	prevNet   map[string]NetInterface
	prevTime  time.Time
	sampled   bool
}

// NewCollector 建立 Collector。
func NewCollector(o Options) *Collector {
	if o.Proc == nil {
		o.Proc = os.DirFS("/proc")
	}
	if o.Sys == nil {
		o.Sys = os.DirFS("/sys")
	}
	if o.Now == nil {
		o.Now = time.Now
	}
	return &Collector{opts: o}
}

// Sample 取樣一次。個別項目讀取失敗時該項留空，不影響其他項目。
func (c *Collector) Sample() Snapshot {
	c.mu.Lock()
	defer c.mu.Unlock()
	now := c.opts.Now()
	s := Snapshot{Time: now, CPUCores: []float64{}, LoadAvg: []float64{}, Disks: []Disk{}, Temperatures: []Temperature{}, Net: []NetInterface{}}

	if b, err := fs.ReadFile(c.opts.Proc, "stat"); err == nil {
		if total, cores, err := ParseProcStat(bytes.NewReader(b)); err == nil {
			if c.sampled {
				s.CPUPercent = cpuPercent(c.prevTotal, total)
			}
			for i, core := range cores {
				v := 0.0
				if c.sampled && i < len(c.prevCores) {
					v = cpuPercent(c.prevCores[i], core)
				}
				s.CPUCores = append(s.CPUCores, v)
			}
			c.prevTotal, c.prevCores = total, cores
		}
	}
	if b, err := fs.ReadFile(c.opts.Proc, "meminfo"); err == nil {
		s.Memory, _ = ParseMeminfo(bytes.NewReader(b))
	}
	if b, err := fs.ReadFile(c.opts.Proc, "loadavg"); err == nil {
		if l, err := ParseLoadAvg(bytes.NewReader(b)); err == nil {
			s.LoadAvg = l
		}
	}
	if b, err := fs.ReadFile(c.opts.Proc, "uptime"); err == nil {
		s.UptimeSeconds, _ = ParseUptime(bytes.NewReader(b))
	}
	if b, err := fs.ReadFile(c.opts.Proc, "net/dev"); err == nil {
		if nets, err := ParseNetDev(bytes.NewReader(b)); err == nil {
			dt := now.Sub(c.prevTime).Seconds()
			cur := make(map[string]NetInterface, len(nets))
			for i, n := range nets {
				if p, ok := c.prevNet[n.Name]; ok && c.sampled && dt > 0 && n.RxBytes >= p.RxBytes && n.TxBytes >= p.TxBytes {
					nets[i].RxPerSec = float64(n.RxBytes-p.RxBytes) / dt
					nets[i].TxPerSec = float64(n.TxBytes-p.TxBytes) / dt
				}
				cur[n.Name] = n
			}
			s.Net, c.prevNet = nets, cur
		}
	}
	s.Temperatures = append(s.Temperatures, ReadThermal(c.opts.Sys)...)
	for _, d := range c.opts.Disks {
		if disk, err := Statfs(d.Name, d.Dir); err == nil {
			s.Disks = append(s.Disks, disk)
		}
	}
	c.prevTime, c.sampled = now, true
	return s
}
