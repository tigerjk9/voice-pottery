import test from 'node:test';
import assert from 'node:assert/strict';
import { Shaper } from '../js/shaper.js';
import { buildSolid, writeBinarySTL, readBinarySTL, signedVolume } from '../js/stl.js';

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
const ROWS = shape([[0.4, 262, 2], [0.95, 392, 2], [null, 0, 0.7], [0.6, 523, 2]]);

function edgeCounts(T) {
  const m = new Map();
  for (let t = 0; t < T.length; t += 3) {
    for (const [a, b] of [[T[t], T[t + 1]], [T[t + 1], T[t + 2]], [T[t + 2], T[t]]]) {
      const k = a < b ? `${a},${b}` : `${b},${a}`;
      m.set(k, (m.get(k) || 0) + 1);
    }
  }
  return m;
}

test('닫힌 그물: 모든 모서리가 정확히 삼각형 둘에 걸린다(빈틈 없음)', () => {
  const solid = buildSolid(ROWS, { sizeMm: 60, wallMm: 2, segments: 48 });
  const counts = edgeCounts(solid.triangles);
  let bad = 0;
  for (const c of counts.values()) if (c !== 2) bad++;
  assert.equal(bad, 0);
  // 오일러 지표: 구멍 없는 닫힌 면(구와 같은 꼴)이면 V - E + F = 2
  const V = solid.vertices.length / 3, E = counts.size, F = solid.triangles.length / 3;
  assert.equal(V - E + F, 2);
});

test('바깥을 향하게 감겼다(부피가 양수) · 바닥은 Z=0, 가장 긴 쪽이 고른 mm', () => {
  const solid = buildSolid(ROWS, { sizeMm: 80, wallMm: 2, segments: 64 });
  assert.ok(signedVolume(solid) > 0);
  let minZ = Infinity, maxZ = -Infinity, maxXY = 0;
  const V = solid.vertices;
  for (let i = 0; i < V.length; i += 3) {
    minZ = Math.min(minZ, V[i + 2]); maxZ = Math.max(maxZ, V[i + 2]);
    maxXY = Math.max(maxXY, Math.hypot(V[i], V[i + 1]));
  }
  assert.ok(Math.abs(minZ) < 1e-6);
  assert.ok(Math.abs(maxZ - solid.heightMm) < 0.01);
  assert.ok(Math.abs(Math.max(maxZ, 2 * maxXY) - 80) < 0.5, `${maxZ} ${2 * maxXY}`);
  assert.ok(solid.widthMm <= 80.01 && solid.heightMm <= 80.01);
});

test('키 큰 항아리는 높이가, 납작한 항아리는 지름이 고른 크기가 된다', () => {
  const tall = buildSolid(ROWS.concat(ROWS, ROWS).slice(0, 160), { sizeMm: 100, segments: 24 });
  assert.ok(Math.abs(tall.heightMm - 100) < 0.01 && tall.widthMm < 100);
  const flat = buildSolid(ROWS.slice(0, 12), { sizeMm: 100, segments: 24 });
  assert.ok(Math.abs(flat.widthMm - 100) < 0.01 && flat.heightMm < 100);
});

test('바닥이 막혀 있다: 가운데 축 위에 바깥 바닥(Z=0)과 안쪽 바닥(Z=두께×1.5) 꼭짓점', () => {
  const solid = buildSolid(ROWS, { sizeMm: 60, wallMm: 2 });
  const axis = [];
  for (let i = 0; i < solid.vertices.length; i += 3) {
    if (Math.hypot(solid.vertices[i], solid.vertices[i + 1]) < 1e-9) axis.push(solid.vertices[i + 2]);
  }
  assert.equal(axis.length, 2);
  axis.sort((a, b) => a - b);
  assert.ok(Math.abs(axis[0]) < 1e-6);
  assert.ok(Math.abs(axis[1] - 3) < 0.01, `inner bottom at ${axis[1]}`);
  assert.equal(solid.bottomMm, 3);
});

test('벽이 두꺼우면 속 부피가 줄어 흙 부피가 커진다', () => {
  const thin = buildSolid(ROWS, { sizeMm: 60, wallMm: 1.2, segments: 48 });
  const thick = buildSolid(ROWS, { sizeMm: 60, wallMm: 3, segments: 48 });
  assert.ok(signedVolume(thick) > signedVolume(thin) * 1.5);
});

test('가장 얇은 벽: 비스듬한 벽에서도 고른 두께 이상이고, 그물은 닫혀 있다', () => {
  const pots = [ROWS, shape([[0.3, 220, 1], [0.9, 260, 2], [0.2, 400, 1.5], [null, 0, 0.6], [0.8, 500, 1.5]]), shape([[1, 150, 3], [0, 150, 3], [1, 900, 3]])];
  for (const rows of pots) for (const [sizeMm, wallMm] of [[60, 1.6], [80, 1.2], [120, 2.4]]) {
    const s = buildSolid(rows, { sizeMm, wallMm, segments: 80 });
    assert.equal(s.wallMm, wallMm);
    // 그물의 꼭짓점에서 직접 잰다: 안쪽 벽의 점마다 바깥 벽 꼭짓점까지의 거리(깎인 면 몫 0.03mm까지 봐줌)
    const inner = s.profile.filter((p) => p.part === 'inner' && p.r > 0), outer = s.profile.filter((p) => p.part === 'outer');
    const near = Math.min(...inner.map((q) => Math.min(...outer.map((p) => Math.hypot((p.r - p.amp) * Math.cos(Math.PI / 80) - q.r, p.y - q.y)))));
    assert.ok(near >= wallMm - 0.001 && s.minWallMm >= wallMm, `${sizeMm}mm 벽 ${wallMm}: 가장 얇은 곳 ${near} ${s.minWallMm}`);
    for (const c of edgeCounts(s.triangles).values()) assert.equal(c, 2);
    assert.ok(signedVolume(s) > 0);
    for (let i = 1; i < inner.length; i++) assert.ok(inner[i].y < inner[i - 1].y, '안쪽 벽이 스스로 겹치지 않는다');
  }
});

test('가늘어서 고른 두께를 다 줄 수 없으면 줄인 두께를 알려 주고, 그 두께는 지킨다', () => {
  const rows = Array.from({ length: 150 }, (_, i) => ({ r: i > 60 && i < 90 ? 0.2 : 0.6, f: 300, l: 0.5 }));
  const s = buildSolid(rows, { sizeMm: 40, wallMm: 2.4, segments: 40 });
  assert.ok(s.wallMm < 2.4 && s.minWallMm >= s.wallMm, `${s.minWallMm} / ${s.wallMm}`);
  for (const c of edgeCounts(s.triangles).values()) assert.equal(c, 2);
});

test('바이너리 STL: 머리말 80바이트, 삼각형 수, 파일 크기 84+50n, 법선은 유한한 단위 벡터', () => {
  const solid = buildSolid(ROWS, { sizeMm: 60, wallMm: 2, segments: 40 });
  const buf = writeBinarySTL(solid, 'solid voice-pottery 목소리');
  const n = solid.triangles.length / 3;
  assert.equal(buf.byteLength, 84 + 50 * n);
  const head = new TextDecoder().decode(new Uint8Array(buf, 0, 5));
  assert.notEqual(head.toLowerCase(), 'solid', '글자 STL로 오해받지 않게');
  const parsed = readBinarySTL(buf);
  assert.equal(parsed.count, n);
  let unit = 0;
  for (const t of parsed.tris) {
    for (const c of t.normal) assert.ok(Number.isFinite(c));
    const l = Math.hypot(...t.normal);
    if (Math.abs(l - 1) < 1e-3) unit++;
    for (const v of t.v) for (const c of v) assert.ok(Number.isFinite(c));
  }
  assert.ok(unit / n > 0.99, '거의 모든 삼각형이 넓이를 가진다');
});

test('값이 이상해도 범위 안으로 맞춘다(크기 20~200mm, 벽은 작은 쪽 치수의 8% 이하)', () => {
  const s = buildSolid(ROWS, { sizeMm: 5000, wallMm: 50, segments: 24 });
  assert.equal(s.sizeMm, 200);
  assert.ok(s.wallMm <= Math.min(s.heightMm, s.widthMm) * 0.08 + 0.01);
  const s2 = buildSolid(ROWS, { sizeMm: NaN, wallMm: NaN, segments: 24 });
  assert.equal(s2.sizeMm, 20);
  assert.ok(s2.wallMm >= 0.8);
});

test('아주 짧은 항아리(두 줄)도 닫힌 그물', () => {
  const rows = [{ r: 0.5, f: 300, l: 0.4 }, { r: 0.55, f: 300, l: 0.4 }];
  const solid = buildSolid(rows, { sizeMm: 40, wallMm: 1.6, segments: 24 });
  for (const c of edgeCounts(solid.triangles).values()) assert.equal(c, 2);
  assert.ok(signedVolume(solid) > 0);
});
