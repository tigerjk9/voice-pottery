// 소리 재기: 화면·마이크와 떨어진 순수 함수들(node --test 로 시험한다).
// 소리는 숫자(세기 dB, 높낮이 Hz)로만 바꾸고, 소리 자체는 어디에도 남기지 않는다.

/** 소리 조각의 세기(RMS, 0~1). */
export function rms(buf) {
  let s = 0;
  for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
  return buf.length ? Math.sqrt(s / buf.length) : 0;
}

/** RMS를 dBFS로(가장 큰 소리 0, 조용할수록 음수). 0이면 -100으로 막는다. */
export function toDb(r) {
  return r > 1e-5 ? 20 * Math.log10(r) : -100;
}

export const PITCH_MIN = 80;
export const PITCH_MAX = 1100;

/**
 * 음 높이 찾기(YIN 방식).
 * 1) 차이 함수 d(τ) = Σ(x[j] - x[j+τ])²  2) 누적 평균으로 나눠 d'(τ)  3) 문턱 아래 첫 골짜기
 * 4) 골짜기 양옆으로 포물선 보간. 소리가 너무 작거나 골짜기가 없으면 { voiced:false }.
 * confidence = 1 - d'(τ): 1에 가까울수록 또렷한 음.
 */
export function detectPitch(buf, sampleRate, opts = {}) {
  const minF = opts.minF ?? PITCH_MIN;
  const maxF = opts.maxF ?? PITCH_MAX;
  const threshold = opts.threshold ?? 0.15;
  const minRms = opts.minRms ?? 0.003;
  const level = rms(buf);
  if (level < minRms) return { voiced: false, freq: 0, confidence: 0, rms: level };

  const tauMin = Math.max(2, Math.floor(sampleRate / maxF));
  const tauMax = Math.min(Math.floor(sampleRate / minF), Math.floor(buf.length / 2) - 1);
  const W = Math.min(buf.length - tauMax - 1, Math.max(tauMax, 512));
  if (tauMax <= tauMin || W < 32) return { voiced: false, freq: 0, confidence: 0, rms: level };

  const d = new Float32Array(tauMax + 2);
  for (let tau = 1; tau <= tauMax + 1; tau++) {
    let s = 0;
    for (let j = 0; j < W; j++) {
      const diff = buf[j] - buf[j + tau];
      s += diff * diff;
    }
    d[tau] = s;
  }
  // 누적 평균 정규화
  const dn = new Float32Array(tauMax + 2);
  dn[0] = 1;
  let running = 0;
  for (let tau = 1; tau <= tauMax + 1; tau++) {
    running += d[tau];
    dn[tau] = running > 0 ? (d[tau] * tau) / running : 1;
  }

  let best = -1;
  for (let tau = tauMin; tau <= tauMax; tau++) {
    if (dn[tau] < threshold) {
      while (tau + 1 <= tauMax && dn[tau + 1] < dn[tau]) tau++;
      best = tau;
      break;
    }
  }
  if (best < 0) return { voiced: false, freq: 0, confidence: 0, rms: level };

  // 포물선 보간으로 τ를 더 곱게
  let t = best;
  const a = dn[best - 1], b = dn[best], c = dn[best + 1];
  const den = a - 2 * b + c;
  if (best > 1 && den !== 0) {
    const shift = (0.5 * (a - c)) / den;
    if (Math.abs(shift) < 1) t = best + shift;
  }
  const freq = sampleRate / t;
  const confidence = Math.max(0, Math.min(1, 1 - b));
  if (freq < minF || freq > maxF) return { voiced: false, freq: 0, confidence, rms: level };
  return { voiced: true, freq, confidence, rms: level };
}

function median(values) {
  const xs = values.filter(Number.isFinite).slice().sort((p, q) => p - q);
  const n = xs.length;
  if (!n) return null;
  return n % 2 ? xs[(n - 1) / 2] : (xs[n / 2 - 1] + xs[n / 2]) / 2;
}
export { median };

export const FLOOR_MIN = -78; // 아주 조용한 방(또는 소리 없는 마이크)에서 들리지도 않는 잡음을 소리로 치지 않게

/**
 * 고요 맞추기: 3초 동안 모은 세기(dB)의 중앙값을 바닥 잡음으로 쓴다.
 * 그사이 누가 기침을 해도 평균처럼 크게 흔들리지 않는다.
 * noisy: 바닥 잡음이 꽤 커서(교실이 시끄러움) 기기에 가까이 대고 소리 내기를 권할 때 true.
 */
export function calibrateFloor(dbs) {
  const floor = median(dbs.map((v) => Math.max(-100, v)));
  if (floor === null) return { floorDb: -70, samples: 0, noisy: false, capDb: capFor(-70) };
  const f = Math.max(FLOOR_MIN, floor);
  return { floorDb: f, samples: dbs.length, noisy: f > -42, capDb: capFor(f) };
}

/**
 * 너무 큰 소리의 문턱(dBFS). 바닥 잡음보다 45dB 위를 기본으로 하되,
 * 아주 조용한 방에서도 보통 말소리가 걸리지 않게 -20dB 아래로는 내리지 않고,
 * 시끄러운 방에서도 -3dB 위로는 올리지 않는다.
 */
export function capFor(floorDb) {
  return Math.min(Math.max(floorDb + 45, -20), -3);
}

/**
 * 세기 한 개를 앱의 '흙 미는 힘'으로 바꾼다.
 *  level: 0(바닥 잡음 근처) ~ 1(너무 큰 소리 문턱 바로 아래)
 *  active: 바닥 잡음보다 뚜렷하게 큰 소리가 나는 중인가
 *  over: 너무 큰 소리(흙이 놀람)
 */
export function loudness(db, cal) {
  const floor = cal?.floorDb ?? -70;
  const cap = cal?.capDb ?? capFor(floor);
  const start = floor + 8;
  const span = Math.max(6, cap - start);
  const level = Math.max(0, Math.min(1, (db - start) / span));
  return { level, active: db > start, over: db >= cap };
}

/** 세기를 말로. 바늘·견주기·예측이 같은 말을 쓴다. */
export function levelWord(level) { return level < 0.35 ? '작은 소리' : level < 0.7 ? '보통 소리' : '큰 소리'; }

/** 높낮이를 0(낮음)~1(높음)으로. 사람 목소리와 건반이 들어오는 100~1000Hz를 로그 눈금으로 편다. */
export function pitchNorm(freq) {
  if (!(freq > 0)) return 0;
  return Math.max(0, Math.min(1, Math.log2(freq / 100) / Math.log2(10)));
}

const NOTE_NAMES = ['도', '도#', '레', '레#', '미', '파', '파#', '솔', '솔#', '라', '라#', '시'];
/** 가장 가까운 계이름(옥타브 없이). 교사용 작은 글씨에 쓴다. */
export function noteName(freq) {
  if (!(freq > 0)) return '';
  const midi = Math.round(69 + 12 * Math.log2(freq / 440));
  return NOTE_NAMES[((midi % 12) + 12) % 12];
}
