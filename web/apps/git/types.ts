// docs/GIT_API.md 的回應型別。

export type StatusChar = 'M' | 'A' | 'D' | 'R' | 'C' | 'T' | '?' | 'U' | '.' | string;

export interface StatusFile {
  path: string;
  orig_path?: string;
  index: StatusChar;
  worktree: StatusChar;
  conflicted: boolean;
}

export type RepoState = 'merge' | 'rebase' | 'cherry-pick' | 'revert' | null;

export interface Status {
  branch: string;
  head: string;
  detached: boolean;
  upstream?: string;
  ahead: number;
  behind: number;
  state: RepoState;
  files: StatusFile[];
}

export interface Branch {
  name: string;
  sha: string;
  upstream?: string;
  ahead?: number;
  behind?: number;
  current?: boolean;
  subject?: string;
  time?: string;
}

export interface Tag {
  name: string;
  sha: string;
  target?: string;
  annotated?: boolean;
  message?: string;
  tagger?: string;
  time?: string;
}

export interface Stash {
  index: number;
  message: string;
  time?: string;
}

export interface Refs {
  head: string;
  branches: Branch[];
  remote_branches: { name: string; sha: string }[];
  tags: Tag[];
  stashes: Stash[];
}

export type RefType = 'head' | 'branch' | 'remote' | 'tag';

export interface RefLabel {
  name: string;
  type: RefType;
}

export interface Person {
  name: string;
  email?: string;
}

export interface GraphEdge {
  from: number;
  to: number;
  color: number;
}

export interface GraphRow {
  sha: string;
  parents: string[];
  author: Person;
  time: string;
  subject: string;
  refs: RefLabel[];
  lane: number;
  edges: GraphEdge[];
}

export interface GraphPage {
  total?: number;
  rows: GraphRow[];
}

export interface FileChange {
  path: string;
  old_path?: string;
  status: string;
  additions: number;
  deletions: number;
  binary?: boolean;
}

export interface CommitDetail {
  sha: string;
  parents: string[];
  author: Person & { time: string };
  committer: Person & { time: string };
  message: string;
  refs: RefLabel[];
  files: FileChange[];
  stats: { files: number; additions: number; deletions: number };
}

export type LineType = 'ctx' | 'add' | 'del' | 'meta';

export interface DiffLine {
  t: LineType;
  o?: number;
  n?: number;
  text: string;
}

export interface Hunk {
  header: string;
  old_start: number;
  old_lines: number;
  new_start: number;
  new_lines: number;
  lines: DiffLine[];
}

export interface FileDiff {
  path: string;
  old_path?: string;
  status: string;
  /** 檔案模式（如 100755）；合約沒有保證提供，缺少時 patch 用 100644。 */
  mode?: string;
  binary?: boolean;
  additions: number;
  deletions: number;
  hunks: Hunk[];
}

export interface DiffResult {
  files: FileDiff[];
  truncated?: boolean;
}

export type DiffMode = 'worktree' | 'staged' | 'commit' | 'range';

export interface TreeEntry {
  name: string;
  type: 'blob' | 'tree' | 'symlink' | 'submodule';
  mode: string;
  size?: number;
  sha: string;
}

export interface Tree {
  rev_sha: string;
  path: string;
  entries: TreeEntry[];
}

export interface BlameLine {
  n: number;
  sha: string;
  author: string;
  time: string;
  subject?: string;
  text: string;
}

export interface Blame {
  lines: BlameLine[];
  commits: Record<string, { author: string; time: string; subject: string }>;
}

export interface SearchResult {
  sha: string;
  subject: string;
  author: string;
  time: string;
  path?: string;
  line?: number;
  text?: string;
}

export interface Resolved {
  sha: string;
  type: 'commit' | 'tag' | 'tree' | 'blob';
  target?: string;
  ref?: string;
}

export interface Remote {
  name: string;
  url: string;
  push_url?: string;
}

export interface ConflictFile {
  base?: string;
  ours: string;
  theirs: string;
  merged: string;
}

export interface Credential {
  id: string;
  label: string;
  kind: 'https-token' | 'ssh-key';
  host?: string;
  username?: string;
  fingerprint?: string;
  public_key?: string;
  created?: string;
}

export type SyncState = 'cloning' | 'idle' | 'syncing' | 'error' | 'diverged';

export interface SyncInfo {
  id: string;
  name: string;
  url: string;
  dest: string;
  mode: 'mirror' | 'track';
  branch?: string;
  interval_seconds: number;
  credential_id?: string;
  auto_pull?: boolean;
  webhook?: boolean;
  paused?: boolean;
  state: SyncState;
  last_checked?: string;
  last_synced?: string;
  last_error?: string;
  head?: string;
  remote_head?: string;
  ahead?: number;
  behind?: number;
  created?: string;
}

export interface SyncEvent {
  time: string;
  trigger: 'poll' | 'webhook' | 'manual';
  old_head?: string;
  new_head?: string;
  new_commits?: number;
  result: 'updated' | 'up_to_date' | 'diverged' | 'error';
  message?: string;
}

/** WebSocket `git.sync` 事件（GIT_API.md §4）。 */
export interface SyncUpdate {
  id: string;
  name: string;
  state: SyncState;
  old_head?: string;
  new_head?: string;
  new_commits?: number;
  error?: string;
}

export interface JobUpdate {
  id: string;
  type?: string;
  state: 'queued' | 'running' | 'succeeded' | 'failed' | 'canceled';
  progress: number;
  message?: string;
  result?: unknown;
  error?: string;
}

export interface UnsafeDetail {
  file?: string;
  key?: string;
  value?: string;
  reason?: string;
}
