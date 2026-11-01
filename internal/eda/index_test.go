package eda

import (
	"context"
	"errors"
	"strings"
	"testing"
)

func newTestIndex(t *testing.T) *Index {
	t.Helper()
	x, err := OpenIndex(context.Background(), t.TempDir()+"/eda.db")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { x.Close() })
	return x
}

var sampleParts = []Part{
	{Lib: "Device", Kind: "symbol", Name: "R", Description: "Resistor", Keywords: "R res resistor"},
	{Lib: "Device", Kind: "symbol", Name: "C", Description: "Unpolarized capacitor", Keywords: "cap capacitor"},
	{Lib: "MCU_ST_STM32F4", Kind: "symbol", Name: "STM32F407VGTx", Description: "ARM Cortex-M4 MCU, 1024KB flash, 192KB RAM, LQFP-100", Keywords: "Arm Cortex-M4 STM32F4 STM32F407"},
	{Lib: "Resistor_SMD", Kind: "footprint", Name: "R_0603_1608Metric", Description: "Resistor SMD 0603 (1608 Metric)", Keywords: "resistor"},
	{Lib: "Package_QFP", Kind: "footprint", Name: "LQFP-100_14x14mm_P0.5mm", Description: "LQFP, 100 Pin", Keywords: "LQFP QFP"},
}

func TestIndexUpsertAndSearch(t *testing.T) {
	ctx := context.Background()
	x := newTestIndex(t)
	if n, err := x.Upsert(ctx, sampleParts); err != nil || n != len(sampleParts) {
		t.Fatalf("upsert: %d %v", n, err)
	}
	if n, _ := x.Count(ctx); n != int64(len(sampleParts)) {
		t.Fatalf("count %d", n)
	}

	got, err := x.Search(ctx, "resistor", "", 10)
	if err != nil || len(got) != 2 {
		t.Fatalf("resistor: %v %v", got, err)
	}
	// 前綴比對（輸入即搜尋）：最後一個詞視為前綴。
	if got, _ := x.Search(ctx, "stm32f40", "", 10); len(got) != 1 || got[0].Name != "STM32F407VGTx" {
		t.Fatalf("prefix: %v", got)
	}
	// 多個詞為 AND。
	if got, _ := x.Search(ctx, "cortex flash", "", 10); len(got) != 1 {
		t.Fatalf("multi-term: %v", got)
	}
	// 依種類過濾。
	if got, _ := x.Search(ctx, "resistor", "footprint", 10); len(got) != 1 || got[0].Lib != "Resistor_SMD" {
		t.Fatalf("kind filter: %v", got)
	}
	// 名稱權重高於描述：搜尋 "R" 時符號 R 應排在最前面。
	if got, _ := x.Search(ctx, "r", "symbol", 10); len(got) == 0 || got[0].Name != "R" {
		t.Fatalf("ranking: %v", got)
	}
	// limit。
	if got, _ := x.Search(ctx, "resistor", "", 1); len(got) != 1 {
		t.Fatalf("limit: %v", got)
	}
	if got, _ := x.Search(ctx, "nonexistentpart", "", 10); len(got) != 0 {
		t.Fatalf("no match: %v", got)
	}
}

func TestIndexUpsertUpdatesExistingAndFTSStaysConsistent(t *testing.T) {
	ctx := context.Background()
	x := newTestIndex(t)
	if _, err := x.Upsert(ctx, sampleParts[:1]); err != nil {
		t.Fatal(err)
	}
	updated := sampleParts[0]
	updated.Description = "Precision thin film resistor"
	updated.Keywords = "thinfilm"
	if _, err := x.Upsert(ctx, []Part{updated}); err != nil {
		t.Fatal(err)
	}
	if n, _ := x.Count(ctx); n != 1 {
		t.Fatalf("upsert must not duplicate, count %d", n)
	}
	if got, _ := x.Search(ctx, "thinfilm", "", 10); len(got) != 1 {
		t.Fatalf("new text must be searchable: %v", got)
	}
	if got, _ := x.Search(ctx, "unpolarized", "", 10); len(got) != 0 {
		t.Fatalf("old text must be gone from the FTS index: %v", got)
	}
}

func TestIndexDeleteLib(t *testing.T) {
	ctx := context.Background()
	x := newTestIndex(t)
	if _, err := x.Upsert(ctx, sampleParts); err != nil {
		t.Fatal(err)
	}
	n, err := x.DeleteLib(ctx, "Device")
	if err != nil || n != 2 {
		t.Fatalf("%d %v", n, err)
	}
	if got, _ := x.Search(ctx, "capacitor", "", 10); len(got) != 0 {
		t.Fatalf("deleted parts must not be searchable: %v", got)
	}
	if got, _ := x.Search(ctx, "resistor", "", 10); len(got) != 1 {
		t.Fatalf("other libs must remain: %v", got)
	}
}

func TestIndexSearchIsSafeAgainstFTSSyntax(t *testing.T) {
	ctx := context.Background()
	x := newTestIndex(t)
	if _, err := x.Upsert(ctx, sampleParts); err != nil {
		t.Fatal(err)
	}
	for _, q := range []string{`"`, `*`, `resistor OR`, `name:R`, `NEAR(a b)`, `a" OR "b`, `(`, `-resistor`, `lib:* AND`, "\x00", `resistor"; DROP TABLE parts; --`} {
		if _, err := x.Search(ctx, q, "", 10); err != nil {
			t.Errorf("query %q must not error: %v", q, err)
		}
	}
	if n, _ := x.Count(ctx); n != int64(len(sampleParts)) {
		t.Fatal("injection attempt changed the index")
	}
	if got, err := x.Search(ctx, "", "", 10); err != nil || got != nil {
		t.Fatalf("empty query: %v %v", got, err)
	}
	if _, err := x.Search(ctx, "r", "bogus", 10); !errors.Is(err, ErrInvalidPart) {
		t.Fatalf("invalid kind: %v", err)
	}
}

func TestIndexValidation(t *testing.T) {
	ctx := context.Background()
	x := newTestIndex(t)
	bad := []Part{
		{Lib: "", Kind: "symbol", Name: "x"},
		{Lib: "l", Kind: "symbol", Name: ""},
		{Lib: "l", Kind: "weird", Name: "x"},
		{Lib: "l", Kind: "symbol", Name: strings.Repeat("a", maxFieldLen+1)},
		{Lib: "l", Kind: "symbol", Name: "nul\x00"},
	}
	for i, p := range bad {
		if _, err := x.Upsert(ctx, []Part{p}); !errors.Is(err, ErrInvalidPart) {
			t.Errorf("case %d accepted: %v", i, err)
		}
	}
	// 批次中有一筆不合法：整批都不寫入。
	if _, err := x.Upsert(ctx, []Part{sampleParts[0], bad[0]}); err == nil {
		t.Fatal("batch with an invalid part must fail")
	}
	if n, _ := x.Count(ctx); n != 0 {
		t.Fatalf("failed batch must not be partially applied (%d rows)", n)
	}
	if _, err := x.Upsert(ctx, make([]Part, maxBatchParts+1)); !errors.Is(err, ErrInvalidPart) {
		t.Fatal("oversized batch must be rejected")
	}
}

func TestIndexPersistsAcrossReopen(t *testing.T) {
	ctx := context.Background()
	path := t.TempDir() + "/eda.db"
	x, err := OpenIndex(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := x.Upsert(ctx, sampleParts); err != nil {
		t.Fatal(err)
	}
	x.Close()
	x2, err := OpenIndex(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	defer x2.Close()
	if got, _ := x2.Search(ctx, "lqfp", "", 10); len(got) != 2 {
		t.Fatalf("%v", got)
	}
}
