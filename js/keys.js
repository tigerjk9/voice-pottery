// 건반 연습 모드: 마이크 없이도 똑같이 빚는다.
//  - 어느 건반인가 = 높낮이(오른쪽일수록 높은 소리)
//  - 세기는 따로 고른다. 누르는 동안 그 세기가 그대로 이어져, 세기·길이·높낮이를 하나씩 바꿔 볼 수 있다.
export const KEYS = [
  { id: 'C3', label: '낮은 도', freq: 130.81, key: 'z' },
  { id: 'E3', label: '낮은 미', freq: 164.81, key: 'x' },
  { id: 'G3', label: '낮은 솔', freq: 196.0, key: 'c' },
  { id: 'A3', label: '낮은 라', freq: 220.0, key: 'v' },
  { id: 'C4', label: '도', freq: 261.63, key: 'a' },
  { id: 'D4', label: '레', freq: 293.66, key: 's' },
  { id: 'E4', label: '미', freq: 329.63, key: 'd' },
  { id: 'F4', label: '파', freq: 349.23, key: 'f' },
  { id: 'G4', label: '솔', freq: 392.0, key: 'g' },
  { id: 'A4', label: '라', freq: 440.0, key: 'h' },
  { id: 'B4', label: '시', freq: 493.88, key: 'j' },
  { id: 'C5', label: '높은 도', freq: 523.25, key: 'k' },
  { id: 'D5', label: '높은 레', freq: 587.33, key: 'l' },
  { id: 'E5', label: '높은 미', freq: 659.25, key: ';' },
];

export const STRENGTHS = [
  { id: 'soft', label: '작게', level: 0.2 },
  { id: 'mid', label: '보통', level: 0.5 },
  { id: 'loud', label: '크게', level: 0.85 },
  { id: 'over', label: '너무 크게', level: 1, over: true }, // 흙이 놀라는 소리
];

/** 자판 → 건반. 한글 입력 상태에서도 되게 글자(key)보다 자리(code)를 먼저 본다. */
export function keyFor(e) {
  const at = (k) => (k.key === ';' ? 'Semicolon' : `Key${k.key.toUpperCase()}`);
  return KEYS.find((k) => at(k) === e.code) ?? (e.code ? undefined : KEYS.find((k) => k.key === String(e.key).toLowerCase()));
}

export class KeySource {
  constructor() { this.held = []; this.strength = STRENGTHS[1]; }   // held: 누르고 있는 건반들, 나중에 누른 것이 앞
  setStrength(id) { this.strength = STRENGTHS.find((s) => s.id === id) || this.strength; }
  press(id) {
    const k = KEYS.find((x) => x.id === id);
    if (!k || this.held.includes(k)) return null;
    this.held.unshift(k);
    return k;
  }
  release(id) { this.held = this.held.filter((k) => k.id !== id); }
  releaseAll() { this.held = []; }
  /** 지금의 소리 숫자(마이크와 같은 꼴) */
  read() {
    const k = this.held[0];
    if (!k) return { level: 0, active: false, over: false, freq: 0, voiced: false, confidence: 0 };
    return { level: this.strength.level, active: true, over: !!this.strength.over, freq: k.freq, voiced: true, confidence: 1, keyId: k.id };
  }
}
