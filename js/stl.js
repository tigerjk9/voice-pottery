// 3D 프린터용 STL(바이너리) 만들기(순수 계산, 시험 대상).
// - 옆 단면을 한 바퀴 돌려 '빈틈없이 닫힌' 그물을 만든다: 꼭짓점을 이어 붙여(이음매 없음) 모든 모서리가 삼각형 둘에 걸린다.
// - 바닥은 막혀 있고 두께는 벽 두께의 1.5배, 벽 두께와 크기(가장 긴 쪽)는 mm로 고른다.
// - 프린터 쪽 관례대로 Z가 위, 바닥이 Z=0에 놓인다. 단위는 mm.

import { potProfile, radiusAt } from './geometry.js';

/** 단면의 높이와 가장 넓은 지름(화면 단위). */
function extent(pts) {
  let h = 0, w = 0;
  for (const p of pts) { if (p.y > h) h = p.y; if (2 * (p.r + p.amp) > w) w = 2 * (p.r + p.amp); }
  return { h, w };
}

/**
 * 닫힌 그물 만들기. opts: { sizeMm=60, wallMm=2, segments=96, sub=4 }
 * sizeMm는 '가장 긴 쪽'(높이와 지름 중 큰 것)의 길이다. 프린터 판 위에 들어갈 크기를 고르기 쉽게.
 * 돌려주는 값: { vertices: Float32Array(xyz…), triangles: Uint32Array(abc…), sizeMm, heightMm, widthMm, wallMm, bottomMm }
 */
export function buildSolid(rows, opts = {}) {
  const sizeMm = clamp(opts.sizeMm ?? 60, 20, 200);
  const segments = Math.max(12, Math.min(256, Math.round(opts.segments ?? 96)));
  // 두께는 화면 단위로 바꿔야 하는데 크기가 두께에 조금 좌우되므로 세 번 맞춘다.
  const sub = opts.sub ?? 4; // 프린터용은 한 줄을 4점으로(파일 크기와 무늬 고움 사이)
  let e = extent(potProfile(rows, { sub }));
  let scale = sizeMm / Math.max(e.h, e.w);
  let pts;
  let wallMm = 0;
  for (let k = 0; k < 4; k++) {
    const heightMm = e.h * scale;
    wallMm = clamp(opts.wallMm ?? 2, 0.8, Math.max(0.8, Math.min(heightMm, e.w * scale) * 0.08));
    // 둘레를 각지게 나누고 크기를 맞추며 깎이는 만큼만 조금 두껍게 잡는다
    pts = potProfile(rows, { thickness: (wallMm * 1.01 + 0.03) / scale, bottom: (wallMm * 1.5) / scale, sub, trueWall: true });
    e = extent(pts);
    scale = sizeMm / Math.max(e.h, e.w);
  }
  pts = dedupe(pts);
  const thinnest = minWall(pts) * scale * Math.cos(Math.PI / segments);
  wallMm = Math.round(wallMm * 100) / 100;

  // 꼭짓점: 축 위의 점(r=0)은 하나, 나머지는 둘레마다 segments개
  const ringStart = [];
  const verts = [];
  for (const p of pts) {
    ringStart.push(verts.length / 3);
    if (p.r === 0) {
      verts.push(0, 0, p.y * scale);
    } else {
      for (let j = 0; j < segments; j++) {
        const t = (j / segments) * Math.PI * 2;
        const R = radiusAt(p, t) * scale;
        // 화면 좌표 (R cosθ, y, -R sinθ)를 x축으로 +90° 돌려 Z가 위로: (x, y, z) → (x, -z, y)
        verts.push(R * Math.cos(t), R * Math.sin(t), p.y * scale);
      }
    }
  }
  const tris = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const A = ringStart[i], B = ringStart[i + 1];
    for (let j = 0; j < segments; j++) {
      const j1 = (j + 1) % segments;
      if (a.r === 0 && b.r === 0) continue;
      // 진행 방향 왼쪽이 흙이 되도록 감는다(바깥에서 보면 반시계 방향)
      if (a.r === 0) { tris.push(A, B + j1, B + j); continue; }
      if (b.r === 0) { tris.push(A + j, A + j1, B); continue; }
      tris.push(A + j, A + j1, B + j);
      tris.push(A + j1, B + j1, B + j);
    }
  }
  return {
    vertices: new Float32Array(verts),
    triangles: new Uint32Array(tris),
    sizeMm,
    heightMm: e.h * scale,
    widthMm: e.w * scale,
    wallMm,
    minWallMm: Math.floor(thinnest * 100) / 100,
    profile: pts.map((p) => ({ part: p.part, r: p.r * scale, amp: p.amp * scale, y: p.y * scale })),
    bottomMm: Math.round(wallMm * 150) / 100,
  };
}

/** 안쪽 벽에서 바깥 벽(무늬의 가장 깊은 골)까지 가장 가까운 거리(화면에 이 값을 적는다). */
function minWall(pts) {
  const out = pts.filter((p) => p.part === 'outer' || (p.part === 'base' && p.r > 0));
  let best = Infinity;
  for (const q of pts) {
    if (q.part !== 'inner' || q.r === 0) continue;
    for (let i = 1; i < out.length; i++) {
      const ax = out[i - 1].r - out[i - 1].amp, ay = out[i - 1].y, dx = out[i].r - out[i].amp - ax, dy = out[i].y - ay;
      const t = clamp(((q.r - ax) * dx + (q.y - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1);
      best = Math.min(best, Math.hypot(q.r - ax - t * dx, q.y - ay - t * dy));
    }
  }
  return best;
}

function dedupe(pts) {
  const out = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (q && Math.abs(q.r - p.r) < 1e-9 && Math.abs(q.y - p.y) < 1e-9) continue;
    out.push(p);
  }
  return out;
}

function clamp(x, lo, hi) { return Math.min(hi, Math.max(lo, Number.isFinite(x) ? x : lo)); }

/** 바이너리 STL: 머리말 80바이트 + 삼각형 수(uint32) + 삼각형마다 50바이트(법선·꼭짓점 셋·속성 2바이트). */
export function writeBinarySTL(solid, header = 'voice-pottery') {
  const { vertices: V, triangles: T } = solid;
  const n = T.length / 3;
  const buf = new ArrayBuffer(84 + 50 * n);
  const dv = new DataView(buf);
  const head = new Uint8Array(buf, 0, 80);
  // 머리말은 ASCII만(“solid”로 시작하면 일부 프로그램이 글자 STL로 오해하므로 피한다)
  const text = String(header).replace(/[^\x20-\x7e]/g, '').replace(/^solid/i, 'pot');
  for (let i = 0; i < Math.min(80, text.length); i++) head[i] = text.charCodeAt(i);
  dv.setUint32(80, n, true);
  let o = 84;
  for (let t = 0; t < n; t++) {
    const a = T[t * 3] * 3, b = T[t * 3 + 1] * 3, c = T[t * 3 + 2] * 3;
    const ux = V[b] - V[a], uy = V[b + 1] - V[a + 1], uz = V[b + 2] - V[a + 2];
    const vx = V[c] - V[a], vy = V[c + 1] - V[a + 1], vz = V[c + 2] - V[a + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len > 0) { nx /= len; ny /= len; nz /= len; } else { nx = 0; ny = 0; nz = 0; }
    dv.setFloat32(o, nx, true); dv.setFloat32(o + 4, ny, true); dv.setFloat32(o + 8, nz, true);
    o += 12;
    for (const idx of [a, b, c]) {
      dv.setFloat32(o, V[idx], true); dv.setFloat32(o + 4, V[idx + 1], true); dv.setFloat32(o + 8, V[idx + 2], true);
      o += 12;
    }
    dv.setUint16(o, 0, true);
    o += 2;
  }
  return buf;
}

/** 바이너리 STL 읽기(시험과 내려받기 검사용). */
export function readBinarySTL(buf) {
  const dv = new DataView(buf);
  const n = dv.getUint32(80, true);
  const tris = [];
  let o = 84;
  for (let t = 0; t < n; t++) {
    const f = (k) => dv.getFloat32(o + k * 4, true);
    tris.push({ normal: [f(0), f(1), f(2)], v: [[f(3), f(4), f(5)], [f(6), f(7), f(8)], [f(9), f(10), f(11)]] });
    o += 50;
  }
  return { count: n, byteLength: buf.byteLength, tris };
}

/** 부피(mm³): 닫힌 그물이고 바깥을 향하게 감겼으면 양수. */
export function signedVolume(solid) {
  const { vertices: V, triangles: T } = solid;
  let s = 0;
  for (let t = 0; t < T.length; t += 3) {
    const a = T[t] * 3, b = T[t + 1] * 3, c = T[t + 2] * 3;
    s += V[a] * (V[b + 1] * V[c + 2] - V[b + 2] * V[c + 1])
       - V[a + 1] * (V[b] * V[c + 2] - V[b + 2] * V[c])
       + V[a + 2] * (V[b] * V[c + 1] - V[b + 1] * V[c]);
  }
  return s / 6;
}
