package vfs

import (
	"strings"
	"testing"
)

func TestParsePathValid(t *testing.T) {
	cases := map[string]VPath{
		"user:/":                  {"user", "/"},
		"user:/a.txt":             {"user", "/a.txt"},
		"user://a//b/":            {"user", "/a/b"},
		"user:/./a/./b":           {"user", "/a/b"},
		"shared:/Projects/x y.md": {"shared", "/Projects/x y.md"},
		"user:/中文/檔案.txt":         {"user", "/中文/檔案.txt"},
		"user:/a..b/..c/d..":      {"user", "/a..b/..c/d.."},
		"user:/100%/50%25off":     {"user", "/100%/50%25off"},
		"user:/.hidden":           {"user", "/.hidden"},
		"v_2-x:/a":                {"v_2-x", "/a"},
	}
	for in, want := range cases {
		got, err := ParsePath(in)
		if err != nil || got != want {
			t.Errorf("ParsePath(%q) = %v, %v; want %v", in, got, err, want)
		}
	}
}

// badPaths 是各種穿越與畸形路徑；所有操作都必須以 ErrInvalidPath 拒絕。
var badPaths = []string{
	// 明文 ../
	"user:/..",
	"user:/../outside/secret.txt",
	"user:/a/../../outside/secret.txt",
	"user:/a/..",
	"user:/a/b/../../..",
	// 編碼過的穿越
	"user:/%2e%2e",
	"user:/%2e%2e/outside/secret.txt",
	"user:/%2E%2E/outside",
	"user:/.%2e/outside",
	"user:/%2e./outside",
	"user:/%2e",
	"user:/%252e%252e/outside",    // 雙重編碼
	"user:/%25252e%25252e/x",      // 三重編碼
	"user:/..%2foutside",          // 編碼的分隔符
	"user:/..%2Foutside",          //
	"user:/a%2f..%2f..%2foutside", //
	"user:/..%5coutside",          // 編碼的反斜線
	"user:/a%00b",                 // 編碼的 NUL
	// 反斜線、控制字元、無效 UTF-8
	"user:/..\\outside",
	"user:/a\\b",
	"user:/a\x00b",
	"user:/a\nb",
	"user:/a\x7fb",
	"user:/\xff\xfe",
	// 實體絕對路徑、缺 volume、格式錯誤
	"/etc/passwd",
	"../../etc/passwd",
	"etc/passwd",
	"",
	":/a",
	"user:",
	"user:a",
	"user:../a",
	"USER:/a",
	"us er:/a",
	"user/..:/a",
	"C:\\Windows",
	// 保留名稱與長度
	"user:/" + tempPrefix + "abc",
	"user:/" + strings.Repeat("a", 256),
	"user:/" + strings.Repeat("a/", 2100),
}

func TestParsePathRejectsBad(t *testing.T) {
	for _, in := range badPaths {
		if got, err := ParsePath(in); err != ErrInvalidPath {
			t.Errorf("ParsePath(%q) = %v, %v; want ErrInvalidPath", in, got, err)
		}
	}
}

func TestVPathHelpers(t *testing.T) {
	vp, _ := ParsePath("user:/a/b")
	if vp.String() != "user:/a/b" || vp.IsRoot() {
		t.Fatalf("unexpected %v", vp)
	}
	root, _ := ParsePath("user:/")
	if !root.IsRoot() || root.join("x").String() != "user:/x" {
		t.Fatalf("unexpected root %v", root)
	}
}

func TestTruncateName(t *testing.T) {
	if truncateName("abc", 5) != "abc" || truncateName("abcdef", 3) != "abc" {
		t.Fatal("ascii truncation wrong")
	}
	// "中" 為 3 位元組；截在 4 位元組時必須退回字元邊界。
	if got := truncateName("中中", 4); got != "中" {
		t.Fatalf("got %q", got)
	}
}
