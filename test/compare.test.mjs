import test from 'node:test';
import assert from 'node:assert/strict';
import { makePot, validatePot } from '../js/pot.js';
import { Shaper } from '../js/shaper.js';
import { compareSentences, soundWords } from '../js/compare.js';
import { cleanPredict, predictSentences, moldOutline } from '../js/predict.js';

/** steps: [세기(null이면 쉼), 높이Hz, 초] 를 실제 규칙으로 빚는다 */
function rowsOf(steps) {
  const s = new Shaper(); s.start();
  for (const [level, freq, sec] of steps) {
    const f = { level: level ?? 0, active: level !== null, over: false, freq, voiced: freq > 0, confidence: 1 };
    for (let i = 0; i < Math.round(sec * 60); i++) s.push(f, 1 / 60);
  }
  return s.rows;
}
const pot = (name, ...steps) => makePot({ name, rows: rowsOf(steps) });

test('넓이와 세기가 같은 쪽: 더 큰 소리를 낸 자리가 있었다', () => {
  const s = compareSentences(pot('큰', [0.9, 220, 4]), pot('작은', [0.2, 660, 8]));
  assert.equal(s.length, 3);
  assert.match(s[0], /배가 더 넓은 쪽: '큰'\(실선\), 약 \d\.\d배\. 더 큰 소리를 낸 자리가 있었어요/);
  assert.match(s[1], /키가 더 큰 쪽: '작은'\(점선\).*8\.0초와 4\.0초/);
  assert.match(s[2], /무늬가 더 촘촘한 쪽: '작은'\(점선\)\. 대체로 더 높은 소리/);
});

test('넓이와 세기가 어긋남(작고 길게 / 크고 짧게): 넓은 쪽을 더 큰 소리라고 하지 않는다', () => {
  const a = pot('크고 짧게', [0.95, 300, 0.6]), b = pot('작고 길게', [0.35, 300, 4]);
  for (const [x, y] of [[a, b], [b, a]]) {
    const [s] = compareSentences(x, y);
    assert.match(s, /배가 더 넓은 쪽: '작고 길게'/);
    assert.match(s, /하지만 더 큰 소리를 낸 쪽은 '크고 짧게'/);
    assert.match(s, /더 오래 내서 흙이 넓어질 시간/);
    assert.doesNotMatch(s, /자리가 있었어요/);
  }
});

test('세기는 같고 길이만 다름 / 넓이는 같고 세기만 다름', () => {
  assert.match(compareSentences(pot('길게', [0.8, 300, 3]), pot('짧게', [0.8, 300, 0.8]))[0], /'길게'.*세기는 비슷해요\. 가장 크게 낸 소리를 더 오래/);
  const same = { r: 0.6, f: 300 };
  const p = (name, l) => makePot({ name, rows: Array.from({ length: 20 }, () => ({ ...same, l })) });
  assert.match(compareSentences(p('셈', 0.9), p('여림', 0.3))[0], /가장 넓은 배는 비슷해요\. 하지만 더 큰 소리를 낸 쪽은 '셈'\(실선\)/);
  assert.match(compareSentences(p('가', 0.5), p('나', 0.52))[0], /세기도 비슷해요/);
});

test('어긋났는데 더 오래 낸 것도 아니면 길이 탓으로 돌리지 않는다', () => {
  // 크게 잠깐 낸 뒤 작게 길게: 더 큰 소리이고 더 오래 냈지만 배는 좁다
  const [s] = compareSentences(pot('가', [0.95, 300, 0.3], [0.05, 300, 8]), pot('나', [0.6, 300, 4]));
  assert.match(s, /배가 더 넓은 쪽: '나'.*하지만 더 큰 소리를 낸 쪽은 '가'.*차례와 길이/);
  assert.doesNotMatch(s, /더 오래 내서/);
});

test('무작위 항아리 400쌍: 문장이 저장된 숫자와 어긋나지 않는다', () => {
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const any = (n) => pot(n, ...Array.from({ length: 1 + Math.floor(rnd() * 4) }, () => [rnd() < 0.2 ? null : 0.05 + rnd() * 0.95, rnd() < 0.2 ? 0 : 120 + rnd() * 600, 0.3 + rnd() * 3]));
  for (let i = 0; i < 400; i++) {
    const a = any('가'), b = any('나');
    if (a.r.length < 2 || b.r.length < 2) continue;
    const s = compareSentences(a, b).join(' '), peak = (p) => Math.max(...p.l), sound = (p) => p.l.filter((l) => l > 0).length;
    const of = (n) => (n === '가' ? [a, b] : [b, a]);
    const wide = /배가 더 넓은 쪽: '(.)'/.exec(s), loud = /더 큰 소리를 낸 쪽은 '(.)'/.exec(s);
    if (wide) { const [x, y] = of(wide[1]); assert.ok(Math.max(...x.r) > Math.max(...y.r)); if (/낸 자리가 있었어요/.test(s)) assert.ok(peak(x) > peak(y), s); if (/넓어질 시간/.test(s)) assert.ok(sound(x) > sound(y), s); }
    if (loud) { const [x, y] = of(loud[1]); assert.ok(peak(x) > peak(y), s); }
    const only = /'(.)'\(..\)에만 무늬/.exec(s);
    if (only) assert.ok(of(only[1])[1].f.every((f) => f === 0));
  }
});

test('음이 없으면: 둘 다 무늬 없음, 한쪽만이면 더 높은 소리라고 하지 않는다', () => {
  const quiet = pot('속삭임', [0.4, 0, 3]);
  assert.match(compareSentences(quiet, pot('나', [0.4, 0, 3]))[2], /둘 다 음 높이가 잡히지 않아/);
  const s = compareSentences(quiet, pot('노래', [0.4, 400, 3]))[2];
  assert.match(s, /'노래'\(점선\)에만 무늬가 있어요/);
  assert.doesNotMatch(s, /높은 소리/);
});

test('이름이 같아도 실선·점선으로 구분된다', () => {
  const s = compareSentences(pot('', [0.9, 220, 4]), pot('', [0.2, 660, 8]));
  assert.match(s[0], /\(실선\)/); assert.match(s[1], /\(점선\)/);
});

test('예측 견주기: 넓이·무늬·실제로 낸 소리를 사실대로, 맞고 틀림 없이', () => {
  const p = { goal: 'soft-high', w: 1.2, d: 0.7 };
  const s = predictSentences(p, rowsOf([[0.9, 150, 4]]));
  assert.match(s[0], /예측 1\.2, 결과 2\.\d\. 예측보다 넓어요/);
  assert.match(s[1], /예측은 촘촘한 무늬, 결과는 성긴 무늬\. 예측보다 성겨요/);
  assert.equal(s[2], '실제로 낸 소리: 큰 소리, 낮은 음, 모두 4.0초.');
  assert.match(predictSentences({ ...p, w: 2.2, d: 0.24 }, rowsOf([[0.9, 150, 4]])).join(' '), /비슷해요.*비슷해요/);
  assert.match(predictSentences(p, rowsOf([[0.4, 0, 3]]))[1], /무늬 없음.*잡히지 않았어요/);
  assert.doesNotMatch(s.join(' '), /정답|틀|맞|잘했|점수/);
  assert.equal(soundWords(rowsOf([[0.2, 150, 2], [0.9, 600, 2]])), '작은 소리부터 큰 소리까지, 낮은 음부터 높은 음까지');
});

test('예측은 항아리와 함께 저장되고, 옛 기록과 망가진 예측도 그대로 열린다', () => {
  const rows = rowsOf([[0.5, 300, 2]]);
  const p = makePot({ rows, predict: { goal: 'free', w: 9, d: 0.5 }, why: ' 작게\n냈어요 ' });
  assert.deepEqual(validatePot(JSON.parse(JSON.stringify(p))), p);
  assert.deepEqual([p.predict.w, p.why], [2.4, '작게 냈어요']);
  assert.equal('predict' in validatePot({ ...p, predict: { goal: 'x' } }), false);
  assert.equal(cleanPredict({ goal: 'free', w: NaN, d: 1 }), null);
  const [right, left] = moldOutline({ goal: 'free', w: 2, d: 0.5 });
  assert.ok(Math.abs(Math.max(...right.map((q) => q.x)) - 1) < 0.05 && left.every((q) => q.x < 0));
});
