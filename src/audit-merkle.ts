import { createHash } from 'node:crypto';

export function sha256Hex(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/** 简单 Merkle 根：叶子是事件 id；空批次使用空串哈希。 */
export function merkleRoot(leaves: string[]): string {
  if (leaves.length === 0) return sha256Hex('');
  let level = leaves.map((leaf) => sha256Hex(leaf));
  while (level.length > 1) {
    const next: string[] = [];
    for (let i = 0; i < level.length; i += 2) {
      next.push(sha256Hex(level[i] + (level[i + 1] ?? level[i])));
    }
    level = next;
  }
  return level[0];
}

export function chainHash(previous: string, batchRoot: string): string {
  return sha256Hex((previous || '') + ':' + batchRoot);
}
export interface MerkleProofStep {
  hash: string;
  position: 'left' | 'right';
}

export function merkleProof(leaves: string[], index: number): { root: string; steps: MerkleProofStep[] } {
  if (index < 0 || index >= leaves.length) throw new Error('叶子下标越界');
  let level = leaves.map((leaf) => sha256Hex(leaf));
  let idx = index;
  const steps: MerkleProofStep[] = [];
  while (level.length > 1) {
    const sibling = idx % 2 === 0 ? idx + 1 : idx - 1;
    if (sibling < level.length) {
      steps.push({ hash: level[sibling], position: idx % 2 === 0 ? 'right' : 'left' });
    }
    const next: string[] = [];
    for (let i = 0; i < level.length; i += 2) next.push(sha256Hex(level[i] + (level[i + 1] ?? level[i])));
    level = next;
    idx = Math.floor(idx / 2);
  }
  return { root: level[0], steps };
}

export function verifyMerkleProof(leaf: string, root: string, steps: MerkleProofStep[]): boolean {
  let current = sha256Hex(leaf);
  for (const step of steps) {
    current = step.position === 'left' ? sha256Hex(step.hash + current) : sha256Hex(current + step.hash);
  }
  return current === root;
}

