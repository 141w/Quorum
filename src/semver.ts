/**
 * 最小 semver 解析与范围匹配：只覆盖插件 engines.quorum 常用写法。
 *
 * 支持：精确 (0.2.0 / 0.2)、比较符 (>=0.2.0 / >0.1 / <=1.0)、
 * caret (^0.2.0)、tilde (~0.2.0)、空格分隔的与集、|| 分隔的或集。
 * 支持预发布标识（按 semver 优先级比较）；不支持通配符 * 与 hyphen 区间。
 */

export interface SemVer {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

const VERSION_PATTERN = /^(\d+)\.(\d+)(?:\.(\d+))?(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const COMPARATOR_PATTERN = /^(>=|<=|>|<|=|\^|~)?\s*(.+)$/;

export function parseVersion(raw: string): SemVer | null {
  const match = VERSION_PATTERN.exec(String(raw ?? '').trim());
  if (!match) return null;
  const prerelease = (match[4] ?? '').split('.').filter(Boolean);
  if (prerelease.some((id) => /^\d+$/.test(id) && id.length > 1 && id.startsWith('0'))) return null;
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3] ?? 0), prerelease };
}

function parseComparator(raw: string): { operator: string; target: SemVer } | null {
  const match = COMPARATOR_PATTERN.exec(raw.trim());
  if (!match) return null;
  const target = parseVersion(match[2] ?? '');
  return target ? { operator: match[1] ?? '', target } : null;
}

function compare(a: SemVer, b: SemVer): number {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  if (a.patch !== b.patch) return a.patch - b.patch;
  if (a.prerelease.length === 0 && b.prerelease.length === 0) return 0;
  if (a.prerelease.length === 0) return 1;
  if (b.prerelease.length === 0) return -1;
  for (let i = 0; i < Math.max(a.prerelease.length, b.prerelease.length); i++) {
    const left = a.prerelease[i];
    const right = b.prerelease[i];
    if (left === undefined) return -1;
    if (right === undefined) return 1;
    if (left === right) continue;
    const leftNumeric = /^\d+$/.test(left);
    const rightNumeric = /^\d+$/.test(right);
    if (leftNumeric && rightNumeric) {
      if (left.length !== right.length) return left.length - right.length;
      return left < right ? -1 : left > right ? 1 : 0;
    }
    if (leftNumeric) return -1;
    if (rightNumeric) return 1;
    return left < right ? -1 : 1;
  }
  return 0;
}

function compareWith(current: SemVer, operator: string, target: SemVer): boolean {
  const cmp = compare(current, target);
  switch (operator) {
    case '': case '=': return cmp === 0;
    case '>': return cmp > 0;
    case '>=': return cmp >= 0;
    case '<': return cmp < 0;
    case '<=': return cmp <= 0;
    default: return false;
  }
}

function caretUpper(target: SemVer): SemVer {
  if (target.major > 0) return { major: target.major + 1, minor: 0, patch: 0, prerelease: [] };
  if (target.minor > 0) return { major: 0, minor: target.minor + 1, patch: 0, prerelease: [] };
  return { major: 0, minor: 0, patch: target.patch + 1, prerelease: [] };
}

function tildeUpper(target: SemVer): SemVer {
  return { major: target.major, minor: target.minor + 1, patch: 0, prerelease: [] };
}

/** 单个比较子句：^x.y.z / ~x.y.z / >=x.y.z / x.y.z。 */
function matchComparator(current: SemVer, raw: string): boolean {
  const clause = raw.trim();
  if (!clause) return true;
  const parsed = parseComparator(clause);
  if (!parsed) return false;
  const { operator, target } = parsed;
  if (operator === '^') {
    return compare(current, target) >= 0 && compare(current, caretUpper(target)) < 0;
  }
  if (operator === '~') {
    return compare(current, target) >= 0 && compare(current, tildeUpper(target)) < 0;
  }
  return compareWith(current, operator, target);
}

/** 判断 current 是否满足 range；range 为空视为不限制。 */
export function satisfies(currentRaw: string, range: string | undefined): boolean {
  if (!range || !String(range).trim()) return true;
  const current = parseVersion(currentRaw);
  if (!current) return false;
  const alternatives = String(range).split('||');
  for (const alternative of alternatives) {
    const clauses = alternative.trim().split(/\s+/).filter(Boolean);
    if (clauses.length === 0) continue;
    if (clauses.every((clause) => matchComparator(current, clause))) return true;
  }
  return false;
}

/** 解析失败时返回 null，便于 doctor 区分"不兼容"与"写错了"。 */
export function validateRange(range: string | undefined): string | null {
  if (!range || !String(range).trim()) return null;
  for (const alternative of String(range).split('||')) {
    const clauses = alternative.trim().split(/\s+/).filter(Boolean);
    if (clauses.length === 0) return '空的范围子句';
    for (const clause of clauses) {
      if (!parseComparator(clause)) return '无法解析的版本约束: ' + clause;
    }
  }
  return null;
}
