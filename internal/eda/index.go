package eda

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"regexp"
	"strings"

	"webos/internal/db"
)

// Part 是函式庫索引中的一筆元件（符號、封裝或 3D 模型）。
type Part struct {
	Lib         string
	Kind        string // symbol | footprint | model
	Name        string
	Description string
	Keywords    string
}

// ErrInvalidPart 表示索引資料不合法。
var ErrInvalidPart = errors.New("invalid part")

const (
	maxFieldLen   = 1024
	maxBatchParts = 5000
	defaultLimit  = 50
	maxLimit      = 500
)

var kindRe = regexp.MustCompile(`^(symbol|footprint|model)$`)

var indexMigrations = []string{`
CREATE TABLE parts (
	id          INTEGER PRIMARY KEY,
	lib         TEXT NOT NULL,
	kind        TEXT NOT NULL,
	name        TEXT NOT NULL,
	description TEXT NOT NULL DEFAULT '',
	keywords    TEXT NOT NULL DEFAULT '',
	UNIQUE (lib, kind, name)
);
CREATE VIRTUAL TABLE parts_fts USING fts5(
	lib, name, description, keywords,
	content = 'parts', content_rowid = 'id',
	tokenize = 'unicode61 remove_diacritics 2'
);
CREATE TRIGGER parts_ai AFTER INSERT ON parts BEGIN
	INSERT INTO parts_fts(rowid, lib, name, description, keywords) VALUES (new.id, new.lib, new.name, new.description, new.keywords);
END;
CREATE TRIGGER parts_ad AFTER DELETE ON parts BEGIN
	INSERT INTO parts_fts(parts_fts, rowid, lib, name, description, keywords) VALUES ('delete', old.id, old.lib, old.name, old.description, old.keywords);
END;
CREATE TRIGGER parts_au AFTER UPDATE ON parts BEGIN
	INSERT INTO parts_fts(parts_fts, rowid, lib, name, description, keywords) VALUES ('delete', old.id, old.lib, old.name, old.description, old.keywords);
	INSERT INTO parts_fts(rowid, lib, name, description, keywords) VALUES (new.id, new.lib, new.name, new.description, new.keywords);
END;
`}

// Index 是以 SQLite FTS5 實作的元件索引。
type Index struct{ db *sql.DB }

// OpenIndex 開啟（或建立）索引資料庫。
func OpenIndex(ctx context.Context, path string) (*Index, error) {
	d, err := db.Open(ctx, path, indexMigrations)
	if err != nil {
		return nil, err
	}
	return &Index{db: d}, nil
}

// Close 關閉資料庫。
func (x *Index) Close() error { return x.db.Close() }

func validPart(p Part) error {
	if p.Lib == "" || p.Name == "" || !kindRe.MatchString(p.Kind) {
		return fmt.Errorf("%w: lib, name and a valid kind are required", ErrInvalidPart)
	}
	for _, s := range []string{p.Lib, p.Name, p.Description, p.Keywords} {
		if len(s) > maxFieldLen || strings.ContainsRune(s, 0) {
			return fmt.Errorf("%w: field too long or invalid", ErrInvalidPart)
		}
	}
	return nil
}

// Upsert 新增或更新元件（以 lib+kind+name 為鍵）；整批在同一個交易內。
func (x *Index) Upsert(ctx context.Context, parts []Part) (int, error) {
	if len(parts) > maxBatchParts {
		return 0, fmt.Errorf("%w: at most %d parts per call", ErrInvalidPart, maxBatchParts)
	}
	for _, p := range parts {
		if err := validPart(p); err != nil {
			return 0, err
		}
	}
	tx, err := x.db.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	stmt, err := tx.PrepareContext(ctx, `
		INSERT INTO parts (lib, kind, name, description, keywords) VALUES (?, ?, ?, ?, ?)
		ON CONFLICT (lib, kind, name) DO UPDATE SET description = excluded.description, keywords = excluded.keywords`)
	if err != nil {
		return 0, err
	}
	defer stmt.Close()
	for _, p := range parts {
		if _, err := stmt.ExecContext(ctx, p.Lib, p.Kind, p.Name, p.Description, p.Keywords); err != nil {
			return 0, err
		}
	}
	return len(parts), tx.Commit()
}

// DeleteLib 移除某個函式庫的所有元件，回傳刪除數量。
func (x *Index) DeleteLib(ctx context.Context, lib string) (int64, error) {
	res, err := x.db.ExecContext(ctx, `DELETE FROM parts WHERE lib = ?`, lib)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

// Count 回傳索引中的元件總數。
func (x *Index) Count(ctx context.Context) (int64, error) {
	var n int64
	err := x.db.QueryRowContext(ctx, `SELECT count(*) FROM parts`).Scan(&n)
	return n, err
}

var tokenRe = regexp.MustCompile(`[\p{L}\p{N}_]+`)

// matchQuery 把使用者輸入轉為安全的 FTS5 查詢：每個詞以引號包起來（避免 FTS 語法注入），
// 最後一個詞做前綴比對（輸入即搜尋）。沒有任何詞時回傳空字串。
func matchQuery(q string) string {
	toks := tokenRe.FindAllString(q, 16)
	for i, t := range toks {
		toks[i] = `"` + t + `"`
	}
	if len(toks) == 0 {
		return ""
	}
	toks[len(toks)-1] += "*"
	return strings.Join(toks, " ")
}

// Search 以 bm25 排序搜尋；kind 空字串表示不限。
func (x *Index) Search(ctx context.Context, query, kind string, limit int) ([]Part, error) {
	if kind != "" && !kindRe.MatchString(kind) {
		return nil, fmt.Errorf("%w: kind", ErrInvalidPart)
	}
	if limit <= 0 {
		limit = defaultLimit
	}
	limit = min(limit, maxLimit)
	mq := matchQuery(query)
	if mq == "" {
		return nil, nil
	}
	rows, err := x.db.QueryContext(ctx, `
		SELECT p.lib, p.kind, p.name, p.description, p.keywords
		FROM parts_fts f JOIN parts p ON p.id = f.rowid
		WHERE parts_fts MATCH ? AND (? = '' OR p.kind = ?)
		ORDER BY bm25(parts_fts, 1.0, 10.0, 3.0, 2.0), p.name
		LIMIT ?`, mq, kind, kind, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Part
	for rows.Next() {
		var p Part
		if err := rows.Scan(&p.Lib, &p.Kind, &p.Name, &p.Description, &p.Keywords); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}
