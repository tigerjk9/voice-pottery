import test from 'node:test';
import assert from 'node:assert/strict';
import { Shaper, ROW_RATE, MAX_ROWS, R_MIN, R_QUIET, R_MAX, WAIT_ROWS, MAX_STEP, MAX_PINCH } from '../js/shaper.js';

const DT = 1 / 60;
const voice = (level, freq = 330) => ({ level, active: true, over: false, freq, voiced: freq > 0, confidence: 0.95 });
const quiet = () => ({ level: 0, active: false, over: false, freq: 0, voiced: false, confidence: 0 });
const shout = () => ({ level: 1, active: true, over: true, freq: 300, voiced: true, confidence: 0.9 });
function feed(s, frame, seconds) { const out = []; for (let i = 0; i < Math.round(seconds / DT); i++) { const e = s.push(frame, DT); if (e.row) out.push(e.row); } return out; }

test('시작 전(idle)에는 소리를 넣어도 쌓이지 않는다', () => {
  const s = new Shaper();
  feed(s, voice(0.5), 1);
  assert.equal(s.rows.length, 0);
});

test('첫 소리가 나기 전에는 기다린다(조용함으로 목부터 쌓지 않음)', () => {
  const s = new Shaper(); s.start();
  feed(s, quiet(), 2);
  assert.equal(s.rows.length, 0);
  assert.equal(s.waiting, true);
  feed(s, voice(0.5), 1);
  assert.ok(Math.abs(s.rows.length - ROW_RATE) <= 1, String(s.rows.length));
});

test('시간이 지나면 위로 자란다: 1초에 약 10줄', () => {
  const s = new Shaper(); s.start();
  feed(s, voice(0.3), 3);
  assert.ok(Math.abs(s.rows.length - 30) <= 1);
});

test('큰 소리일수록 배가 넓다(같은 시간 빚었을 때)', () => {
  const a = new Shaper(); a.start(); feed(a, voice(0.15), 2);
  const b = new Shaper(); b.start(); feed(b, voice(0.9), 2);
  const ra = a.rows.at(-1).r, rb = b.rows.at(-1).r;
  assert.ok(rb > ra + 0.3, `${ra} vs ${rb}`);
  assert.ok(rb <= R_MAX && ra >= R_QUIET - 1e-9);
});

test('흙은 천천히 따라온다: 갑자기 커져도 한 줄 만에 끝까지 가지 않음', () => {
  const s = new Shaper(); s.start();
  feed(s, voice(0), 1);
  const before = s.rows.at(-1).r;
  const rows = feed(s, voice(1), 0.1);
  assert.ok(rows[0].r < before + (R_MAX - before) * 0.5);
});

test('한 줄에 반지름이 바뀌는 폭은 MAX_STEP(목은 MAX_PINCH) 이하: 흙이 접시처럼 튀어나오지 않음', () => {
  const s = new Shaper(); s.start();
  feed(s, voice(0), 1); feed(s, voice(1), 1); feed(s, quiet(), 1); feed(s, voice(1), 1);
  for (let i = 1; i < s.rows.length; i++) {
    const d = s.rows[i].r - s.rows[i - 1].r;
    assert.ok(d <= MAX_STEP + 0.001 && d >= -MAX_PINCH - 0.001, `row ${i}: ${d}`);
  }
});

test('조용하면 목이 잘록해지고, 1.2초 넘으면 더 쌓지 않고 기다린다', () => {
  const s = new Shaper(); s.start();
  feed(s, voice(0.8), 2);
  const belly = s.rows.at(-1).r;
  feed(s, quiet(), 4);
  const neck = s.rows.at(-1).r;
  assert.ok(neck < belly * 0.75, `${belly} → ${neck}`);
  assert.ok(neck >= R_MIN);
  const n = s.rows.length;
  assert.ok(n <= 20 + WAIT_ROWS + 1, String(n));
  assert.equal(s.waiting, true);
  feed(s, voice(0.8), 1);
  assert.ok(s.rows.length > n + 8, '다시 소리를 내면 이어서 자란다');
  assert.ok(s.rows.at(-1).r > neck);
});

test('높낮이: 또렷한 음만 Hz로 남고, 음이 없으면 0', () => {
  const s = new Shaper(); s.start();
  feed(s, voice(0.5, 440), 1);
  feed(s, { ...voice(0.5, 0), voiced: false }, 1);
  feed(s, { ...voice(0.5, 500), confidence: 0.4 }, 1); // 흐릿한 음
  assert.equal(s.rows[5].f, 440);
  assert.equal(s.rows[15].f, 0);
  assert.equal(s.rows[25].f, 0);
});

test('너무 큰 소리: 흙이 놀라 키도 배도 그대로, surprised 표시', () => {
  const s = new Shaper(); s.start();
  feed(s, voice(0.5), 1);
  const n = s.rows.length, r = s.rows.at(-1).r;
  feed(s, shout(), 2);
  assert.equal(s.rows.length, n);
  assert.equal(s.rows.at(-1).r, r);
  assert.equal(s.surprised, true);
  feed(s, quiet(), 2);
  assert.equal(s.surprised, false, '1.5초 지나면 안내가 사라진다');
});

test('멈춤 중에는 쌓이지 않고, 다시 시작하면 이어진다', () => {
  const s = new Shaper(); s.start();
  feed(s, voice(0.5), 1);
  s.pause();
  const n = s.rows.length;
  feed(s, voice(0.5), 1);
  assert.equal(s.rows.length, n);
  s.start();
  feed(s, voice(0.5), 1);
  assert.ok(s.rows.length > n);
});

test('16초가 차면 저절로 다 빚어진다', () => {
  const s = new Shaper(); s.start();
  feed(s, voice(0.5), 20);
  assert.equal(s.rows.length, MAX_ROWS);
  assert.equal(s.state, 'done');
});

test('지금 자라는 줄(liveRow): 0~1 사이 진행도', () => {
  const s = new Shaper(); s.start();
  feed(s, voice(0.5), 1.05);
  const live = s.liveRow();
  assert.ok(live && live.frac > 0 && live.frac <= 1);
  s.pause();
  assert.equal(s.liveRow(), null);
});

test('다시 빚기(reset)와 불러오기(load)', () => {
  const s = new Shaper(); s.start(); feed(s, voice(0.5), 1);
  s.reset();
  assert.equal(s.rows.length, 0);
  assert.equal(s.state, 'idle');
  s.load([{ r: 0.5, f: 300, l: 0.4 }, { r: 0.6, f: 0, l: 0 }]);
  assert.equal(s.state, 'done');
  assert.equal(s.rows.length, 2);
});
