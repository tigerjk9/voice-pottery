import test from 'node:test';
import assert from 'node:assert/strict';
import { makePot } from '../js/pot.js';
import { compareSentences } from '../js/compare.js';

const pot = (name, n, r, f) => makePot({ name, rows: Array.from({ length: n }, () => ({ r, f, l: 0.5 })), id: `p${name}xx` });

test('넓이·키·무늬를 각각 한 문장으로 견준다', () => {
  const s = compareSentences(pot('큰소리', 40, 1.1, 220), pot('작은소리', 80, 0.5, 660));
  assert.equal(s.length, 3);
  assert.match(s[0], /배가 더 넓은 쪽: '큰소리'\(약 2\.2배\)/);
  assert.match(s[1], /키가 더 큰 쪽: '작은소리'/);
  assert.match(s[1], /8\.0초와 4\.0초/);
  assert.match(s[2], /무늬가 더 촘촘한 쪽: '작은소리'/);
});

test('비슷하면 비슷하다고 말한다, 음이 없으면 무늬 없음', () => {
  const s = compareSentences(pot('가', 30, 0.6, 0), pot('나', 31, 0.61, 0));
  assert.match(s[0], /비슷/);
  assert.match(s[1], /비슷/);
  assert.match(s[2], /무늬가 없어요/);
});
