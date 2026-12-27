import test from 'node:test';
import assert from 'node:assert/strict';
import { rms, toDb, detectPitch, calibrateFloor, capFor, loudness, pitchNorm, noteName, median } from '../js/analysis.js';

const SR = 48000;
function sine(freq, { n = 2048, amp = 0.3, sr = SR, harmonics = [] } = {}) {
  const b = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let v = amp * Math.sin((2 * Math.PI * freq * i) / sr);
    harmonics.forEach((h, k) => { v += amp * h * Math.sin((2 * Math.PI * freq * (k + 2) * i) / sr); });
    b[i] = v;
  }
  return b;
}
// 시험이 매번 같은 값을 내도록 씨앗 있는 난수
function rng(seed = 7) { let s = seed; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }

test('RMS: 진폭 a인 사인파는 a/√2', () => {
  assert.ok(Math.abs(rms(sine(440, { amp: 0.5 })) - 0.5 / Math.SQRT2) < 0.005);
  assert.equal(rms(new Float32Array(0)), 0);
  assert.equal(rms(new Float32Array(100)), 0);
});

test('dB: 1 → 0dB, 0.1 → -20dB, 0 → -100', () => {
  assert.equal(toDb(1), 0);
  assert.ok(Math.abs(toDb(0.1) + 20) < 1e-9);
  assert.equal(toDb(0), -100);
});

for (const f of [220, 330, 440, 660]) {
  test(`음 높이: ${f}Hz 사인파를 ±2% 안으로`, () => {
    const r = detectPitch(sine(f), SR);
    assert.equal(r.voiced, true);
    assert.ok(Math.abs(r.freq - f) / f < 0.02, `got ${r.freq}`);
    assert.ok(r.confidence > 0.9);
  });
}

test('음 높이: 배음이 섞인 목소리 비슷한 소리(196Hz)와 44.1kHz', () => {
  const r = detectPitch(sine(196, { harmonics: [0.6, 0.3, 0.15] }), SR);
  assert.ok(r.voiced && Math.abs(r.freq - 196) / 196 < 0.02, `got ${r.freq}`);
  const r2 = detectPitch(sine(523.25, { sr: 44100 }), 44100);
  assert.ok(r2.voiced && Math.abs(r2.freq - 523.25) / 523.25 < 0.02, `got ${r2.freq}`);
});

test('음 높이: 흰 잡음은 음 없음(unvoiced)', () => {
  const rand = rng(3);
  const b = new Float32Array(2048);
  for (let i = 0; i < b.length; i++) b[i] = (rand() * 2 - 1) * 0.3;
  assert.equal(detectPitch(b, SR).voiced, false);
});

test('음 높이: 너무 작은 소리·고요는 음 없음', () => {
  assert.equal(detectPitch(sine(440, { amp: 0.001 }), SR).voiced, false);
  assert.equal(detectPitch(new Float32Array(2048), SR).voiced, false);
});

test('음 높이: 범위 밖(40Hz)은 음 없음', () => {
  assert.equal(detectPitch(sine(40), SR).voiced, false);
});

test('고요 맞추기: 중앙값이라 기침 한 번에 흔들리지 않는다', () => {
  const dbs = Array.from({ length: 90 }, (_, i) => -62 + (i % 5) * 0.5);
  dbs[10] = -10; dbs[11] = -12; dbs[12] = -15; // 기침
  const cal = calibrateFloor(dbs);
  assert.ok(cal.floorDb > -62.5 && cal.floorDb < -60.5, String(cal.floorDb));
  assert.equal(cal.noisy, false);
  assert.equal(cal.samples, 90);
  assert.equal(cal.capDb, capFor(cal.floorDb));
});

test('고요 맞추기: 시끄러운 교실이면 noisy, 값이 없으면 기본값', () => {
  assert.equal(calibrateFloor([-35, -36, -34]).noisy, true);
  const empty = calibrateFloor([]);
  assert.equal(empty.samples, 0);
  assert.equal(empty.floorDb, -70);
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 2, 3]), 2.5);
});

test('너무 큰 소리 문턱: 조용한 방 -20, 시끄러운 방 -3을 넘지 않음', () => {
  assert.equal(capFor(-80), -20);
  assert.equal(capFor(-60), -15);
  assert.equal(capFor(-30), -3);
});

test('세기 → 흙 미는 힘: 바닥 근처 0, 문턱 바로 아래 1, 문턱 넘으면 over', () => {
  const cal = calibrateFloor(Array(30).fill(-60));
  assert.equal(loudness(-60, cal).level, 0);
  assert.equal(loudness(-60, cal).active, false);
  const mid = loudness(-35, cal);
  assert.ok(mid.level > 0.3 && mid.level < 0.8 && mid.active && !mid.over);
  const near = loudness(cal.capDb - 0.1, cal);
  assert.ok(near.level > 0.98 && !near.over);
  const loud = loudness(cal.capDb + 1, cal);
  assert.equal(loud.over, true);
  assert.equal(loud.level, 1);
});

test('소리 없는 마이크(-100dB): 들리지도 않는 잡음을 소리로 치지 않는다', () => {
  const cal = calibrateFloor(Array(60).fill(-100));
  assert.equal(loudness(-80, cal).active, false);
  assert.equal(loudness(-45, cal).active, true);
});

test('높낮이 눈금과 계이름', () => {
  assert.equal(pitchNorm(0), 0);
  assert.equal(pitchNorm(100), 0);
  assert.ok(Math.abs(pitchNorm(1000) - 1) < 1e-9);
  assert.ok(pitchNorm(440) > pitchNorm(220));
  assert.equal(noteName(440), '라');
  assert.equal(noteName(261.63), '도');
  assert.equal(noteName(0), '');
});
