"""e2e용 '목소리 비슷한' 시험 소리(WAV) 만들기. 사람 목소리를 녹음한 것이 아니라 숫자로 합성한 소리다.

  python3 -I -B test/make_voice_wav.py OUT.wav

크롬의 --use-file-for-fake-audio-capture=OUT.wav%noloop 로 마이크 대신 넣는다.
  0.0~3.6초  아주 작은 잡음(고요 맞추기 동안)
  3.6~6.0초  220Hz, 점점 커지는 소리   → 배가 서서히 넓어짐, 성긴 무늬
  6.0~6.7초  쉼                          → 목이 잘록
  6.7~9.6초  330→392Hz, 큰 소리         → 가장 넓은 배, 중간 무늬
  9.6~10.3초 쉼
 10.3~12.6초 523Hz, 작은 소리            → 좁고 촘촘한 무늬
 12.6초~     아주 작은 잡음
"""
import math, random, struct, sys, wave

SR = 48000
random.seed(5)
out = sys.argv[1]
dur = 15.0
n = int(SR * dur)
noise_rms = 10 ** (-66 / 20)

def seg_level(t):
    """(주파수, 목표 RMS dBFS) 또는 None"""
    if 3.6 <= t < 6.0:
        return 220.0, -40 + 10 * (t - 3.6) / 2.4
    if 6.7 <= t < 9.6:
        return 330.0 + 62 * (t - 6.7) / 2.9, -25.0
    if 10.3 <= t < 12.6:
        return 523.25, -35.0
    return None

harm = [1.0, 0.55, 0.3, 0.16, 0.08]
norm = math.sqrt(sum(h * h for h in harm) / 2)  # 배음 합의 RMS(진폭 1일 때)
phase = 0.0
frames = bytearray()
env = 0.0
for i in range(n):
    t = i / SR
    s = (random.random() * 2 - 1) * noise_rms * math.sqrt(3)
    seg = seg_level(t)
    target = 0.0
    f = 220.0
    if seg:
        f, db = seg
        target = 10 ** (db / 20) / norm
    env += (target - env) * 0.002  # 부드럽게 켜고 끄기(약 10ms)
    f *= 1 + 0.008 * math.sin(2 * math.pi * 5.2 * t)  # 떨림(비브라토)
    phase += 2 * math.pi * f / SR
    if env > 1e-6:
        s += env * sum(h * math.sin((k + 1) * phase) for k, h in enumerate(harm))
    v = max(-1.0, min(1.0, s))
    frames += struct.pack('<h', int(v * 32767))
with wave.open(out, 'wb') as w:
    w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
    w.writeframes(bytes(frames))
print(out)
