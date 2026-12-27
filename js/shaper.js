// 빚기: 1초에 10번, 그동안 들어온 소리 숫자들을 모아 항아리 '한 줄(row)'을 쌓는다(순수 계산, 시험 대상).
//  - 시간이 지나면 항아리가 위로 자란다(한 줄 = 0.1초).
//  - 세기가 클수록 그 줄의 반지름(배)이 넓어진다.
//  - 높낮이는 그 줄에 새길 무늬의 촘촘함으로 쓴다(geometry.js).
//  - 소리를 멈추면 그 자리에서 목이 잘록해지고, 1.2초 넘게 조용하면 더 자라지 않고 기다린다.
//  - 너무 큰 소리(over)는 흙을 키우지 않는다. 화면은 "흙이 놀랐어요, 조금 작게"라고 알린다.

export const ROW_RATE = 10;          // 1초에 쌓는 줄 수
export const MAX_ROWS = 160;         // 16초 분량이 차면 저절로 다 빚어진다
export const R_MIN = 0.2;            // 가장 잘록한 목
export const R_QUIET = 0.42;         // 작은 소리일 때의 배
export const R_MAX = 1.2;            // 가장 넓은 배(너무 큰 소리 문턱 바로 아래)
export const SMOOTH = 0.3;           // 흙이 따라오는 빠르기(0~1, 작을수록 천천히)
export const SMOOTH_SILENT = 0.2;    // 조용할 때 목이 좁아지는 빠르기
export const MAX_STEP = 0.03;        // 한 줄에 반지름이 바뀌는 최대 폭(흙이 접시처럼 튀어나오지 않게)
export const MAX_PINCH = 0.045;      // 조용할 때 목이 좁아지는 최대 폭(숨 한 번에도 목이 보이게)
export const WAIT_ROWS = 12;         // 이만큼(1.2초) 조용하면 기다림
const CONF_MIN = 0.75;               // 이보다 또렷한 음만 높낮이로 쓴다

export class Shaper {
  constructor() { this.reset(); }

  reset() {
    this.rows = [];
    this.over = 0;             // 너무 큰 소리를 낸 시간(초). 흙에는 남지 않으므로 따로 센다
    this.state = 'idle';       // idle(시작 전) · shaping(빚는 중) · paused(멈춤) · done(다 빚음)
    this.r = R_QUIET;
    this.started = false;      // 첫 소리가 나야 쌓기 시작한다
    this.silentRows = 0;
    this.resting = false;
    this.neckTarget = null;
    this.lastOverAt = -Infinity;
    this.clock = 0;
    this.acc = newAcc();
  }

  start() { if (this.state === 'idle' || this.state === 'paused') this.state = 'shaping'; }
  pause() { if (this.state === 'shaping') this.state = 'paused'; }
  finish() { if (this.rows.length) this.state = 'done'; this.acc = newAcc(); }

  get waiting() { return this.state === 'shaping' && (!this.started || this.resting); }
  get surprised() { return this.clock - this.lastOverAt < 1.5; }

  /**
   * 소리 숫자 한 묶음을 넣는다.
   * frame: { level 0~1, active, over, freq(Hz, 0=음 없음), voiced, confidence }
   * dt: 앞 묶음과의 시간 차(초)
   * 돌려주는 값: 새 줄이 생겼으면 { row }, 다 찼으면 { done:true }
   */
  push(frame, dt) {
    this.clock += dt;
    if (frame.over) this.lastOverAt = this.clock;
    if (this.state !== 'shaping') return {};
    if (frame.over) { this.over += dt; return { surprised: true }; } // 놀란 흙: 키도 배도 그대로
    if (!this.started) {
      if (!frame.active) return {};
      this.started = true;
    }
    if (this.resting) {                                    // 조용히 기다리는 중
      if (!frame.active) return {};
      this.resting = false;
      this.acc = newAcc();
    }

    const a = this.acc;
    a.t += dt;
    a.n++;
    if (frame.active) {
      a.active++;
      a.levelSum += frame.level;
    }
    if (frame.voiced && frame.confidence >= CONF_MIN && frame.freq > 0) a.freqs.push(frame.freq);

    const period = 1 / ROW_RATE;
    if (a.t + 1e-9 < period) return {};
    const row = this.makeRow(a);
    this.acc = newAcc();
    this.acc.t = Math.min(3 * period, Math.max(0, a.t - period)); // 남은 시간은 다음 줄로(화면이 느린 기기에서도 1초에 10줄)
    this.rows.push(row);
    if (this.rows.length >= MAX_ROWS) {
      this.state = 'done';
      return { row, done: true };
    }
    return { row };
  }

  makeRow(a) {
    const voicedRow = a.active / Math.max(1, a.n) >= 0.5;
    const level = a.active ? a.levelSum / a.active : 0;
    let target;
    if (voicedRow) {
      target = R_QUIET + (R_MAX - R_QUIET) * level;
      this.silentRows = 0;
      this.neckTarget = null;
    } else {
      this.silentRows++;
      if (this.silentRows >= WAIT_ROWS) this.resting = true;
      if (this.neckTarget === null) this.neckTarget = Math.max(R_MIN, this.r * 0.6);
      target = this.neckTarget;
    }
    const step = (target - this.r) * (voicedRow ? SMOOTH : SMOOTH_SILENT);
    this.r += Math.max(voicedRow ? -MAX_STEP : -MAX_PINCH, Math.min(MAX_STEP, step));
    const f = a.freqs.length >= Math.max(1, a.n / 3) ? medianOf(a.freqs) : 0;
    return { r: round(this.r, 3), f: Math.round(f), l: round(voicedRow ? level : 0, 2) };
  }

  /** 지금 쌓고 있는 줄(화면이 부드럽게 자라 보이도록). frac: 0~1 */
  liveRow() {
    if (this.state !== 'shaping' || !this.started || this.resting) return null;
    const a = this.acc;
    if (!a.n) return null;
    const frac = Math.min(1, a.t * ROW_RATE);
    const level = a.active ? a.levelSum / a.active : 0;
    const voicedRow = a.active / a.n >= 0.5;
    const target = voicedRow ? R_QUIET + (R_MAX - R_QUIET) * level : (this.neckTarget ?? Math.max(R_MIN, this.r * 0.6));
    const step = (target - this.r) * (voicedRow ? SMOOTH : SMOOTH_SILENT);
    return { r: this.r + Math.max(voicedRow ? -MAX_STEP : -MAX_PINCH, Math.min(MAX_STEP, step)) * frac, frac };
  }

  /** 남겨 둔 줄로 되돌린다. done이 아니면 멈춘 채로 두어 이어 빚을 수 있게. over가 없는 옛 기록은 끝까지 '모름'(NaN)이다. */
  load(rows, done = true, over = NaN) {
    this.reset();
    this.over = over;
    this.rows = rows.map((x) => ({ r: x.r, f: x.f, l: x.l }));
    this.started = this.rows.length > 0;
    this.r = this.rows.at(-1)?.r ?? R_QUIET;
    this.state = !this.rows.length ? 'idle' : done ? 'done' : 'paused';
  }
}

function newAcc() { return { t: 0, n: 0, active: 0, levelSum: 0, freqs: [] }; }
function round(x, d) { const k = 10 ** d; return Math.round(x * k) / k; }
function medianOf(xs) {
  const s = xs.slice().sort((p, q) => p - q);
  const n = s.length;
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
}
