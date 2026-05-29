import http from './http'
import type { GitStatus, GitDiff, GitLog, GitBranch } from '@/types/git'

export const gitApi = {
  status: () =>
    http.get<GitStatus>('/commands/git/status'),

  diff: (staged?: boolean) =>
    http.get<GitDiff>('/commands/git/diff', {
      params: staged ? { staged: true } : {}
    }),

  log: (count = 10) =>
    http.get<GitLog>('/commands/git/log', {
      params: { count }
    }),

  branch: () =>
    http.get<GitBranch>('/commands/git/branch'),
}

export const workspaceApi = {
  writeFile: (path: string, content: string) =>
    http.post('/commands/write-file', { path, content }),

  summonAgent: (uuid: string, roleKey: string, reason: string) =>
    http.post(`/sessions/${uuid}/summon-agent`, {
      role_key: roleKey,
      reason
    }),

  getTasks: (uuid: string) =>
    http.get(`/sessions/${uuid}/tasks`),

  bindWorkspace: (uuid: string, path: string) =>
    http.post(`/sessions/${uuid}/workspace`, { path }),
}
