/**
 * 插件评分：本地 JSONL 存储；默认 pending，管理员审核后计入聚合。
 */
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export type RatingStatus = 'pending' | 'approved' | 'rejected';

export interface PluginRating {
  ratingId: string;
  pluginId: string;
  version?: string;
  rating: number;
  comment?: string;
  agentId: string;
  status: RatingStatus;
  createdAt: string;
  reviewedAt?: string;
  reviewer?: string;
  updatedAt?: string;
  deleted?: boolean;
}

export interface RatingSummary {
  pluginId: string;
  average: number;
  count: number;
  ratings: PluginRating[];
}

function ratingPath(home: string): string {
  return join(home, 'plugin-ratings.jsonl');
}

export function loadRatings(home: string): PluginRating[] {
  const path = ratingPath(home);
  if (!existsSync(path)) return [];
  const rows: PluginRating[] = [];
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try { rows.push(JSON.parse(line)); } catch { /* skip */ }
  }
  const byId = new Map<string, PluginRating>();
  for (const row of rows) byId.set(row.ratingId, row);
  return [...byId.values()];
}

export function saveRating(home: string, rating: PluginRating): void {
  mkdirSync(home, { recursive: true });
  const path = ratingPath(home);
  appendFileSync(path, JSON.stringify(rating) + '\n', { mode: 0o600 });
  chmodSync(path, 0o600);
}

export function submitRating(home: string, input: { pluginId: string; version?: string; rating: number; comment?: string; agentId: string }): PluginRating {
  if (!/^[a-zA-Z0-9._-]+$/.test(input.pluginId)) throw new Error('pluginId 非法');
  if (!Number.isInteger(input.rating) || input.rating < 1 || input.rating > 5) throw new Error('rating 必须是 1..5 的整数');
  const rating: PluginRating = {
    ratingId: 'rt_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8),
    pluginId: input.pluginId,
    version: input.version,
    rating: input.rating,
    comment: input.comment?.slice(0, 1000),
    agentId: input.agentId,
    status: 'pending',
    createdAt: new Date().toISOString(),
  };
  saveRating(home, rating);
  return rating;
}

export function reviewRating(home: string, ratingId: string, decision: 'approved' | 'rejected', reviewer: string): PluginRating | null {
  const rows = loadRatings(home);
  const rating = rows.find((row) => row.ratingId === ratingId);
  if (!rating) return null;
  rating.status = decision;
  rating.reviewer = reviewer;
  rating.reviewedAt = new Date().toISOString();
  saveRating(home, rating);
  return rating;
}

export function updateRating(home: string, ratingId: string, agentId: string, input: { rating: number; comment?: string }): PluginRating | null {
  const rows = loadRatings(home);
  const rating = rows.find((row) => row.ratingId === ratingId && !row.deleted);
  if (!rating) return null;
  if (rating.agentId !== agentId) throw new Error('无权修改他人评分');
  if (!Number.isInteger(input.rating) || input.rating < 1 || input.rating > 5) throw new Error('rating 必须是 1..5 的整数');
  const next: PluginRating = {
    ...rating,
    rating: input.rating,
    comment: input.comment?.slice(0, 1000),
    status: 'pending',
    updatedAt: new Date().toISOString(),
  };
  saveRating(home, next);
  return next;
}

export function deleteRating(home: string, ratingId: string, agentId: string): PluginRating | null {
  const rows = loadRatings(home);
  const rating = rows.find((row) => row.ratingId === ratingId && !row.deleted);
  if (!rating) return null;
  if (rating.agentId !== agentId) throw new Error('无权修改他人评分');
  const next: PluginRating = { ...rating, deleted: true, status: 'rejected', updatedAt: new Date().toISOString() };
  saveRating(home, next);
  return next;
}

export function summarizeRatings(home: string, pluginId: string, includePending = false): RatingSummary {
  const all = loadRatings(home).filter((row) => row.pluginId === pluginId && !row.deleted);
  const approved = all.filter((row) => row.status === 'approved');
  const visible = includePending ? all : approved;
  const average = approved.length ? approved.reduce((sum, row) => sum + row.rating, 0) / approved.length : 0;
  return { pluginId, average: Math.round(average * 100) / 100, count: approved.length, ratings: visible };
}
