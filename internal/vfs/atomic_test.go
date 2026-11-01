package vfs

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

const atomicSize = 256 << 10

// failingReader 先輸出 n 位元組，之後回傳錯誤（模擬上傳中斷）。
type failingReader struct{ n int }

var errBoom = errors.New("connection reset")

func (r *failingReader) Read(p []byte) (int, error) {
	if r.n <= 0 {
		return 0, errBoom
	}
	k := min(len(p), r.n)
	for i := range p[:k] {
		p[i] = 'Z'
	}
	r.n -= k
	return k, nil
}

// cancelingReader 輸出 n 位元組後取消 ctx。
type cancelingReader struct {
	n      int
	cancel context.CancelFunc
}

func (r *cancelingReader) Read(p []byte) (int, error) {
	if r.n <= 0 {
		r.cancel()
		return len(p), nil
	}
	k := min(len(p), r.n)
	r.n -= k
	return k, nil
}

func TestAtomicWriteFailureKeepsOriginal(t *testing.T) {
	e := newEnv(t)
	e.put(t, alice, "user:/f", "original")
	n := e.eventCount()

	_, err := e.v.Write(bg, alice, "user:/f", &failingReader{n: atomicSize})
	if !errors.Is(err, ErrIO) {
		t.Fatalf("err = %v", err)
	}
	var pe *PathError
	if !errors.As(err, &pe) || !errors.Is(pe.Cause(), errBoom) {
		t.Fatalf("cause lost: %v", err)
	}

	ctx, cancel := context.WithCancel(bg)
	_, err = e.v.Write(ctx, alice, "user:/f", &cancelingReader{n: atomicSize, cancel: cancel})
	assertErr(t, err, context.Canceled)

	// 新檔失敗時也不能留下任何東西。
	_, err = e.v.Write(bg, alice, "user:/new", &failingReader{n: 10})
	assertErr(t, err, ErrIO)

	if got := e.get(t, alice, "user:/f"); got != "original" {
		t.Fatalf("original modified: %q", got)
	}
	_, err = e.v.Stat(bg, alice, "user:/new")
	assertErr(t, err, ErrNotFound)
	assertNoTemps(t, e.home)
	if e.eventCount() != n {
		t.Fatal("event emitted for failed write")
	}
}

func TestConcurrentWritesSameFile(t *testing.T) {
	e := newEnv(t)
	const writers = 16
	var wg sync.WaitGroup
	errs := make(chan error, writers)
	for i := 0; i < writers; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			data := bytes.Repeat([]byte{byte('a' + i)}, atomicSize)
			_, err := e.v.Write(bg, alice, "user:/shared.bin", bytes.NewReader(data))
			errs <- err
		}(i)
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		if err != nil {
			t.Fatal(err)
		}
	}
	assertWhole(t, e.get(t, alice, "user:/shared.bin"))
	assertNoTemps(t, e.home)
}

// 寫入進行中，讀者永遠只看到完整的舊版或新版，不會看到半成品。
func TestReadersNeverSeePartialWrites(t *testing.T) {
	e := newEnv(t)
	e.put(t, alice, "user:/f", strings.Repeat("a", atomicSize))

	ctx, cancel := context.WithCancel(bg)
	var wg sync.WaitGroup
	for i := 0; i < 4; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			for j := 0; ctx.Err() == nil; j++ {
				data := bytes.Repeat([]byte{byte('b' + (i*7+j)%20)}, atomicSize)
				if _, err := e.v.Write(bg, alice, "user:/f", bytes.NewReader(data)); err != nil {
					t.Error(err)
					return
				}
			}
		}(i)
	}
	for r := 0; r < 200; r++ {
		f, _, err := e.v.Open(bg, alice, "user:/f")
		if err != nil {
			t.Fatal(err)
		}
		b, err := io.ReadAll(f)
		f.Close()
		if err != nil {
			t.Fatal(err)
		}
		assertWhole(t, string(b))
	}
	cancel()
	wg.Wait()
	assertNoTemps(t, e.home)
}

func assertWhole(t *testing.T, s string) {
	t.Helper()
	if len(s) != atomicSize {
		t.Fatalf("partial content: len = %d", len(s))
	}
	if strings.Count(s, s[:1]) != len(s) {
		t.Fatal("interleaved content from multiple writers")
	}
}

func TestConcurrentMkdirOneWins(t *testing.T) {
	e := newEnv(t)
	assertOneWinner(t, 16, func(int) error {
		_, err := e.v.Mkdir(bg, alice, "user:/d")
		return err
	})
}

func TestConcurrentMoveToSameDestinationOneWins(t *testing.T) {
	e := newEnv(t)
	const n = 16
	for i := 0; i < n; i++ {
		e.put(t, alice, fmt.Sprintf("user:/src%d", i), fmt.Sprint(i))
	}
	assertOneWinner(t, n, func(i int) error {
		return e.v.Move(bg, alice, fmt.Sprintf("user:/src%d", i), "user:/dst")
	})
	// 失敗者的來源檔必須仍在。
	list, _ := e.v.List(bg, alice, "user:/")
	if len(list) != n {
		t.Fatalf("files lost: %d entries", len(list))
	}
}

func TestConcurrentCopyToSameDestinationOneWins(t *testing.T) {
	e := newEnv(t)
	e.put(t, alice, "user:/src", strings.Repeat("s", atomicSize))
	assertOneWinner(t, 8, func(int) error {
		return e.v.Copy(bg, alice, "user:/src", "user:/dst")
	})
	if got := e.get(t, alice, "user:/dst"); len(got) != atomicSize {
		t.Fatalf("dst len = %d", len(got))
	}
	assertNoTemps(t, e.home)
}

func assertOneWinner(t *testing.T, n int, fn func(i int) error) {
	t.Helper()
	var wg sync.WaitGroup
	errs := make([]error, n)
	start := make(chan struct{})
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			<-start
			errs[i] = fn(i)
		}(i)
	}
	close(start)
	wg.Wait()
	wins := 0
	for _, err := range errs {
		switch {
		case err == nil:
			wins++
		case !errors.Is(err, ErrExist):
			t.Fatalf("unexpected error: %v", err)
		}
	}
	if wins != 1 {
		t.Fatalf("winners = %d, want 1", wins)
	}
}

func TestAtomicWriteLeavesNoTempOnRenameFailure(t *testing.T) {
	e := newEnv(t)
	ad := e.userDir(t, alice)
	// 目標在 resolve 後被換成非空目錄 → rename 失敗。
	e.put(t, alice, "user:/f", "x")
	r := &swapReader{data: "new", swap: func() {
		os.Remove(filepath.Join(ad, "f"))
		mustMkdir(t, filepath.Join(ad, "f", "child"))
	}}
	_, err := e.v.Write(bg, alice, "user:/f", r)
	if err == nil {
		t.Fatal("expected error")
	}
	assertNoTemps(t, e.home)
}

type swapReader struct {
	data string
	swap func()
	done bool
}

func (r *swapReader) Read(p []byte) (int, error) {
	if r.done {
		return 0, io.EOF
	}
	r.done = true
	r.swap()
	return copy(p, r.data), nil
}
