package db

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

var bg = context.Background()

func TestOpenMigratesAndReopens(t *testing.T) {
	path := filepath.Join(t.TempDir(), "sub", "x.db")
	migs := []string{
		"CREATE TABLE a (id INTEGER PRIMARY KEY, v TEXT)",
		"ALTER TABLE a ADD COLUMN w TEXT",
	}
	d, err := Open(bg, path, migs[:1])
	if err != nil {
		t.Fatal(err)
	}
	if _, err := d.Exec("INSERT INTO a (v) VALUES ('x')"); err != nil {
		t.Fatal(err)
	}
	d.Close()

	d, err = Open(bg, path, migs)
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	var v, version int
	var mode string
	if err := d.QueryRow("SELECT count(*) FROM a WHERE w IS NULL").Scan(&v); err != nil || v != 1 {
		t.Fatalf("data after migration: %d, %v", v, err)
	}
	if err := d.QueryRow("PRAGMA user_version").Scan(&version); err != nil || version != 2 {
		t.Fatalf("version = %d, %v", version, err)
	}
	if err := d.QueryRow("PRAGMA journal_mode").Scan(&mode); err != nil || mode != "wal" {
		t.Fatalf("journal_mode = %q, %v", mode, err)
	}
	if err := d.QueryRow("PRAGMA foreign_keys").Scan(&v); err != nil || v != 1 {
		t.Fatalf("foreign_keys = %d, %v", v, err)
	}
	fi, err := os.Stat(path)
	if err != nil || fi.Mode().Perm() != 0o600 {
		t.Fatalf("perm = %v, %v", fi.Mode().Perm(), err)
	}
}

func TestOpenErrors(t *testing.T) {
	dir := t.TempDir()
	if _, err := Open(bg, filepath.Join(dir, "bad.db"), []string{"NOT SQL"}); err == nil || !strings.Contains(err.Error(), "migration 1") {
		t.Fatalf("err = %v", err)
	}
	p := filepath.Join(dir, "new.db")
	d, err := Open(bg, p, []string{"CREATE TABLE a (x)", "CREATE TABLE b (x)"})
	if err != nil {
		t.Fatal(err)
	}
	d.Close()
	if _, err := Open(bg, p, []string{"CREATE TABLE a (x)"}); err == nil || !strings.Contains(err.Error(), "newer") {
		t.Fatalf("downgrade err = %v", err)
	}
	file := filepath.Join(dir, "file")
	os.WriteFile(file, nil, 0o600)
	if _, err := Open(bg, filepath.Join(file, "x.db"), nil); err == nil {
		t.Fatal("expected error when parent is a file")
	}
}
