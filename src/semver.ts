/**
 * 最小 semver 解析与范围匹配：只覆盖插件 engines.quorum 常用写法。
 *
 * 支持：精确 (0.2.0)、比较符 (>=0.2.0 / >0.1 / <=1.0)、
 * caret (^0.2.0)、tilde (~0.2.0)、空格分隔的与集、|| 分隔的或集。
 * 不支持通配符 *、预发布标识与 hyphen 区间。
 */

export interface SemVer {
  major: number;
  minor: number;
  patch: number;
}

const VERSION_PATTERN = /^(\d+)\.(\d+)\.(\d+)/;

export function parseVersion(raw: string): SemVer | null {
  const match = VERSION_PATTERN.exec(String(raw ?? '').trim());
  if (!match) return null;
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) };
}

function compare(a: SemVer, b: SemVer): number {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  return a.patch - b.patch;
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
  if (target.major > 0) return { major: target.major + 1, minor: 0, patch: 0 };
  if (target.minor > 0) return { major: 0, minor: target.minor + 1, patch: 0 };
  return { major: 0, minor: 0, patch: target.patch + 1 };
}

function tildeUpper(target: SemVer): SemVer {
  return { major: target.major, minor: target.minor + 1, patch: 0 };
}

/** 单个比较子句：^x.y.z / ~x.y.z / >=x.y.z / x.y.z。 */
function matchComparator(current: SemVer, raw: string): boolean {
  const clause = raw.trim();
  if (!clause) return true;
  const operatorMatch = /^(>=|<=|>|<|=|\^|~)?\s*(.+)$/.exec(clause);
  if (!operatorMatch) return false;
  const operator = operatorMatch[1] ?? '';
  const target = parseVersion(operatorMatch[2] ?? '');
  if (!target) return false;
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
      const match = /^(>=|<=|>|<|=|\^|~)?\s*(.+)$/.exec(clause);
      if (!match || !parseVersion(match[2] ?? '')) return '无法解析的版本约束: ' + clause;
    }
  }
  return null;
}
