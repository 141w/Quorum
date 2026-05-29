export interface GitStatus {
  branch: string
  is_dirty: boolean
  staged: string[]
  unstaged: string[]
  untracked: string[]
  ahead: number
  behind: number
}

export interface GitDiffFile {
  path: string
  insertions: number
  deletions: number
  diff: string
}

export interface GitDiff {
  files: GitDiffFile[]
  total_insertions: number
  total_deletions: number
}

export interface GitCommit {
  hash: string
  message: string
  author: string
  date: string
  files_changed: number
}

export interface GitLog {
  commits: GitCommit[]
}

export interface GitBranch {
  current: string
  local: string[]
  remote: string[]
}
