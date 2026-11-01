package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"
)

// DemoSleepType 是示範用任務：睡眠指定秒數並回報進度，可用於驗證進度與取消。
const DemoSleepType = "demo.sleep"

const demoTick = 100 * time.Millisecond

// DemoSleep 參數：{"seconds": 1..3600}。
func DemoSleep(ctx context.Context, j Job, report Report) (any, error) {
	var p struct {
		Seconds float64 `json:"seconds"`
	}
	if err := json.Unmarshal(j.Params, &p); err != nil || p.Seconds <= 0 || p.Seconds > 3600 {
		return nil, errors.New("params: seconds must be between 0 and 3600")
	}
	total := time.Duration(p.Seconds * float64(time.Second))
	start := time.Now()
	t := time.NewTicker(demoTick)
	defer t.Stop()
	for {
		el := time.Since(start)
		if el >= total {
			return map[string]any{"slept_seconds": p.Seconds}, nil
		}
		report(float64(el)/float64(total), fmt.Sprintf("%.1fs / %.1fs", el.Seconds(), total.Seconds()))
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-t.C:
		}
	}
}
