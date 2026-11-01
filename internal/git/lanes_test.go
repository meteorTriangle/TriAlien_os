package git

import (
	"fmt"
	"math/rand"
	"reflect"
	"testing"
)

func row(sha string, parents ...string) GraphRow {
	return GraphRow{LogRow: LogRow{Sha: sha, Parents: parents}}
}

func edgeSet(es []Edge) []Edge { return es }

func TestAssignLanesLinear(t *testing.T) {
	rows := []GraphRow{row("c", "b"), row("b", "a"), row("a")}
	AssignLanes(rows)
	for i, r := range rows {
		if r.Lane != 0 || r.Color != 0 {
			t.Fatalf("row %d lane=%d color=%d", i, r.Lane, r.Color)
		}
	}
	if !reflect.DeepEqual(edgeSet(rows[0].Edges), []Edge{{0, 0, 0}}) || !reflect.DeepEqual(edgeSet(rows[1].Edges), []Edge{{0, 0, 0}}) || len(rows[2].Edges) != 0 {
		t.Fatalf("edges = %+v %+v %+v", rows[0].Edges, rows[1].Edges, rows[2].Edges)
	}
}

func TestAssignLanesMergeAndFork(t *testing.T) {
	// m = merge(b, f)；f、b 都從 a 分出。
	rows := []GraphRow{row("m", "b", "f"), row("f", "a"), row("b", "a"), row("a")}
	AssignLanes(rows)
	wantLane := []int{0, 1, 0, 0}
	for i, r := range rows {
		if r.Lane != wantLane[i] {
			t.Fatalf("lanes = %v, want %v", []int{rows[0].Lane, rows[1].Lane, rows[2].Lane, rows[3].Lane}, wantLane)
		}
	}
	if !reflect.DeepEqual(rows[0].Edges, []Edge{{0, 0, 0}, {0, 1, 1}}) {
		t.Fatalf("merge edges = %+v", rows[0].Edges)
	}
	// f → a：f 的線（欄 1）向左併回 a 所在的欄 0，b 的線停在欄 0。
	if !reflect.DeepEqual(rows[1].Edges, []Edge{{0, 0, 0}, {1, 1, 1}}) {
		t.Fatalf("f edges = %+v", rows[1].Edges)
	}
	if !reflect.DeepEqual(rows[2].Edges, []Edge{{1, 0, 1}, {0, 0, 0}}) {
		t.Fatalf("b edges = %+v", rows[2].Edges)
	}
}

func TestAssignLanesOctopusAndRoots(t *testing.T) {
	rows := []GraphRow{row("o", "a", "b", "c"), row("a"), row("b"), row("c")}
	AssignLanes(rows)
	if len(rows[0].Edges) != 3 {
		t.Fatalf("octopus edges = %+v", rows[0].Edges)
	}
	for _, r := range rows {
		for _, ed := range r.Edges {
			if ed.From > 2 || ed.To > 2 {
				t.Fatalf("lanes out of range: %+v", r.Edges)
			}
		}
	}
	// 兩個互不相關的歷史交錯 → 兩條 lane。
	rows = []GraphRow{row("x2", "x1"), row("y2", "y1"), row("x1"), row("y1")}
	AssignLanes(rows)
	if rows[0].Lane != 0 || rows[1].Lane != 1 || rows[2].Lane != 0 || rows[3].Lane != 1 {
		t.Fatalf("lanes = %d %d %d %d", rows[0].Lane, rows[1].Lane, rows[2].Lane, rows[3].Lane)
	}
}

// 隨機 DAG（topo 順序：子在前）驗證不變量。
func TestAssignLanesRandomInvariants(t *testing.T) {
	rng := rand.New(rand.NewSource(7))
	for iter := 0; iter < 50; iter++ {
		n := 200
		rows := make([]GraphRow, n)
		for i := range rows {
			rows[i] = row(fmt.Sprintf("%040d", n-i))
			if i < n-1 {
				// parent 一定在後面（topo 順序）。
				p1 := i + 1 + rng.Intn(min(8, n-1-i))
				ps := []string{fmt.Sprintf("%040d", n-p1)}
				if rng.Intn(4) == 0 && n-1-i > 1 {
					if p2 := i + 1 + rng.Intn(min(12, n-1-i)); p2 != p1 {
						ps = append(ps, fmt.Sprintf("%040d", n-p2))
					}
				}
				rows[i].Parents = ps
			}
		}
		AssignLanes(rows)
		checkLanes(t, rows)
	}
}
