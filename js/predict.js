// 예측 틀: 빚기 전에 도전 소리와 항아리 모양(배 넓이·무늬 촘촘함)을 정해 두고, 빚은 뒤 사실대로 견준다(순수 계산, 시험 대상).
// 맞고 틀림을 매기지 않는다. 예측과 결과가 어떻게 다른지와 실제로 낸 소리만 말한다.
import { potProfile, potStats, radiusAt, densityWord } from './geometry.js';
import { R_QUIET, R_MAX } from './shaper.js';
import { soundStats, soundWords, overWords } from './compare.js';

export const GOALS = [
  { id: 'soft-high', name: '작고 높은 소리' },
  { id: 'loud-low', name: '크고 낮은 소리' },
  { id: 'free', name: '자유롭게' },
];
export const goalName = (id) => GOALS.find((g) => g.id === id)?.name ?? '';
export const WIDE = [2 * R_QUIET, 2 * R_MAX]; // 고를 수 있는 배 지름
export const DENSE = [0.12, 0.8];             // 고를 수 있는 촘촘함(geometry.js ridgeCycles)

/** 저장된 값 검사: { goal, w(배 지름), d(촘촘함) } 이 아니면 null */
export function cleanPredict(x) {
  if (!x || !goalName(x.goal) || !Number.isFinite(x.w) || !Number.isFinite(x.d)) return null;
  const fit = (v, [lo, hi]) => Math.round(Math.min(hi, Math.max(lo, v)) * 100) / 100;
  return { goal: x.goal, w: fit(x.w, WIDE), d: fit(x.d, DENSE) };
}

/** 예측한 항아리의 옆 테두리: 오른쪽·왼쪽 점들 [{x, y}]. 키는 예측하지 않으므로 빚는 만큼(count줄) 함께 자란다. */
export function moldOutline(predict, count = 0) {
  const n = Math.max(45, count) | 1;
  const freq = 100 * 10 ** ((predict.d - DENSE[0]) / (DENSE[1] - DENSE[0]));
  const rows = Array.from({ length: n }, (_, i) => ({ r: R_QUIET + (predict.w / 2 - R_QUIET) * Math.sin((Math.PI * i) / (n - 1)), f: freq, l: 0 }));
  const wall = potProfile(rows).filter((p) => p.part === 'outer');
  return [0, Math.PI].map((t) => wall.map((p) => ({ x: Math.cos(t) * radiusAt(p, t), y: p.y })));
}

/** 예측과 결과를 견주는 문장들. over: 너무 큰 소리를 낸 시간(초), 모르면(옛 기록) 흙에 새겨진 소리만 말한다. */
export function predictSentences(predict, rows, over) {
  const st = potStats(rows), snd = soundStats(rows);
  const dw = st.maxWidth / predict.w;
  const [w0, w1] = [predict.w.toFixed(1), st.maxWidth.toFixed(1)];
  const width = `배 지름: 예측 ${w0}, 결과 ${w1}. ${w0 === w1 || Math.abs(dw - 1) < 0.08 ? '예측과 비슷해요.' : dw > 1 ? '예측보다 넓어요.' : '예측보다 좁아요.'}`;
  const dd = st.density - predict.d;
  const [p, q] = [densityWord(predict.d), densityWord(st.density)];
  const ridges = !st.density ? `무늬: 예측은 ${p}, 결과는 무늬 없음. 음 높이가 잡히지 않았어요.`
    : Math.abs(dd) < 0.06 ? '무늬 촘촘함: 예측과 비슷해요.'
      : `무늬: 예측은 ${p}, 결과${p === q ? '도' : '는'} ${q}. 예측보다 ${dd > 0 ? '촘촘해요' : '성겨요'}.`;
  const made = `${soundWords(rows)}, `, sec = `${snd.seconds.toFixed(1)}초`;
  const sound = over > 0 ? `실제로 낸 소리: 흙에 새겨진 것은 ${made}${sec}. ${overWords(over)}`
    : over === 0 ? `실제로 낸 소리: ${made}모두 ${sec}.` : `흙에 새겨진 소리: ${made}${sec}.`;
  return [width, ridges, sound];
}
