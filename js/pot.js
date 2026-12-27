// 항아리 한 점의 기록 꼴과 유약 목록(순수 계산, 시험 대상).
// 기록에 남는 것은 숫자뿐이다: 줄마다 반지름(r)·높낮이(f, Hz)·세기(l, 0~1), 그리고 너무 큰 소리를 낸 시간(over, 초). 소리 자체는 남기지 않는다.

import { MAX_ROWS } from './shaper.js';
import { cleanPredict } from './predict.js';

export const POT_VERSION = 1;
export const NAME_MAX = 24;
export const HOW_MAX = 60;
export const WHY_MAX = 80;

// 유약: 색은 화면용 근사값이다. 실제 가마에서 나오는 빛깔과 같지 않다.
export const GLAZES = [
  { id: 'clay', name: '날흙', hint: '아직 굽지 않은 젖은 흙', color: '#8c7e72', roughness: 0.78, clearcoat: 0.12, sheen: 0.25, speck: 0.6 },
  { id: 'raw', name: '초벌', hint: '한 번 구운 맨 흙빛', color: '#c09272', roughness: 0.92, clearcoat: 0, sheen: 0.15, speck: 0.5 },
  { id: 'celadon', name: '청자', hint: '맑은 비취빛 유약', color: '#86ab97', roughness: 0.22, clearcoat: 1, sheen: 0, speck: 0.12 },
  { id: 'white', name: '백자', hint: '눈처럼 흰 유약', color: '#efe9dc', roughness: 0.26, clearcoat: 0.9, sheen: 0, speck: 0.08 },
  { id: 'buncheong', name: '분청', hint: '회색 흙에 흰 흙을 바름', color: '#c2b49b', roughness: 0.55, clearcoat: 0.35, sheen: 0, speck: 0.35 },
  { id: 'onggi', name: '옹기', hint: '검붉은 잿물 유약', color: '#5e3a25', roughness: 0.38, clearcoat: 0.6, sheen: 0.1, speck: 0.25 },
];
export const glazeById = (id) => GLAZES.find((g) => g.id === id) || GLAZES[0];

export function newId() {
  const rnd = Math.random().toString(36).slice(2, 8);
  return `p${Date.now().toString(36)}${rnd}`;
}

function cleanText(s, max) {
  return String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

export const MODES = { mic: '마이크', keys: '건반', mix: '마이크와 건반' };

/** 예측을 하고 빚은 항아리에만 예측과 까닭 한 줄이 붙는다. */
function predicted(predict, why) {
  const p = cleanPredict(predict);
  return p ? { predict: p, why: cleanText(why, WHY_MAX) } : {};
}

/** 너무 큰 소리를 낸 시간(초). 옛 기록에는 없고, 없거나 이상한 값이면 '모름'으로 남긴다(0으로 꾸미지 않는다). */
function overSeconds(v) {
  return Number.isFinite(v) && v >= 0 && v <= 3600 ? { over: v > 0 ? Math.max(0.1, Math.round(v * 10) / 10) : 0 } : {};
}

/** 이름을 적지 않으면 '항아리 3'처럼 번호를 붙여 서로 구분되게 */
export function nextName(pots) {
  return `항아리 ${1 + Math.max(0, ...pots.map((p) => Number(/^항아리 (\d{1,4})$/.exec(p.name)?.[1] ?? 0)))}`;
}

/** 빚은 줄들로 항아리 기록 만들기 */
export function makePot({ rows, mode = 'mic', name = '', how = '', glaze = 'clay', predict = null, why = '', over = NaN, now = Date.now(), id = newId() }) {
  return {
    v: POT_VERSION,
    id,
    name: cleanText(name, NAME_MAX) || '이름 없는 항아리',
    how: cleanText(how, HOW_MAX),
    mode: MODES[mode] ? mode : 'mic',
    glaze: glazeById(glaze).id,
    ...predicted(predict, why),
    ...overSeconds(over),
    createdAt: now,
    r: rows.map((x) => Math.round(x.r * 1000) / 1000),
    f: rows.map((x) => Math.round(x.f)),
    l: rows.map((x) => Math.round(x.l * 100) / 100),
  };
}

/** 기록 → 줄 배열 */
export function potRows(pot) {
  return pot.r.map((r, i) => ({ r, f: pot.f[i], l: pot.l[i] }));
}

/**
 * 저장소에서 읽은 값 검사. 망가졌거나 꾸며 넣은 값이면 null.
 * 이름·설명은 길이를 자르고, 숫자는 범위를 확인한다.
 */
export function validatePot(x) {
  if (!x || typeof x !== 'object') return null;
  if (x.v !== POT_VERSION) return null;
  if (typeof x.id !== 'string' || !/^[a-z0-9]{4,40}$/i.test(x.id)) return null;
  const { r, f, l } = x;
  if (!Array.isArray(r) || !Array.isArray(f) || !Array.isArray(l)) return null;
  const n = r.length;
  if (n < 2 || n > MAX_ROWS || f.length !== n || l.length !== n) return null;
  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(r[i]) || r[i] < 0.05 || r[i] > 2) return null;
    if (!Number.isFinite(f[i]) || f[i] < 0 || f[i] > 2000) return null;
    if (!Number.isFinite(l[i]) || l[i] < 0 || l[i] > 1) return null;
  }
  return {
    v: POT_VERSION,
    id: x.id,
    name: cleanText(x.name, NAME_MAX) || '이름 없는 항아리',
    how: cleanText(x.how, HOW_MAX),
    mode: MODES[x.mode] ? x.mode : 'mic',
    glaze: glazeById(x.glaze).id,
    ...predicted(x.predict, x.why),
    ...overSeconds(x.over),
    createdAt: Number.isFinite(x.createdAt) ? x.createdAt : 0,
    r: r.slice(), f: f.slice(), l: l.slice(),
  };
}

/** 내려받는 파일 이름에 쓸 수 있게 */
export function fileSafe(name) {
  return cleanText(name, NAME_MAX).replace(/[\\/:*?"<>|.\s]+/g, '-').replace(/^-+|-+$/g, '') || '항아리';
}
