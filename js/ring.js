// 항아리 울림: 톡 치면 빚을 때의 높낮이 흐름을 따라 맑은 소리가 다시 난다.
// 녹음한 소리를 트는 것이 아니다. 줄마다 남긴 숫자(높낮이 Hz, 세기)로 새 소리를 합성한다.

export const RING_MAX = 3.2;   // 아무리 오래 빚어도 울림은 이 길이 안에 담는다(초)

// 도자기 울림처럼 배음이 정수배에서 살짝 어긋나게
export const PARTIALS = [
  { ratio: 1, gain: 1, decay: 1 },
  { ratio: 2.01, gain: 0.34, decay: 0.62 },
  { ratio: 3.03, gain: 0.15, decay: 0.42 },
  { ratio: 4.19, gain: 0.06, decay: 0.3 },
];

/**
 * 줄 기록 → 울림 계획(순수 계산).
 * 돌려주는 값: { duration, tail, points:[{t,f,g}], partials, fallback }
 *  - 음이 없는 줄은 앞의 음을 이어 가되 소리를 낮춘다(숨 쉰 자리).
 *  - 음이 하나도 없으면(속삭임·박수 등) 항아리 크기로 정한 한 음을 울리고 fallback=true.
 */
export function ringPlan(rows, opts = {}) {
  const maxDur = opts.maxDuration ?? RING_MAX;
  const n = rows.length;
  if (!n) return { duration: 0, tail: 0, points: [], partials: PARTIALS, fallback: true };
  const duration = Math.min(maxDur, Math.max(0.8, n / 10));
  const dt = duration / n;
  let maxR = 0;
  for (const x of rows) maxR = Math.max(maxR, x.r);
  const firstVoiced = rows.find((x) => x.f > 0);
  const fallback = !firstVoiced;
  // 음이 없으면: 넓은 항아리일수록 낮게(260~520Hz)
  const base = fallback ? Math.round(520 - 260 * Math.min(1, Math.max(0, (maxR - 0.3) / 0.9))) : firstVoiced.f;
  let last = base;
  const raw = rows.map((x, i) => {
    const voiced = x.f > 0;
    if (voiced) last = x.f;
    const g = fallback ? 0.6 : voiced ? 0.35 + 0.65 * x.l : 0.1;
    return { t: i * dt, f: voiced ? x.f : last, g };
  });
  // 점이 너무 많으면 고르게 줄인다(소리 곡선은 64점이면 충분)
  const points = downsample(raw, 64);
  const tall = Math.min(1, n / 120);
  const tail = 0.7 + 0.9 * tall + 0.3 * Math.min(1, maxR);
  return { duration, tail, points, partials: PARTIALS, fallback };
}

function downsample(pts, max) {
  if (pts.length <= max) return pts;
  const out = [];
  for (let k = 0; k < max; k++) out.push(pts[Math.round((k * (pts.length - 1)) / (max - 1))]);
  return out;
}

/** 브라우저에서 울리기. ctx: AudioContext, dest: 내보낼 곳 */
export function playRing(ctx, dest, plan, volume = 0.22) {
  if (!plan.points.length) return 0;
  const t0 = ctx.currentTime + 0.02;
  const end = t0 + plan.duration;
  const freqs = new Float32Array(plan.points.map((p) => p.f));
  const gains = new Float32Array(plan.points.map((p) => p.g));
  const master = ctx.createGain();
  master.gain.value = volume;
  master.connect(dest);
  for (const part of plan.partials) {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    const fcurve = freqs.map((f) => Math.min(ctx.sampleRate / 2 - 100, f * part.ratio));
    osc.frequency.value = fcurve[0];
    if (fcurve.length > 1) osc.frequency.setValueCurveAtTime(fcurve, t0, plan.duration);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t0 - 0.01);
    g.gain.linearRampToValueAtTime(part.gain * gains[0], t0 + 0.006);
    if (gains.length > 1) g.gain.setValueCurveAtTime(gains.map((v) => v * part.gain), t0 + 0.01, plan.duration - 0.01);
    const stop = end + plan.tail * part.decay;
    g.gain.setValueAtTime(part.gain * gains[gains.length - 1], end + 0.001);
    g.gain.exponentialRampToValueAtTime(0.0001, stop);
    osc.connect(g).connect(master);
    osc.start(t0 - 0.01);
    osc.stop(stop + 0.05);
  }
  // 톡 치는 소리
  const len = Math.floor(ctx.sampleRate * 0.03);
  const nb = ctx.createBuffer(1, len, ctx.sampleRate);
  const ch = nb.getChannelData(0);
  for (let i = 0; i < len; i++) ch[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3;
  const src = ctx.createBufferSource();
  src.buffer = nb;
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass'; bp.frequency.value = 2600; bp.Q.value = 1.2;
  const tg = ctx.createGain(); tg.gain.value = 0.5;
  src.connect(bp).connect(tg).connect(master);
  src.start(t0 - 0.01);
  return plan.duration + plan.tail;
}
