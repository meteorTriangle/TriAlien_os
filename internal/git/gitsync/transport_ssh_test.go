package gitsync

import (
	"context"
	"fmt"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"webos/internal/git/cred"
	"webos/internal/git/safe"
)

const sshdImage = "webos-git-sshd-test:1"

func freePort(t *testing.T) int {
	t.Helper()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	return l.Addr().(*net.TCPAddr).Port
}

// startSSHD 啟動拋棄式 sshd 容器（只接受 authorizedKey），回傳停止函式。
func startSSHD(t *testing.T, port int, authorizedKey string) (stop func()) {
	t.Helper()
	name := fmt.Sprintf("webos-git-sshd-%d-%d", os.Getpid(), time.Now().UnixNano()%1_000_000)
	out, err := exec.Command("docker", "run", "-d", "--rm", "--name", name, "-p", fmt.Sprintf("127.0.0.1:%d:22", port),
		"-e", "AUTHORIZED_KEY="+authorizedKey, sshdImage).CombinedOutput()
	if err != nil {
		t.Fatalf("docker run: %v\n%s", err, out)
	}
	var once bool
	stop = func() {
		if !once {
			once = true
			_ = exec.Command("docker", "rm", "-f", name).Run()
		}
	}
	t.Cleanup(stop)
	waitFor(t, 40*time.Second, "sshd to accept connections", func() bool {
		c, err := net.DialTimeout("tcp", fmt.Sprintf("127.0.0.1:%d", port), time.Second)
		if err != nil {
			return false
		}
		defer c.Close()
		_ = c.SetReadDeadline(time.Now().Add(2 * time.Second))
		buf := make([]byte, 4)
		n, _ := c.Read(buf)
		return n == 4 && string(buf) == "SSH-"
	})
	return stop
}

func requireDocker(t *testing.T) {
	t.Helper()
	if testing.Short() {
		t.Skip("short mode")
	}
	if out, err := exec.Command("docker", "image", "inspect", sshdImage).CombinedOutput(); err != nil {
		build := exec.Command("docker", "build", "--network", "host", "-t", sshdImage, "testdata/sshd")
		if out2, err2 := build.CombinedOutput(); err2 != nil {
			t.Skipf("docker or the sshd test image is not available: %v\n%s\n%s", err, out, out2)
		}
	}
}

func TestSSHTransportWithStoredKeyAndHostKeyTOFU(t *testing.T) {
	requireDocker(t)
	e := newEnv(t, envOpts{})
	ctx := context.Background()
	key, err := e.sys.Store.GenerateSSH(ctx, "alice", "deploy key")
	if err != nil {
		t.Fatal(err)
	}
	other, err := e.sys.Store.GenerateSSH(ctx, "alice", "unauthorised key")
	if err != nil {
		t.Fatal(err)
	}
	port := freePort(t)
	stop := startSSHD(t, port, key.PublicKey)
	url := fmt.Sprintf("ssh://git@127.0.0.1:%d/home/git/repo.git", port)

	run := func(credID, dir string, noRepo bool, args ...string) (string, error) {
		auth, err := e.sys.Store.Resolve(ctx, "alice", credID, "127.0.0.1", "ssh")
		if err != nil {
			return "", err
		}
		defer auth.Cleanup()
		r, err := e.runner.Run(ctx, safe.Opts{Dir: dir, Root: e.dir, NoRepo: noRepo, Network: true, SSHKey: auth.SSHKeyPath, Timeout: 40 * time.Second}, args...)
		return strings.TrimSpace(string(r.Stdout)), err
	}

	// 未授權的金鑰被拒絕。
	if _, err := run(other.ID, e.dir, true, "ls-remote", url); err == nil {
		t.Fatal("an unauthorised key was accepted")
	}
	// push：以儲存的金鑰把第一個 commit 推上去。
	work := filepath.Join(e.dir, "sshwork")
	gitCmd(t, e.dir, "init", "-b", "main", work)
	first := e.commit(work, "README", "over ssh\n", "first over ssh")
	if _, err := run(key.ID, work, false, "push", url, "HEAD:refs/heads/main"); err != nil {
		t.Fatalf("push over ssh: %v", err)
	}
	// ls-remote 與 clone。
	out, err := run(key.ID, e.dir, true, "ls-remote", "--heads", url)
	if err != nil || !strings.Contains(out, first) {
		t.Fatalf("ls-remote over ssh: %q %v", out, err)
	}
	cl := filepath.Join(e.dir, "sshclone")
	if err := os.MkdirAll(cl, 0o755); err != nil {
		t.Fatal(err)
	}
	if _, err := run(key.ID, cl, true, "clone", url, "."); err != nil {
		t.Fatalf("clone over ssh: %v", err)
	}
	if got := headOf(t, cl); got != first {
		t.Fatalf("clone head %s", got)
	}
	// fetch：從另一個 clone 推新 commit 後，在 clone 中 fetch。
	second := e.commit(work, "second.txt", "2\n", "second over ssh")
	if _, err := run(key.ID, work, false, "push", url, "HEAD:refs/heads/main"); err != nil {
		t.Fatal(err)
	}
	if _, err := run(key.ID, cl, false, "fetch", url, "+refs/heads/*:refs/remotes/origin/*"); err != nil {
		t.Fatalf("fetch over ssh: %v", err)
	}
	if got := gitCmd(t, cl, "rev-parse", "refs/remotes/origin/main"); got != second {
		t.Fatalf("fetched %s want %s", got, second)
	}
	// 完整的 sync 流程（track + auto_pull）使用同一把金鑰。
	s := e.create(alice, CreateInput{Name: "ssh", URL: url, Dest: "user:/work/ssh", Mode: ModeTrack, IntervalSeconds: 1, AutoPull: true, CredentialID: key.ID})
	local := e.localPath("alice", "work/ssh")
	if headOf(t, local) != second || s.Head != second {
		t.Fatalf("sync clone head %s", headOf(t, local))
	}
	third := e.commit(work, "third.txt", "3\n", "third over ssh")
	if _, err := run(key.ID, work, false, "push", url, "HEAD:refs/heads/main"); err != nil {
		t.Fatal(err)
	}
	waitFor(t, 8*time.Second, "sync to fetch and fast-forward over ssh", func() bool { return headOf(t, local) == third })
	// 暫存的私鑰檔都已清除。
	if ents, _ := os.ReadDir(filepath.Join(e.dataDir, "tmp", "git-keys")); len(ents) != 0 {
		t.Fatalf("%d key files left behind", len(ents))
	}
	// TOFU：第一次連線記下主機金鑰。
	kh, err := os.ReadFile(e.runner.KnownHosts)
	if err != nil || !strings.Contains(string(kh), fmt.Sprintf("[127.0.0.1]:%d", port)) {
		t.Fatalf("known_hosts: %q %v", kh, err)
	}
	// 換一台「同位址」但主機金鑰不同的伺服器：必須拒絕，且不能靜默更新 known_hosts。
	stop()
	waitFor(t, 20*time.Second, "port to be released", func() bool {
		c, err := net.DialTimeout("tcp", fmt.Sprintf("127.0.0.1:%d", port), 500*time.Millisecond)
		if err != nil {
			return true
		}
		c.Close()
		return false
	})
	startSSHD(t, port, key.PublicKey)
	_, err = run(key.ID, e.dir, true, "ls-remote", "--heads", url)
	if err == nil {
		t.Fatal("connection to a server with a changed host key succeeded")
	}
	if !strings.Contains(err.Error(), "Host key verification failed") && !strings.Contains(err.Error(), "IDENTIFICATION HAS CHANGED") {
		t.Fatalf("unexpected error for changed host key: %v", err)
	}
	t.Logf("changed host key refused: %.200s", strings.ReplaceAll(err.Error(), "\n", " "))
	kh2, _ := os.ReadFile(e.runner.KnownHosts)
	if string(kh2) != string(kh) {
		t.Fatal("known_hosts was modified after a host key change")
	}
	// 輪詢中的 sync 也進入 error（並退避），而不是繞過檢查。
	var g Sync
	defer func() {
		if t.Failed() {
			t.Logf("sync record: state=%s paused=%v err=%q", g.State, g.Paused, g.LastError)
		}
	}()
	waitFor(t, 15*time.Second, "sync to report the host key problem", func() bool {
		g = e.get(alice, s.ID)
		return g.State == StateError && strings.Contains(g.LastError, "Host key verification failed")
	})
	// 私鑰從未出現在日誌。
	auth, _ := e.sys.Store.Resolve(ctx, "alice", key.ID, "127.0.0.1", "ssh")
	pemText, _ := os.ReadFile(auth.SSHKeyPath)
	auth.Cleanup()
	body := strings.Split(strings.TrimSpace(string(pemText)), "\n")
	if len(body) < 3 || strings.Contains(e.logs.String(), body[1]) {
		t.Fatal("private key material found in logs")
	}
	_ = cred.KindSSHKey
}
