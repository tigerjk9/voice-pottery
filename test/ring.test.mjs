import test from 'node:test';
import assert from 'node:assert/strict';
import { ringPlan, RING_MAX, PARTIALS } from '../js/ring.js';

const contour = (fs) => fs.map((f, i) => ({ r: 0.5 + (i % 5) * 0.05, f, l: f ? 0.6 : 0 }));

test('울림은 빚을 때의 높낮이 흐름을 그대로 따른다', () => {
  const fs = [...Array(10).fill(262), ...Array(10).fill(330), ...Array(10).fill(392)];
  const plan = ringPlan(contour(fs));
  assert.equal(plan.fallback, false);
  assert.ok(Math.abs(plan.duration - 3) < 1e-9);
  assert.equal(plan.points[0].f, 262);
  assert.equal(plan.points.at(-1).f, 392);
  for (let i = 1; i < plan.points.length; i++) {
    assert.ok(plan.points[i].f >= plan.points[i - 1].f, '오르는 흐름이 유지된다');
    assert.ok(plan.points[i].t > plan.points[i - 1].t);
  }
});

test('숨 쉰 자리(음 없음)는 앞 음을 잇되 소리를 낮춘다', () => {
  const plan = ringPlan(contour([440, 440, 0, 0, 494, 494]));
  assert.equal(plan.points[2].f, 440);
  assert.ok(plan.points[2].g < plan.points[1].g / 2);
});

test('오래 빚어도 울림은 3.2초 안, 짧아도 0.8초는 울린다', () => {
  assert.equal(ringPlan(contour(Array(160).fill(300))).duration, RING_MAX);
  assert.equal(ringPlan(contour([300, 300, 300])).duration, 0.8);
  assert.ok(ringPlan(contour(Array(160).fill(300))).points.length <= 64);
});

test('음이 하나도 없으면 항아리 크기로 정한 한 음(넓을수록 낮게)', () => {
  const narrow = ringPlan(Array(20).fill({ r: 0.3, f: 0, l: 0 }));
  const wide = ringPlan(Array(20).fill({ r: 1.2, f: 0, l: 0 }));
  assert.equal(narrow.fallback, true);
  assert.ok(wide.points[0].f < narrow.points[0].f);
  assert.ok(narrow.points.every((p) => p.f === narrow.points[0].f));
});

test('배음은 정수배에서 살짝 어긋난 도자기 울림, 키 큰 항아리는 여운이 길다', () => {
  assert.equal(PARTIALS[0].ratio, 1);
  assert.ok(PARTIALS.slice(1).some((p) => Math.abs(p.ratio - Math.round(p.ratio)) > 0.005));
  assert.ok(ringPlan(contour(Array(150).fill(300))).tail > ringPlan(contour(Array(15).fill(300))).tail);
  for (const p of ringPlan(contour([300, 0, 310])).points) assert.ok(Number.isFinite(p.f) && p.f > 0 && p.g > 0 && p.g <= 1);
});

test('빈 항아리는 울리지 않는다', () => {
  const p = ringPlan([]);
  assert.equal(p.duration, 0);
  assert.equal(p.points.length, 0);
});
