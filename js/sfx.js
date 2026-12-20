// 공방 소리: 돌림판이 도는 낮은 사각거림, 흙이 밀리는 부드러운 소리, 건반 소리. 모두 합성(소리 파일 없음).
// 마이크로 빚는 동안에는 돌림판·흙 소리를 내지 않는다(스피커 소리가 다시 마이크로 들어가 항아리를 키우지 않게).

function noiseBuffer(ctx, seconds, brown = false) {
  const n = Math.floor(ctx.sampleRate * seconds);
  const b = ctx.createBuffer(1, n, ctx.sampleRate);
  const d = b.getChannelData(0);
  let last = 0;
  for (let i = 0; i < n; i++) {
    const w = Math.random() * 2 - 1;
    if (brown) { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w;
  }
  return b;
}

export class Sfx {
  constructor(ctx) {
    this.ctx = ctx;
    this.out = ctx.createGain();
    this.out.connect(ctx.destination);
    this.muted = false;
    this.listening = false;
    this.spinning = false;

    // 돌림판: 갈색 잡음을 낮게 거르고 천천히 흔든다
    const whirrSrc = ctx.createBufferSource();
    whirrSrc.buffer = noiseBuffer(ctx, 2.5, true);
    whirrSrc.loop = true;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 420;
    const bp = ctx.createBiquadFilter(); bp.type = 'peaking'; bp.frequency.value = 900; bp.gain.value = 6; bp.Q.value = 2;
    this.whirr = ctx.createGain(); this.whirr.gain.value = 0;
    const wob = ctx.createGain(); wob.gain.value = 0.7;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.9;
    const lfoGain = ctx.createGain(); lfoGain.gain.value = 0.3;
    lfo.connect(lfoGain).connect(wob.gain);
    whirrSrc.connect(lp).connect(bp).connect(wob).connect(this.whirr).connect(this.out);
    whirrSrc.start(); lfo.start();

    // 흙 밀리는 소리: 흰 잡음을 가운데 대역만
    const claySrc = ctx.createBufferSource();
    claySrc.buffer = noiseBuffer(ctx, 2);
    claySrc.loop = true;
    const cbp = ctx.createBiquadFilter(); cbp.type = 'bandpass'; cbp.frequency.value = 520; cbp.Q.value = 0.8;
    this.clay = ctx.createGain(); this.clay.gain.value = 0;
    claySrc.connect(cbp).connect(this.clay).connect(this.out);
    claySrc.start();

    // 건반 소리
    this.tone = ctx.createOscillator(); this.tone.type = 'triangle';
    this.toneGain = ctx.createGain(); this.toneGain.gain.value = 0;
    this.tone.connect(this.toneGain).connect(this.out);
    this.tone.start();
    this.apply();
  }

  apply() {
    const t = this.ctx.currentTime;
    this.out.gain.setTargetAtTime(this.muted ? 0 : 1, t, 0.05);
    const whirrOn = this.spinning && !this.listening;
    this.whirr.gain.setTargetAtTime(whirrOn ? 0.018 : 0, t, 0.3);
    if (this.listening) this.clay.gain.setTargetAtTime(0, t, 0.05);
  }

  setMuted(m) { this.muted = m; this.apply(); }
  setListening(on) { this.listening = on; this.apply(); }
  setSpinning(on) { this.spinning = on; this.apply(); }

  /** 흙이 밀리는 만큼(0~1) */
  push(amount) {
    if (this.listening) return;
    this.clay.gain.setTargetAtTime(Math.min(1, amount) * 0.035, this.ctx.currentTime, 0.08);
  }

  /** 건반 소리: freq=0이면 끈다 */
  key(freq, level) {
    const t = this.ctx.currentTime;
    if (freq > 0) {
      this.tone.frequency.setTargetAtTime(freq, t, 0.01);
      this.toneGain.gain.setTargetAtTime(0.03 + 0.07 * Math.min(1, level), t, 0.03);
    } else {
      this.toneGain.gain.setTargetAtTime(0, t, 0.06);
    }
  }

  /** 짧은 알림음(흙이 놀랐을 때 등): 낮게 두 번 */
  bump() {
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator(); o.type = 'sine';
    const g = this.ctx.createGain(); g.gain.value = 0;
    o.frequency.setValueAtTime(220, t);
    o.frequency.exponentialRampToValueAtTime(140, t + 0.25);
    g.gain.linearRampToValueAtTime(0.06, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    o.connect(g).connect(this.out);
    o.start(t); o.stop(t + 0.35);
  }
}
