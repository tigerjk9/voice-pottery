import test from 'node:test';
import assert from 'node:assert/strict';
import { KeySource, KEYS, STRENGTHS, keyFor } from '../js/keys.js';
import { Shaper } from '../js/shaper.js';
import { densityWord, ridgeCycles, potStats } from '../js/geometry.js';
import { levelWord } from '../js/analysis.js';

/** 한 건반을 고른 세기로 sec초 누른 항아리 */
function hold(id, strength, sec) {
  const k = new KeySource(), s = new Shaper();
  s.start(); k.setStrength(strength); k.press(id);
  for (let i = 0; i < sec * 60; i++) s.push(k.read(), 1 / 60);
  return s;
}

test('건반 = 높낮이: 왼쪽에서 오른쪽으로 높아지고, 성긴·보통·촘촘한 무늬가 모두 나온다', () => {
  for (let i = 1; i < KEYS.length; i++) assert.ok(KEYS[i].freq > KEYS[i - 1].freq);
  assert.equal(new Set(KEYS.map((k) => k.key)).size, KEYS.length);
  assert.deepEqual([...new Set(KEYS.map((k) => densityWord(ridgeCycles(k.freq))))], ['성긴 무늬', '보통 무늬', '촘촘한 무늬']);
});

test('세기는 고른 대로 이어진다: 오래 눌러도 세지지 않고, 작고 길게·크고 짧게를 따로 낼 수 있다', () => {
  const soft = hold('E5', 'soft', 5), loud = hold('E5', 'loud', 1);
  assert.deepEqual(new Set(soft.rows.map((r) => r.l)), new Set([0.2]));
  assert.deepEqual(new Set(loud.rows.map((r) => r.l)), new Set([0.85]));
  assert.ok(soft.rows.length > 45 && !soft.surprised);
  const wide = (s) => potStats(hold('A4', s, 5).rows).maxWidth;
  assert.ok(wide('soft') < wide('mid') && wide('mid') < wide('loud'), '같은 길이면 센 쪽이 넓다');
  assert.deepEqual(STRENGTHS.slice(0, 3).map((s) => levelWord(s.level)), ['작은 소리', '보통 소리', '큰 소리'], '단추 이름과 바늘의 말이 같다');
});

test("'너무 크게'는 흙이 놀라 자라지 않는다", () => {
  const s = hold('A4', 'over', 1);
  assert.equal(s.rows.length, 0);
  assert.equal(s.surprised, true);
});

test('손을 떼면 조용, 나중에 누른 건반이 소리를 낸다', () => {
  const k = new KeySource();
  k.press('C4'); k.press('G4');
  assert.equal(k.read().freq, 392);
  k.release('G4');
  assert.equal(k.read().freq, 261.63);
  k.release('C4');
  assert.equal(k.read().active, false);
  assert.equal(k.press('nope'), null);
});

test('자판은 자리(code)로 찾는다: 한글 입력 상태에서도 된다', () => {
  assert.equal(keyFor({ key: 'ㅁ', code: 'KeyA' }).id, 'C4');
  assert.equal(keyFor({ key: ';', code: 'Semicolon' }).id, 'E5');
  assert.equal(keyFor({ key: 'Z' }).id, 'C3', 'code가 없는 자판은 글자로');
  assert.equal(keyFor({ key: 'q', code: 'KeyQ' }), undefined);
});
