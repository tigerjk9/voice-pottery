import test from 'node:test';
import assert from 'node:assert/strict';
import { KeySource, KEYS, holdLevel, LEGATO_MS, LEGATO_MAX } from '../js/keys.js';

test('건반 = 높낮이: 왼쪽에서 오른쪽으로 높아지고, 자판이 겹치지 않는다', () => {
  for (let i = 1; i < KEYS.length; i++) assert.ok(KEYS[i].freq > KEYS[i - 1].freq);
  assert.equal(new Set(KEYS.map((k) => k.key)).size, KEYS.length);
});

test('오래 누를수록 세다, 2.5초를 넘기면 너무 센 소리(over)', () => {
  const k = new KeySource();
  k.press('A4', 0);
  const f1 = k.read(500), f2 = k.read(2000), f3 = k.read(2600);
  assert.equal(f1.freq, 440);
  assert.ok(f1.active && f1.voiced && f1.level < f2.level);
  assert.equal(f2.over, false);
  assert.equal(f3.over, true);
  assert.equal(f3.level, 1);
  assert.ok(Math.abs(holdLevel(0) - 0.25) < 1e-9);
});

test('손을 떼면 조용, 나중에 누른 건반이 소리를 낸다', () => {
  const k = new KeySource();
  k.press('C4', 0); k.press('G4', 100);
  assert.equal(k.read(200).freq, 392);
  k.release('G4', 300);
  assert.equal(k.read(300).freq, 261.63);
  k.release('C4', 400);
  assert.equal(k.read(500).active, false);
  assert.equal(k.press('nope', 0), null);
});

test('이어 치기: 바로 다음 건반은 앞 세기를 이어 받되 1.5초 몫까지만', () => {
  const k = new KeySource();
  k.press('C4', 0); k.release('C4', 1000);
  k.press('D4', 1000 + LEGATO_MS - 50);
  assert.ok(k.read(1000 + LEGATO_MS - 50).level > holdLevel(0.9));
  k.releaseAll();
  k.press('E4', 0); k.release('E4', 5000);
  k.press('F4', 5100);
  assert.ok(Math.abs(k.read(5100).level - holdLevel(LEGATO_MAX)) < 1e-9);
  k.release('F4', 5200);
  k.press('G4', 5200 + LEGATO_MS + 100);
  assert.ok(Math.abs(k.read(5200 + LEGATO_MS + 100).level - holdLevel(0)) < 1e-9, '쉬었다 치면 처음부터');
});
