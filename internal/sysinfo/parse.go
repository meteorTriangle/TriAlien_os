// Package sysinfo 讀取 Linux 的 /proc、/sys 與 statfs 取得系統資源使用狀況。
// 解析函式接受 io.Reader／fs.FS，方便以固定資料測試。
package sysinfo

import (
	"bufio"
	"errors"
	"io"
	"io/fs"
	"path"
	"sort"
	"strconv"
	"strings"
	"syscall"
	"time"
)

// Snapshot 是一次取樣結果。
type Snapshot struct {
	Time          time.Time      `json:"time"`
	CPUPercent    float64        `json:"cpu_percent"`
	CPUCores      []float64      `json:"cpu_cores"`
	LoadAvg       []float64      `json:"load_avg"`
	UptimeSeconds float64        `json:"uptime_seconds"`
	Memory        Memory         `json:"memory"`
	Disks         []Disk         `json:"disks"`
	Temperatures  []Temperature  `json:"temperatures"`
	Net           []NetInterface `json:"net"`
}

type Memory struct {
	Total     uint64 `json:"total_bytes"`
	Available uint64 `json:"available_bytes"`
	Used      uint64 `json:"used_bytes"`
	SwapTotal uint64 `json:"swap_total_bytes"`
	SwapUsed  uint64 `json:"swap_used_bytes"`
}

type Disk struct {
	Name  string `json:"name"`
	Total uint64 `json:"total_bytes"`
	Free  uint64 `json:"free_bytes"`
	Used  uint64 `json:"used_bytes"`
}

type Temperature struct {
	Name    string  `json:"name"`
	Celsius float64 `json:"celsius"`
}

type NetInterface struct {
	Name     string  `json:"name"`
	RxBytes  uint64  `json:"rx_bytes"`
	TxBytes  uint64  `json:"tx_bytes"`
	RxPerSec float64 `json:"rx_bytes_per_sec"`
	TxPerSec float64 `json:"tx_bytes_per_sec"`
}

// CPUTimes 是 /proc/stat 一列 cpu 的累計 jiffies。
type CPUTimes struct {
	Idle, Total uint64
}

// ParseProcStat 解析 /proc/stat，回傳整體與各核心的 CPU 時間。
func ParseProcStat(r io.Reader) (total CPUTimes, cores []CPUTimes, err error) {
	sc := bufio.NewScanner(r)
	found := false
	for sc.Scan() {
		f := strings.Fields(sc.Text())
		if len(f) < 5 || !strings.HasPrefix(f[0], "cpu") {
			continue
		}
		var t CPUTimes
		for i, s := range f[1:] {
			v, err := strconv.ParseUint(s, 10, 64)
			if err != nil {
				return CPUTimes{}, nil, errors.New("sysinfo: malformed /proc/stat")
			}
			// user nice system idle iowait irq softirq steal guest guest_nice；
			// guest 已計入 user，不重複加總。
			if i >= 8 {
				break
			}
			t.Total += v
			if i == 3 || i == 4 {
				t.Idle += v
			}
		}
		if f[0] == "cpu" {
			total, found = t, true
		} else {
			cores = append(cores, t)
		}
	}
	if err := sc.Err(); err != nil {
		return CPUTimes{}, nil, err
	}
	if !found {
		return CPUTimes{}, nil, errors.New("sysinfo: no cpu line in /proc/stat")
	}
	return total, cores, nil
}

// cpuPercent 由兩次取樣計算使用率（0..100）。
func cpuPercent(prev, cur CPUTimes) float64 {
	if cur.Total <= prev.Total || cur.Idle < prev.Idle {
		return 0
	}
	dt := float64(cur.Total - prev.Total)
	di := float64(cur.Idle - prev.Idle)
	return min(max((dt-di)/dt*100, 0), 100)
}

// ParseMeminfo 解析 /proc/meminfo。
func ParseMeminfo(r io.Reader) (Memory, error) {
	vals := map[string]uint64{}
	sc := bufio.NewScanner(r)
	for sc.Scan() {
		k, rest, ok := strings.Cut(sc.Text(), ":")
		if !ok {
			continue
		}
		f := strings.Fields(rest)
		if len(f) == 0 {
			continue
		}
		v, err := strconv.ParseUint(f[0], 10, 64)
		if err != nil {
			continue
		}
		if len(f) > 1 && f[1] == "kB" {
			v *= 1024
		}
		vals[k] = v
	}
	if err := sc.Err(); err != nil {
		return Memory{}, err
	}
	total, ok := vals["MemTotal"]
	if !ok {
		return Memory{}, errors.New("sysinfo: no MemTotal in /proc/meminfo")
	}
	avail, ok := vals["MemAvailable"]
	if !ok { // 舊核心：近似值
		avail = vals["MemFree"] + vals["Buffers"] + vals["Cached"]
	}
	avail = min(avail, total)
	m := Memory{Total: total, Available: avail, Used: total - avail, SwapTotal: vals["SwapTotal"]}
	if free := vals["SwapFree"]; free <= m.SwapTotal {
		m.SwapUsed = m.SwapTotal - free
	}
	return m, nil
}

// ParseNetDev 解析 /proc/net/dev（略過 lo），依名稱排序。
func ParseNetDev(r io.Reader) ([]NetInterface, error) {
	var out []NetInterface
	sc := bufio.NewScanner(r)
	for sc.Scan() {
		name, rest, ok := strings.Cut(sc.Text(), ":")
		if !ok {
			continue
		}
		name = strings.TrimSpace(name)
		f := strings.Fields(rest)
		if name == "lo" || len(f) < 9 {
			continue
		}
		rx, err1 := strconv.ParseUint(f[0], 10, 64)
		tx, err2 := strconv.ParseUint(f[8], 10, 64)
		if err1 != nil || err2 != nil {
			continue
		}
		out = append(out, NetInterface{Name: name, RxBytes: rx, TxBytes: tx})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out, sc.Err()
}

// ParseLoadAvg 解析 /proc/loadavg 的前三個數字。
func ParseLoadAvg(r io.Reader) ([]float64, error) {
	b, err := io.ReadAll(io.LimitReader(r, 4096))
	if err != nil {
		return nil, err
	}
	f := strings.Fields(string(b))
	if len(f) < 3 {
		return nil, errors.New("sysinfo: malformed /proc/loadavg")
	}
	out := make([]float64, 3)
	for i := range out {
		if out[i], err = strconv.ParseFloat(f[i], 64); err != nil {
			return nil, errors.New("sysinfo: malformed /proc/loadavg")
		}
	}
	return out, nil
}

// ParseUptime 解析 /proc/uptime 的第一個數字（秒）。
func ParseUptime(r io.Reader) (float64, error) {
	b, err := io.ReadAll(io.LimitReader(r, 4096))
	if err != nil {
		return 0, err
	}
	f := strings.Fields(string(b))
	if len(f) == 0 {
		return 0, errors.New("sysinfo: malformed /proc/uptime")
	}
	return strconv.ParseFloat(f[0], 64)
}

// ReadThermal 讀取 sysfs（根目錄為 /sys）下 class/thermal/thermal_zone*/{type,temp}。
// 讀不到的 zone 會被略過；沒有任何 zone（例如虛擬機）時回傳空切片。
func ReadThermal(sysfs fs.FS) []Temperature {
	zones, _ := fs.Glob(sysfs, "class/thermal/thermal_zone*")
	var out []Temperature
	for _, z := range zones {
		raw, err := fs.ReadFile(sysfs, path.Join(z, "temp"))
		if err != nil {
			continue
		}
		milli, err := strconv.ParseInt(strings.TrimSpace(string(raw)), 10, 64)
		if err != nil {
			continue
		}
		name := path.Base(z)
		if t, err := fs.ReadFile(sysfs, path.Join(z, "type")); err == nil {
			if s := strings.TrimSpace(string(t)); s != "" && len(s) <= 64 {
				name = s
			}
		}
		out = append(out, Temperature{Name: name, Celsius: float64(milli) / 1000})
	}
	return out
}

// Statfs 回傳 dir 所在檔案系統的容量（以一般使用者可用空間計算 free）。
func Statfs(name, dir string) (Disk, error) {
	var st syscall.Statfs_t
	if err := syscall.Statfs(dir, &st); err != nil {
		return Disk{}, err
	}
	bs := uint64(st.Bsize)
	total := st.Blocks * bs
	free := st.Bavail * bs
	used := total - st.Bfree*bs
	return Disk{Name: name, Total: total, Free: free, Used: used}, nil
}
