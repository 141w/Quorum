#!/usr/bin/env node
/**
 * Merkle 证明的边界测试。
 *
 * 重点：奇数长度批次的末尾节点必须能通过 verifyMerkleProof。
 * 原来奇数末尾不推自哈希兄弟，verify 恒返回 false —— 审计链在奇数批次上静默失效。
 */
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, '..', 'dist', 'audit-merkle.js');

let failures = 0;
function check(name, cond, extra = '') {
  console.log((cond ? '  PASS ' : '  FAIL ') + name + (cond || !extra ? '' : ' — ' + extra));
  if (!cond) failures++;
}

const mod = await import('file://' + dist);
const { merkleProof, verifyMerkleProof } = mod;

// 1) 所有长度（含奇数）的每个叶子都能验证通过
for (const count of [1, 2, 3, 4, 5, 7, 8, 9]) {
  const leaves = Array.from({ length: count }, (_, i) => 'leaf-' + i);
  let allOk = true;
  let firstBad = '';
  for (let i = 0; i < count; i++) {
    const proof = merkleProof(leaves, i);
    if (!verifyMerkleProof(leaves[i], proof.root, proof.steps)) {
      allOk = false;
      firstBad = 'index ' + i;
      break;
    }
  }
  check('长度 ' + count + ' 全部叶子证明可验证', allOk, firstBad);
}

// 2) 篡改叶子必须验证失败（证明不是恒真）
const leaves = ['a', 'b', 'c'];
const p = merkleProof(leaves, 2);
check('篡改叶子验证失败', verifyMerkleProof('hacked', p.root, p.steps) === false);

// 3) 越界下标要抛错，不能静默返回
let threw = false;
try { merkleProof(leaves, 99); } catch { threw = true; }
check('越界下标抛错', threw);

console.log(failures === 0 ? '\nMerkle 证明边界测试全部通过' : '\n有 ' + failures + ' 项失败');
process.exit(failures === 0 ? 0 : 1);
