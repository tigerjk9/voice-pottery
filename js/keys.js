// 건반 연습 모드: 마이크 없이도 똑같이 빚는다.
//  - 어느 건반인가 = 높낮이(오른쪽일수록 높은 소리)
//  - 얼마나 오래 누르나 = 세기(누를수록 세져서 2.5초를 넘기면 흙이 놀란다)
export const KEYS = [
  { id: 'C4', label: '도', freq: 261.63, key: 'a' },
  { id: 'D4', label: '레', freq: 293.66, key: 's' },
  { id: 'E4', label: '미', freq: 329.63, key: 'd' },
  { id: 'F4', label: '파', freq: 349.23, key: 'f' },
  { id: 'G4', label: '솔', freq: 392.0, key: 'g' },
  { id: 'A4', label: '라', freq: 440.0, key: 'h' },
  { id: 'B4', label: '시', freq: 493.88, key: 'j' },
  { id: 'C5', label: '도', freq: 523.25, key: 'k' },
  { id: 'D5', label: '레', freq: 587.33, key: 'l' },
  { id: 'E5', label: '미', freq: 659.25, key: ';' },
];

export const HOLD_START = 0.25;  // 누르자마자의 세기
export const HOLD_RATE = 0.3;    // 1초에 늘어나는 세기
export const LEGATO_MS = 400;    // 이만큼 안에 다음 건반을 누르면 앞 건반의 세기를 이어 간다
export const LEGATO_MAX = 1.0;   // 이어 가는 세기는 1초 누른 만큼까지만(이어 치기만으로 흙이 놀라지 않게)

/** 누른 시간(초) → 세기. 1을 넘으면 너무 큰 소리. */
export function holdLevel(sec) { return HOLD_START + HOLD_RATE * Math.max(0, sec); }

export class KeySource {
  constructor() { this.held = []; this.lastRelease = null; }   // held: [{ key, since }] 나중에 누른 것이 앞
  press(id, now) {
    const k = KEYS.find((x) => x.id === id);
    if (!k || this.held.some((h) => h.key.id === id)) return null;
    // 이어 치기(레가토): 바로 앞 건반의 세기를 이어 받아 노래하듯 빚어지게
    let carry = 0;
    const prev = this.held[0];
    if (prev) carry = (now - prev.since) / 1000;
    else if (this.lastRelease && now - this.lastRelease.at <= LEGATO_MS) carry = this.lastRelease.sec;
    carry = Math.min(LEGATO_MAX, Math.max(0, carry));
    this.held.unshift({ key: k, since: now - carry * 1000 });
    return k;
  }
  release(id, now = performance.now()) {
    const h = this.held.find((x) => x.key.id === id);
    if (h && this.held[0] === h) this.lastRelease = { at: now, sec: (now - h.since) / 1000 };
    this.held = this.held.filter((x) => x.key.id !== id);
  }
  releaseAll() { this.held = []; this.lastRelease = null; }
  /** 지금의 소리 숫자(마이크와 같은 꼴) */
  read(now) {
    const h = this.held[0];
    if (!h) return { level: 0, active: false, over: false, freq: 0, voiced: false, confidence: 0, holding: 0 };
    const raw = holdLevel((now - h.since) / 1000);
    return { level: Math.min(1, raw), active: true, over: raw > 1, freq: h.key.freq, voiced: true, confidence: 1, holding: raw, keyId: h.key.id };
  }
}
