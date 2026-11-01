package gitsync

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
)

var syncMigrations = []string{`
CREATE TABLE syncs (
	id             TEXT PRIMARY KEY,
	owner          TEXT NOT NULL,
	name           TEXT NOT NULL,
	url            TEXT NOT NULL,
	dest           TEXT NOT NULL,
	mode           TEXT NOT NULL,
	branch         TEXT NOT NULL DEFAULT '',
	interval_s     INTEGER NOT NULL,
	credential_id  TEXT NOT NULL DEFAULT '',
	auto_pull      INTEGER NOT NULL DEFAULT 0,
	webhook        INTEGER NOT NULL DEFAULT 0,
	paused         INTEGER NOT NULL DEFAULT 0,
	state          TEXT NOT NULL,
	last_checked   INTEGER NOT NULL DEFAULT 0,
	last_synced    INTEGER NOT NULL DEFAULT 0,
	last_error     TEXT NOT NULL DEFAULT '',
	head           TEXT NOT NULL DEFAULT '',
	remote_head    TEXT NOT NULL DEFAULT '',
	ahead          INTEGER NOT NULL DEFAULT 0,
	behind         INTEGER NOT NULL DEFAULT 0,
	snapshot       TEXT NOT NULL DEFAULT '',
	root_commit    TEXT NOT NULL DEFAULT '',
	fails          INTEGER NOT NULL DEFAULT 0,
	webhook_secret BLOB,
	created        INTEGER NOT NULL,
	UNIQUE (owner, dest)
);
CREATE INDEX syncs_owner ON syncs(owner);
CREATE TABLE history (
	id          INTEGER PRIMARY KEY AUTOINCREMENT,
	sync_id     TEXT NOT NULL REFERENCES syncs(id) ON DELETE CASCADE,
	time        INTEGER NOT NULL,
	trigger     TEXT NOT NULL,
	old_head    TEXT NOT NULL DEFAULT '',
	new_head    TEXT NOT NULL DEFAULT '',
	new_commits INTEGER NOT NULL DEFAULT 0,
	result      TEXT NOT NULL,
	message     TEXT NOT NULL DEFAULT ''
);
CREATE INDEX history_sync ON history(sync_id, id);
CREATE TABLE owners (
	owner   TEXT PRIMARY KEY,
	groups  TEXT NOT NULL,
	updated INTEGER NOT NULL
);`}

const historyKeep = 200

var (
	errNotFound = errors.New("sync not found")
	errExists   = errors.New("a sync for this destination already exists")
)

const syncCols = `id, owner, name, url, dest, mode, branch, interval_s, credential_id, auto_pull, webhook, paused, state,
	last_checked, last_synced, last_error, head, remote_head, ahead, behind, snapshot, root_commit, fails, webhook_secret, created`

type rowScanner interface{ Scan(...any) error }

func scanSync(r rowScanner) (Sync, error) {
	var s Sync
	var ap, wh, pa int
	var lc, ls, cr int64
	err := r.Scan(&s.ID, &s.Owner, &s.Name, &s.URL, &s.Dest, &s.Mode, &s.Branch, &s.IntervalSeconds, &s.CredentialID, &ap, &wh, &pa, &s.State,
		&lc, &ls, &s.LastError, &s.Head, &s.RemoteHead, &s.Ahead, &s.Behind, &s.snapshot, &s.rootCommit, &s.fails, &s.webhookSealed, &cr)
	if err != nil {
		return Sync{}, err
	}
	s.AutoPull, s.Webhook, s.Paused = ap != 0, wh != 0, pa != 0
	if lc > 0 {
		s.LastChecked = time.Unix(lc, 0).UTC()
	}
	if ls > 0 {
		s.LastSynced = time.Unix(ls, 0).UTC()
	}
	s.Created = time.Unix(cr, 0).UTC()
	return s, nil
}

func b2i(b bool) int {
	if b {
		return 1
	}
	return 0
}

func unix(t time.Time) int64 {
	if t.IsZero() {
		return 0
	}
	return t.Unix()
}

func (m *Manager) dbInsert(ctx context.Context, s Sync) error {
	_, err := m.db.ExecContext(ctx, `INSERT INTO syncs (`+syncCols+`) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		s.ID, s.Owner, s.Name, s.URL, s.Dest, s.Mode, s.Branch, s.IntervalSeconds, s.CredentialID, b2i(s.AutoPull), b2i(s.Webhook), b2i(s.Paused), s.State,
		unix(s.LastChecked), unix(s.LastSynced), s.LastError, s.Head, s.RemoteHead, s.Ahead, s.Behind, s.snapshot, s.rootCommit, s.fails, s.webhookSealed, unix(s.Created))
	if err != nil && strings.Contains(err.Error(), "UNIQUE") {
		return errExists
	}
	return err
}

func (m *Manager) dbGet(ctx context.Context, id string) (Sync, error) {
	s, err := scanSync(m.db.QueryRowContext(ctx, `SELECT `+syncCols+` FROM syncs WHERE id = ?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return Sync{}, errNotFound
	}
	return s, err
}

// dbGetOwned 只回傳屬於 owner 的 sync；別人的與不存在的不可區分。
func (m *Manager) dbGetOwned(ctx context.Context, owner, id string) (Sync, error) {
	s, err := m.dbGet(ctx, id)
	if err != nil {
		return Sync{}, err
	}
	if s.Owner != owner {
		return Sync{}, errNotFound
	}
	return s, nil
}

func (m *Manager) dbQuery(ctx context.Context, where string, args ...any) ([]Sync, error) {
	rows, err := m.db.QueryContext(ctx, `SELECT `+syncCols+` FROM syncs `+where, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Sync
	for rows.Next() {
		s, err := scanSync(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, s)
	}
	return out, rows.Err()
}

func (m *Manager) dbList(ctx context.Context, owner string) ([]Sync, error) {
	return m.dbQuery(ctx, `WHERE owner = ? ORDER BY created, id`, owner)
}

func (m *Manager) dbCount(ctx context.Context, owner string) (int, error) {
	var n int
	err := m.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM syncs WHERE owner = ?`, owner).Scan(&n)
	return n, err
}

// dbSaveRun 寫入一次執行的結果；只動執行引擎擁有的欄位，不覆蓋使用者同時用 PATCH 改的設定（paused、branch 另有專用函式）。
func (m *Manager) dbSaveRun(ctx context.Context, s Sync) error {
	_, err := m.db.ExecContext(ctx, `UPDATE syncs SET state=?, last_checked=?, last_synced=?, last_error=?, head=?, remote_head=?,
		ahead=?, behind=?, snapshot=?, root_commit=?, fails=? WHERE id=?`,
		s.State, unix(s.LastChecked), unix(s.LastSynced), s.LastError, s.Head, s.RemoteHead,
		s.Ahead, s.Behind, s.snapshot, s.rootCommit, s.fails, s.ID)
	return err
}

func (m *Manager) dbSetPaused(ctx context.Context, id string, paused bool) error {
	_, err := m.db.ExecContext(ctx, `UPDATE syncs SET paused=? WHERE id=?`, b2i(paused), id)
	return err
}

func (m *Manager) dbSetBranch(ctx context.Context, id, branch string) error {
	_, err := m.db.ExecContext(ctx, `UPDATE syncs SET branch=? WHERE id=?`, branch, id)
	return err
}

func (m *Manager) dbSetState(ctx context.Context, id, state, lastErr string) error {
	_, err := m.db.ExecContext(ctx, `UPDATE syncs SET state=?, last_error=? WHERE id=?`, state, lastErr, id)
	return err
}

func (m *Manager) dbDelete(ctx context.Context, id string) error {
	_, err := m.db.ExecContext(ctx, `DELETE FROM syncs WHERE id = ?`, id)
	return err
}

// dbAddHistory 追加一筆紀錄；連續相同的 up_to_date／error 只更新前一筆的時間，避免 30 秒輪詢灌滿歷史。
func (m *Manager) dbAddHistory(ctx context.Context, syncID string, e HistoryEntry) error {
	var lastID int64
	var l HistoryEntry
	var lt int64
	err := m.db.QueryRowContext(ctx, `SELECT id, time, trigger, old_head, new_head, new_commits, result, message FROM history WHERE sync_id = ? ORDER BY id DESC LIMIT 1`, syncID).
		Scan(&lastID, &lt, &l.Trigger, &l.OldHead, &l.NewHead, &l.NewCommits, &l.Result, &l.Message)
	if err == nil && (e.Result == ResultUpToDate || e.Result == ResultError) && l.Result == e.Result && l.Message == e.Message &&
		l.OldHead == e.OldHead && l.NewHead == e.NewHead && l.Trigger == e.Trigger {
		_, err = m.db.ExecContext(ctx, `UPDATE history SET time = ? WHERE id = ?`, e.Time.Unix(), lastID)
		return err
	}
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	if _, err := m.db.ExecContext(ctx, `INSERT INTO history (sync_id, time, trigger, old_head, new_head, new_commits, result, message) VALUES (?,?,?,?,?,?,?,?)`,
		syncID, e.Time.Unix(), e.Trigger, e.OldHead, e.NewHead, e.NewCommits, e.Result, e.Message); err != nil {
		return err
	}
	_, err = m.db.ExecContext(ctx, `DELETE FROM history WHERE sync_id = ? AND id <= (SELECT id FROM history WHERE sync_id = ? ORDER BY id DESC LIMIT 1 OFFSET ?)`, syncID, syncID, historyKeep)
	return err
}

func (m *Manager) dbHistory(ctx context.Context, syncID string, limit int) ([]HistoryEntry, error) {
	if limit <= 0 || limit > historyKeep {
		limit = 50
	}
	rows, err := m.db.QueryContext(ctx, `SELECT time, trigger, old_head, new_head, new_commits, result, message FROM history WHERE sync_id = ? ORDER BY id DESC LIMIT ?`, syncID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []HistoryEntry
	for rows.Next() {
		var e HistoryEntry
		var t int64
		if err := rows.Scan(&t, &e.Trigger, &e.OldHead, &e.NewHead, &e.NewCommits, &e.Result, &e.Message); err != nil {
			return nil, err
		}
		e.Time = time.Unix(t, 0).UTC()
		out = append(out, e)
	}
	return out, rows.Err()
}

// 擁有者的群組快照：每次擁有者呼叫任何 sync API 時更新；排程執行時用它重建 principal。
func (m *Manager) dbSetGroups(ctx context.Context, owner string, groups []string) error {
	b, _ := json.Marshal(groups)
	_, err := m.db.ExecContext(ctx, `INSERT INTO owners (owner, groups, updated) VALUES (?,?,?)
		ON CONFLICT(owner) DO UPDATE SET groups = excluded.groups, updated = excluded.updated`, owner, string(b), m.clock.Now().Unix())
	return err
}

func (m *Manager) dbGroups(ctx context.Context, owner string) ([]string, error) {
	var raw string
	err := m.db.QueryRowContext(ctx, `SELECT groups FROM owners WHERE owner = ?`, owner).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var g []string
	if err := json.Unmarshal([]byte(raw), &g); err != nil {
		return nil, fmt.Errorf("owner groups: %w", err)
	}
	return g, nil
}
