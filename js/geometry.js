// 항아리 모양 만들기(순수 계산, 시험 대상).
// 줄(rows) → 옆 단면(profile) → 돌림판처럼 한 바퀴 돌린 겉면(three.js 화면과 STL이 같이 쓴다).
//
// 옆 단면은 (r, y) 점들의 줄이다. 순서는 바닥 가운데 → 바깥 바닥 → 바깥 벽(위로) → 입술 → 안쪽 벽(아래로) → 안쪽 바닥 가운데.
// 이렇게 돌리면 안팎이 다 막힌 그릇 하나가 된다(진행 방향의 왼쪽이 흙).
// 무늬: 바깥 벽의 각 점은 amp(깊이)와 phase(무늬 자리)를 가진다. 높낮이가 높을수록 phase가 빨리 늘어
// 무늬가 촘촘해진다. 겉면에서는 phase + 각도로 감아 올라가는 나선 물결이 된다.

import { ROW_RATE, R_MIN } from './shaper.js';
import { pitchNorm } from './analysis.js';

export const ROW_H = 0.03;       // 한 줄(0.1초)의 높이(화면 단위)
export const SUB = 6;            // 한 줄을 몇 점으로 잘게 나눌지(무늬가 매끈하도록)
export const AMP = 0.03;         // 가장 깊은 무늬(화면 단위)
const SLOPE = 0.11;              // 무늬 깊이 ÷ 무늬 간격: 물결이 처마처럼 튀어나오지 않을 만큼만
export const FOOT_H = 0.05;      // 굽 높이
export const WALL = 0.05;        // 화면에서 보이는 벽 두께
export const MAX_POINTS = 1400;

/** 한 줄 동안 무늬가 몇 바퀴 도는지: 낮은 소리 0.12(성김) ~ 높은 소리 0.8(촘촘). 음이 없으면 0. */
export function ridgeCycles(freq) {
  return freq > 0 ? 0.12 + 0.68 * pitchNorm(freq) : 0;
}

/** 줄마다 무늬 자리(phase)와 깊이(amp)를 누적해 둔다. */
export function ridgeTrack(rows) {
  const phase = new Float64Array(rows.length + 1);
  const amp = new Float64Array(rows.length + 1);
  let p = 0;
  let lastCyc = 0.2;
  for (let i = 0; i < rows.length; i++) {
    phase[i] = p;
    const cyc = ridgeCycles(rows[i].f);
    if (cyc > 0) lastCyc = cyc;
    p += 2 * Math.PI * (cyc > 0 ? cyc : lastCyc);
    // 촘촘한 무늬일수록 얕게(간격에 비례): 높은 소리 = 곱고 잔 물결, 낮은 소리 = 굵고 깊은 물결
    amp[i] = cyc > 0 ? Math.min(AMP, (SLOPE * ROW_H) / cyc) : 0;
  }
  phase[rows.length] = p;
  amp[rows.length] = amp[Math.max(0, rows.length - 1)];
  // 무늬가 있다 없다 할 때 턱이 지지 않게 깊이를 이웃과 고르게
  const sm = new Float64Array(amp.length);
  for (let i = 0; i < amp.length; i++) {
    const a0 = amp[Math.max(0, i - 1)], a1 = amp[i], a2 = amp[Math.min(amp.length - 1, i + 1)];
    sm[i] = (a0 + 2 * a1 + a2) / 4;
  }
  return { phase, amp: sm };
}

function catmull(p0, p1, p2, p3, t) {
  const t2 = t * t, t3 = t2 * t;
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}

/** 바깥 벽만(굽 제외): 겹쳐 보기·치수 재기에 쓴다. [{ r, y }] y는 줄 단위 높이(화면 단위). */
/** 이웃 줄과 고르게(이항 계수 1-4-6-4-1을 두 번): 손으로 다듬은 흙처럼 턱 없이 이어지게 */
export function smoothRadii(rs) {
  let a = rs.slice();
  const n = a.length;
  if (n < 3) return a;
  for (let pass = 0; pass < 2; pass++) {
    const b = new Array(n);
    for (let i = 0; i < n; i++) {
      const at = (k) => a[Math.min(n - 1, Math.max(0, i + k))];
      b[i] = (at(-2) + 4 * at(-1) + 6 * at(0) + 4 * at(1) + at(2)) / 16;
    }
    a = b;
  }
  return a;
}

export function outerWall(rows, live = null, sub = SUB) {
  const raw = rows.map((x) => x.r);
  let topFrac = 0;
  if (live && raw.length) { raw.push(live.r); topFrac = live.frac; }
  const rs = smoothRadii(raw);
  const n = rs.length;
  const pts = [];
  if (!n) return pts;
  const last = n - 1;
  for (let i = 0; i < n; i++) {
    const subs = i === last ? 1 : sub;
    for (let k = 0; k < subs; k++) {
      const t = k / sub;
      let s = i + t;
      if (live && i === last - 1) s = i + t * topFrac; // 지금 자라는 줄은 덜 자란 만큼만
      const p0 = rs[Math.max(0, i - 1)], p1 = rs[i], p2 = rs[Math.min(last, i + 1)], p3 = rs[Math.min(last, i + 2)];
      const r = i === last ? p1 : catmull(p0, p1, p2, p3, t);
      pts.push({ r: Math.max(R_MIN * 0.8, r), y: FOOT_H + s * ROW_H, s });
    }
  }
  if (live && n >= 2) {
    pts[pts.length - 1].y = FOOT_H + (last - 1 + topFrac) * ROW_H;
    pts[pts.length - 1].s = last - 1 + topFrac;
  }
  return pts;
}

/**
 * 닫힌 옆 단면 전체. opts: { live, thickness, bottom, sub(한 줄을 나눌 점 수), trueWall }
 * trueWall: 비스듬한 벽도 thickness보다 얇아지지 않게 안쪽 벽을 정한다(3D 프린터용).
 * 각 점: { r, y, amp, phase, part }  part: base | outer | lip | inner
 */
export function potProfile(rows, opts = {}) {
  const T = opts.thickness ?? WALL;
  const B = opts.bottom ?? Math.max(FOOT_H + 0.02, T * 1.5);
  const sub = Math.max(1, Math.round(opts.sub ?? SUB));
  const wall = outerWall(rows, opts.live, sub);
  if (wall.length < 2) return lumpProfile();
  const track = ridgeTrack(rows);
  const nRows = rows.length;
  const ampAt = (s) => {
    const i = Math.min(nRows - 1, Math.max(0, Math.floor(s)));
    const f = Math.min(1, Math.max(0, s - i));
    const j = Math.min(nRows, i + 1);
    return track.amp[i] * (1 - f) + track.amp[j] * f;
  };
  const phaseAt = (s) => {
    const i = Math.min(nRows - 1, Math.max(0, Math.floor(s)));
    const f = Math.max(0, s - i);
    const j = Math.min(nRows, i + 1);
    return track.phase[i] + (track.phase[j] - track.phase[i]) * f;
  };

  const pts = [];
  const r0 = wall[0].r;
  const rFoot = Math.min(r0 * 0.82, 0.62);
  pts.push({ r: 0, y: 0, amp: 0, phase: 0, part: 'base' });
  pts.push({ r: rFoot * 0.94, y: 0, amp: 0, phase: 0, part: 'base' });
  pts.push({ r: rFoot, y: FOOT_H * 0.35, amp: 0, phase: 0, part: 'base' });
  // 굽에서 몸통으로: 맨 아래쪽 무늬는 서서히 들어가게
  const topS = wall[wall.length - 1].s;
  const outer = [];
  for (const w of wall) {
    const fadeIn = Math.min(1, w.s / 3);
    const fadeOut = Math.min(1, Math.max(0, (topS - w.s) / 1.5));
    outer.push({ r: w.r, y: w.y, amp: ampAt(w.s) * fadeIn * fadeOut, phase: phaseAt(w.s), part: 'outer' });
  }
  for (const p of outer) pts.push(p);
  // 입술: 바깥 벽 꼭대기에서 반원을 그려 안쪽 벽으로
  const top = outer[outer.length - 1];
  const minInner = Math.min(0.05, Math.max(0.01, T * 0.12));
  // 높이 y에서 안쪽 벽이 있을 자리. trueWall이면 바깥 벽의 모든 점에서 T 넘게 떨어진 곳(점마다 반지름 T인 원을 그린 안쪽)
  const skin = opts.trueWall ? denseSkin(pts, T / 40) : null;
  const innerR = (w) => {
    let r = w.r - T - w.amp;
    if (skin) for (const p of skin) { const d = T * T - (p.y - w.y) ** 2; if (d > 0) r = Math.min(r, p.r - Math.sqrt(d)); }
    return Math.max(minInner, r);
  };
  const half = skin ? (top.r - innerR(top)) / 2 : T / 2;
  const cx = top.r - half;
  for (let k = 1; k <= 6; k++) {
    const a = (Math.PI * k) / 7;
    pts.push({ r: cx + half * Math.cos(a), y: top.y + half * Math.sin(a) * 0.9, amp: 0, phase: 0, part: 'lip' });
  }
  // 안쪽 벽: 바깥 벽을 (두께 + 무늬 깊이)만큼 안으로. 한 줄에 한 점이면 충분하다.
  const inner = [];
  for (let i = outer.length - 1; i >= 0; i -= (skin || i === outer.length - 1 ? 1 : sub)) {
    const w = outer[i];
    if (w.y <= B + T * 0.4) break;
    inner.push({ r: innerR(w), y: w.y, amp: 0, phase: 0, part: 'inner' });
  }
  if (!inner.length) inner.push({ r: Math.max(minInner, top.r - T), y: Math.max(top.y, B + 0.01), amp: 0, phase: 0, part: 'inner' });
  inner[0].r = Math.max(minInner, cx - half); // 입술과 맞닿게
  for (const p of inner) pts.push(p);
  const lastInner = inner[inner.length - 1];
  pts.push({ r: Math.max(minInner, Math.min(lastInner.r, rFoot * 0.94 - T, skin ? innerR({ r: Infinity, amp: 0, y: B }) : Infinity)), y: B, amp: 0, phase: 0, part: 'inner' });
  pts.push({ r: 0, y: B, amp: 0, phase: 0, part: 'inner' });
  return pts;
}

/** 바깥 벽(무늬의 가장 깊은 골)을 step 간격으로 잘게 나눈 점들 */
function denseSkin(pts, step) {
  const out = [];
  for (let i = 2; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const n = Math.max(1, Math.ceil(Math.hypot(b.r - a.r, b.y - a.y) / step));
    for (let k = 0; k <= n; k++) out.push({ r: a.r - a.amp + ((b.r - b.amp - a.r + a.amp) * k) / n, y: a.y + ((b.y - a.y) * k) / n });
  }
  return out;
}

/** 빚기 전 흙덩이: 둥근 언덕(속이 찬 덩어리). */
export function lumpProfile() {
  const pts = [{ r: 0, y: 0, amp: 0, phase: 0, part: 'base' }];
  const R = 0.56, H = 0.5;
  for (let k = 0; k <= 14; k++) {
    const a = (Math.PI / 2) * (k / 14);
    pts.push({ r: R * Math.cos(a) * (1 - 0.06 * Math.sin(a * 2)), y: H * Math.sin(a) * (k === 0 ? 0 : 1), amp: 0, phase: 0, part: 'outer' });
  }
  pts[pts.length - 1].r = 0;
  return pts;
}

/** 무늬 높이 함수: 바깥으로 볼록(+)·안으로 오목(-). */
export function ridge(x) { return Math.sin(x); }

/** 각도 θ에서의 반지름. */
export function radiusAt(p, theta) {
  return p.amp ? Math.max(0, p.r + p.amp * ridge(p.phase + theta)) : p.r;
}

/** 2차원 바깥 방향 법선(진행 방향 오른쪽). */
function normal2(pts, i) {
  const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
  let dr = b.r - a.r, dy = b.y - a.y;
  const len = Math.hypot(dr, dy) || 1;
  return { nr: dy / len, ny: -dr / len };
}

/** 화면용 격자 크기 계산 */
export function surfaceSize(nPoints, segments) {
  return { vertices: nPoints * (segments + 1), indices: Math.max(0, nPoints - 1) * segments * 6 };
}

/**
 * 돌림판 격자를 미리 잡아 둔 배열에 써 넣는다(자랄 때마다 새 배열을 만들지 않으려고).
 * out: { position, normal, color, uv: Float32Array, index: Uint32Array }
 * 돌려주는 값: { vertexCount, indexCount }
 */
export function writeSurface(pts, segments, out) {
  const cols = segments + 1;
  const P = pts.length;
  const { position, normal, color, uv, index } = out;
  // 높이를 따라 잰 길이(uv의 v)
  let total = 0;
  const lens = new Float64Array(P);
  for (let i = 1; i < P; i++) { total += Math.hypot(pts[i].r - pts[i - 1].r, pts[i].y - pts[i - 1].y); lens[i] = total; }
  const cosT = new Float64Array(cols), sinT = new Float64Array(cols);
  for (let j = 0; j < cols; j++) { const t = (j / segments) * Math.PI * 2; cosT[j] = Math.cos(t); sinT[j] = Math.sin(t); }

  for (let i = 0; i < P; i++) {
    const p = pts[i];
    const shade = p.part === 'inner' ? (p.r === 0 ? 0.55 : 0.78) : p.part === 'lip' ? 1.06 : p.part === 'base' ? 0.7 : 1;
    for (let j = 0; j < cols; j++) {
      const theta = (j / segments) * Math.PI * 2;
      const R = radiusAt(p, theta);
      const v = i * cols + j;
      position[v * 3] = R * cosT[j];
      position[v * 3 + 1] = p.y;
      position[v * 3 + 2] = -R * sinT[j];
      if (color) {
        let c = shade;
        if (p.amp) c *= 1 - 0.3 * Math.max(0, -ridge(p.phase + theta)) * Math.min(1, (p.amp / AMP) * 1.6);
        color[v * 3] = c; color[v * 3 + 1] = c; color[v * 3 + 2] = c;
      }
      if (uv) { uv[v * 2] = j / segments; uv[v * 2 + 1] = total ? lens[i] / total : 0; }
    }
  }
  // 법선: 격자 이웃 점들의 차이로 구하고(무늬 기울기까지 그대로 담긴다), 단면의 바깥 방향과 같은 쪽으로 맞춘다.
  // 축 위의 점처럼 이웃이 겹쳐 길이가 0이면 단면 법선을 그대로 쓴다.
  for (let i = 0; i < P; i++) {
    const n2 = normal2(pts, i);
    const ia = Math.max(0, i - 1), ib = Math.min(P - 1, i + 1);
    for (let j = 0; j < cols; j++) {
      const jl = j === 0 ? segments - 1 : j - 1;
      const jr = j === segments ? 1 : j + 1;
      const L = (i * cols + jl) * 3, Rr = (i * cols + jr) * 3, A = (ia * cols + j) * 3, B = (ib * cols + j) * 3;
      const ux = position[Rr] - position[L], uy = position[Rr + 1] - position[L + 1], uz = position[Rr + 2] - position[L + 2];
      const vx = position[B] - position[A], vy = position[B + 1] - position[A + 1], vz = position[B + 2] - position[A + 2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const fx = n2.nr * cosT[j], fy = n2.ny, fz = -n2.nr * sinT[j];
      let nl = Math.hypot(nx, ny, nz);
      if (nl < 1e-9) { nx = fx; ny = fy; nz = fz; nl = Math.hypot(nx, ny, nz) || 1; }
      if (nx * fx + ny * fy + nz * fz < 0) { nx = -nx; ny = -ny; nz = -nz; }
      const v = (i * cols + j) * 3;
      normal[v] = nx / nl; normal[v + 1] = ny / nl; normal[v + 2] = nz / nl;
    }
  }
  let k = 0;
  for (let i = 0; i < P - 1; i++) {
    for (let j = 0; j < segments; j++) {
      const a = i * cols + j, b = a + 1, c = a + cols, d = c + 1;
      index[k++] = a; index[k++] = b; index[k++] = c;
      index[k++] = b; index[k++] = d; index[k++] = c;
    }
  }
  return { vertexCount: P * cols, indexCount: k };
}

/** 한 번에 쓰는 편의 함수(시험·썸네일용) */
export function buildSurface(pts, segments = 64) {
  const size = surfaceSize(pts.length, segments);
  const out = {
    position: new Float32Array(size.vertices * 3),
    normal: new Float32Array(size.vertices * 3),
    color: new Float32Array(size.vertices * 3),
    uv: new Float32Array(size.vertices * 2),
    index: new Uint32Array(size.indices),
  };
  const counts = writeSurface(pts, segments, out);
  return { ...out, ...counts };
}

/** 진열장 카드·비교 문장에 쓰는 실제 치수(앱 단위). */
export function potStats(rows) {
  const n = rows.length;
  if (!n) return { seconds: 0, height: 0, maxWidth: 0, voicedShare: 0, medianPitch: 0, density: 0 };
  let maxR = 0;
  const voiced = [];
  for (const x of rows) { if (x.r > maxR) maxR = x.r; if (x.f > 0) voiced.push(x.f); }
  voiced.sort((a, b) => a - b);
  const med = voiced.length ? voiced[Math.floor(voiced.length / 2)] : 0;
  const density = voiced.length ? voiced.reduce((s, f) => s + ridgeCycles(f), 0) / voiced.length : 0;
  return {
    seconds: n / ROW_RATE,
    height: FOOT_H + (n - 1) * ROW_H,
    maxWidth: 2 * maxR,
    voicedShare: voiced.length / n,
    medianPitch: med,
    density,
  };
}

/** 무늬 촘촘함 말로(교실용). */
export function densityWord(d) {
  if (!d) return '무늬 없음';
  if (d < 0.3) return '성긴 무늬';
  if (d < 0.5) return '보통 무늬';
  return '촘촘한 무늬';
}
