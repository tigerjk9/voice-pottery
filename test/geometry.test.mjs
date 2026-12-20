import test from 'node:test';
import assert from 'node:assert/strict';
import { Shaper } from '../js/shaper.js';
import { potProfile, outerWall, lumpProfile, buildSurface, ridgeCycles, ridgeTrack, potStats, densityWord, radiusAt, ROW_H, FOOT_H, SUB, AMP, MAX_POINTS } from '../js/geometry.js';

const DT = 1 / 60;
function shape(script) {
  const s = new Shaper(); s.start();
  for (const [level, freq, sec] of script) {
    const frame = level === null
      ? { level: 0, active: false, over: false, freq: 0, voiced: false, confidence: 0 }
      : { level, active: true, over: false, freq, voiced: freq > 0, confidence: 0.95 };
    for (let i = 0; i < Math.round(sec / DT); i++) s.push(frame, DT);
  }
  return s.rows;
}
const ROWS = shape([[0.3, 220, 1.5], [0.9, 330, 2], [null, 0, 0.8], [0.5, 660, 1.5]]);

test('바깥 벽: 높이가 아래에서 위로 늘 커진다(되돌아가지 않음)', () => {
  const w = outerWall(ROWS);
  assert.equal(w.length, (ROWS.length - 1) * SUB + 1);
  for (let i = 1; i < w.length; i++) assert.ok(w[i].y > w[i - 1].y, `i=${i}`);
  assert.ok(Math.abs(w.at(-1).y - (FOOT_H + (ROWS.length - 1) * ROW_H)) < 1e-9);
});

test('옆 단면: 큰 소리 자리에서 배가 가장 넓고, 조용한 자리에서 목이 잘록하다', () => {
  const w = outerWall(ROWS);
  const at = (sec) => w[Math.round(sec * 10) * SUB].r;
  assert.ok(at(3.2) > at(1.0) + 0.25, `배 ${at(3.2)} / 처음 ${at(1.0)}`);
  assert.ok(at(4.2) < at(3.4) * 0.8, `목 ${at(4.2)} / 배 ${at(3.4)}`);
});

test('무늬: 높은 소리일수록 한 줄에 도는 바퀴가 많다(촘촘함), 음 없으면 0', () => {
  assert.ok(ridgeCycles(660) > ridgeCycles(330));
  assert.ok(ridgeCycles(330) > ridgeCycles(220));
  assert.equal(ridgeCycles(0), 0);
  const tr = ridgeTrack(ROWS);
  for (let i = 1; i < tr.phase.length; i++) assert.ok(tr.phase[i] >= tr.phase[i - 1]);
  // 660Hz 구간의 무늬 자리 변화가 220Hz 구간보다 빠르다
  const rate = (i) => tr.phase[i + 1] - tr.phase[i];
  assert.ok(rate(ROWS.length - 3) > rate(5) * 1.6);
  // 조용한 줄(목)은 무늬 깊이가 줄어든다
  const neckRow = 40;
  assert.equal(ROWS[neckRow].f, 0);
  assert.ok(tr.amp[neckRow] < AMP * 0.6);
});

test('닫힌 단면: 바닥 가운데에서 시작해 안쪽 바닥 가운데에서 끝난다', () => {
  const p = potProfile(ROWS);
  assert.equal(p[0].r, 0); assert.equal(p[0].y, 0);
  assert.equal(p.at(-1).r, 0);
  assert.ok(p.at(-1).y > 0, '바닥 두께가 있다');
  assert.ok(p.length <= MAX_POINTS);
  const parts = new Set(p.map((x) => x.part));
  for (const k of ['base', 'outer', 'lip', 'inner']) assert.ok(parts.has(k), k);
  // 안쪽 벽은 같은 높이의 바깥 벽보다 늘 안쪽(벽 두께 + 무늬 깊이)
  const outer = p.filter((x) => x.part === 'outer');
  for (const q of p.filter((x) => x.part === 'inner' && x.r > 0)) {
    const o = outer.reduce((best, x) => (Math.abs(x.y - q.y) < Math.abs(best.y - q.y) ? x : best));
    if (Math.abs(o.y - q.y) < 1e-6) assert.ok(q.r <= o.r - o.amp - 0.04 + 1e-9 || q.r <= 0.05, `${q.r} vs ${o.r}`);
  }
});

test('자라는 중(live): 꼭대기가 덜 자란 만큼 낮다', () => {
  const full = potProfile(ROWS.slice(0, 20));
  const live = potProfile(ROWS.slice(0, 20), { live: { r: 0.7, frac: 0.5 } });
  const topF = Math.max(...full.map((x) => x.y)), topL = Math.max(...live.map((x) => x.y));
  assert.ok(topL > topF && topL < topF + ROW_H, `${topF} ${topL}`);
});

test('흙덩이: 줄이 없으면 둥근 덩어리(속이 참)', () => {
  const p = potProfile([]);
  assert.deepEqual(p, lumpProfile());
  assert.equal(p[0].r, 0); assert.equal(p.at(-1).r, 0);
  assert.ok(Math.max(...p.map((x) => x.y)) > 0.4);
});

test('돌림판 격자: 꼭짓점·삼각형 수, 법선은 모두 길이 1이고 유한', () => {
  const p = potProfile(ROWS);
  const segs = 48;
  const s = buildSurface(p, segs);
  assert.equal(s.vertexCount, p.length * (segs + 1));
  assert.equal(s.indexCount, (p.length - 1) * segs * 6);
  for (let i = 0; i < s.vertexCount; i++) {
    const l = Math.hypot(s.normal[i * 3], s.normal[i * 3 + 1], s.normal[i * 3 + 2]);
    assert.ok(Number.isFinite(l) && Math.abs(l - 1) < 1e-4, `normal ${i}`);
  }
  for (let i = 0; i < s.indexCount; i++) assert.ok(s.index[i] < s.vertexCount);
  for (const v of s.position) assert.ok(Number.isFinite(v));
});

test('돌림판 격자: 바깥 벽 법선은 바깥을, 바닥 법선은 아래를 향한다', () => {
  const p = potProfile(ROWS);
  const segs = 32, cols = segs + 1;
  const s = buildSurface(p, segs);
  const iOuter = p.findIndex((x) => x.part === 'outer') + 30;
  for (let j = 0; j < segs; j++) {
    const v = (iOuter * cols + j) * 3;
    const radial = s.position[v] * s.normal[v] + s.position[v + 2] * s.normal[v + 2];
    assert.ok(radial > 0, `j=${j}`);
  }
  const vb = (0 * cols + 0) * 3;
  assert.ok(s.normal[vb + 1] < -0.9);
});

test('무늬는 둘레를 따라 감겨 돈다(같은 높이에서도 각도마다 반지름이 다름)', () => {
  const p = potProfile(ROWS);
  const q = p.filter((x) => x.part === 'outer').reduce((a, b) => (b.amp > a.amp ? b : a));
  assert.ok(q.amp > 0 && q.amp <= AMP);
  const rs = [0, 1, 2, 3, 4, 5].map((k) => radiusAt(q, (k * Math.PI) / 3));
  assert.ok(Math.max(...rs) - Math.min(...rs) > q.amp);
});

test('무늬 깊이: 촘촘할수록 얕아서 물결이 처마처럼 튀어나오지 않는다(기울기 1 이하)', () => {
  for (const f of [120, 220, 440, 880]) {
    const rows = Array.from({ length: 30 }, () => ({ r: 0.8, f, l: 0.5 }));
    const tr = ridgeTrack(rows);
    const cyc = ridgeCycles(f);
    const period = ROW_H / cyc;
    const slope = (2 * Math.PI * tr.amp[15]) / period;
    assert.ok(slope <= 1, `${f}Hz slope ${slope}`);
    assert.ok(tr.amp[15] > 0);
  }
  assert.ok(ridgeTrack([{ r: 0.8, f: 150, l: 0.5 }, { r: 0.8, f: 150, l: 0.5 }, { r: 0.8, f: 150, l: 0.5 }]).amp[1] >
            ridgeTrack([{ r: 0.8, f: 800, l: 0.5 }, { r: 0.8, f: 800, l: 0.5 }, { r: 0.8, f: 800, l: 0.5 }]).amp[1]);
});

test('치수: 빚은 시간·가장 넓은 지름·무늬 말', () => {
  const st = potStats(ROWS);
  assert.ok(Math.abs(st.seconds - ROWS.length / 10) < 1e-9);
  assert.ok(st.maxWidth > 1.2 && st.maxWidth <= 2.4);
  assert.ok(st.voicedShare > 0.7 && st.voicedShare < 1);
  assert.equal(potStats([]).seconds, 0);
  assert.equal(densityWord(0), '무늬 없음');
  assert.equal(densityWord(0.7), '촘촘한 무늬');
});
