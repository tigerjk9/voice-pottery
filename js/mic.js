// 마이크 듣기: getUserMedia → AnalyserNode. 들은 소리는 그 자리에서 세기·높낮이 숫자로만 바꾸고 버린다.
// 녹음(MediaRecorder)도, 소리 저장도, 어디로 보내는 일도 없다.
import { rms, toDb, detectPitch } from './analysis.js';

export class MicSource {
  constructor(ctx) {
    this.ctx = ctx;
    this.stream = null;
    this.analyser = null;
    this.buf = null;
    this.flip = false;
    this.lastPitch = { voiced: false, freq: 0, confidence: 0 };
  }

  static available() {
    return typeof navigator !== 'undefined' && !!navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function';
  }

  /** 허락을 묻고 듣기 시작. 실패하면 이유를 담은 오류를 던진다(name: NotAllowedError 등). */
  async start() {
    if (!MicSource.available()) {
      const e = new Error('이 브라우저에서는 마이크를 쓸 수 없어요');
      e.name = window.isSecureContext === false ? 'InsecureContext' : 'NotSupportedError';
      throw e;
    }
    // 세기를 정직하게 재려고 자동 음량 조절·잡음 지우기·메아리 지우기를 끈다.
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
      video: false,
    });
    const src = this.ctx.createMediaStreamSource(this.stream);
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0;
    src.connect(this.analyser); // 스피커로는 보내지 않는다(되울림 없음)
    this.source = src;
    this.buf = new Float32Array(this.analyser.fftSize);
    this.stream.getAudioTracks().forEach((t) => t.addEventListener('ended', () => { if (this.stream) this.onended?.(); }));
  }

  /** 지금 소리의 숫자들. 음 높이는 계산이 무거워 두 번에 한 번만 새로 잰다. */
  read() {
    if (!this.analyser) return null;
    this.analyser.getFloatTimeDomainData(this.buf);
    const r = rms(this.buf);
    this.flip = !this.flip;
    if (this.flip) this.lastPitch = detectPitch(this.buf, this.ctx.sampleRate);
    return { db: toDb(r), ...this.lastPitch };
  }

  stop() {
    try { this.source?.disconnect(); } catch { /* 이미 끊김 */ }
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.analyser = null;
  }
}

/** 마이크 실패 이유를 아이와 교사가 읽을 말로 */
export function micErrorText(err) {
  const name = err?.name || '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return '마이크 사용을 허락하지 않아서';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return '마이크를 찾지 못해서';
  if (name === 'NotReadableError') return '다른 프로그램이 마이크를 쓰고 있어서';
  if (name === 'InsecureContext') return '마이크는 https 주소에서만 쓸 수 있어서';
  return '마이크를 열지 못해서';
}

/** 다시 마이크로 빚으려면 무엇을 하면 되는지 */
export function micFixText(err) {
  const name = err?.name || '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return "마이크로 빚으려면 주소창 왼쪽의 자물쇠(설정) 단추에서 마이크를 '허용'으로 바꾸고 '마이크로 바꾸기'를 눌러요.";
  if (name === 'NotFoundError' || name === 'NotReadableError' || name === 'OverconstrainedError') return "마이크를 연결하거나 다른 프로그램을 닫고 '마이크로 바꾸기'를 눌러요.";
  return '건반으로도 똑같이 빚을 수 있어요.';
}
