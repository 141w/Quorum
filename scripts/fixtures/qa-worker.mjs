let input = '';
for await (const c of process.stdin) input += c;
if (input.includes('【对上一轮提问的答复】')) {
  process.stdout.write('已按答复实施完成。');
} else {
  const q = JSON.stringify({ question: '选 A 还是 B？', options: ['A', 'B'], context: '涉及兼容性' });
  process.stdout.write('初步结论：建议先做 X。\n[[QUESTION]]\n' + q + '\n[[/QUESTION]]');
}
