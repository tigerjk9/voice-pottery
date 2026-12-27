// 진열장 저장: 이 기기의 localStorage에만 둔다. 서버로 보내지 않는다.
import { validatePot } from './pot.js';

export const KEY = 'vp.pots.v1';
export const PREFS = 'vp.prefs.v1';
export const MAX_POTS = 40;

function safeGet(storage, key) {
  try { return storage.getItem(key); } catch { return null; }
}

/** 저장된 글 → { pots, bad }. bad: 이 판이 읽지 못한 것이 섞여 있음(깨졌거나 다음 판이 남긴 기록). */
function parsePots(raw) {
  if (!raw) return { pots: [], bad: false };
  let arr;
  try { arr = JSON.parse(raw); } catch { /* 아래에서 bad */ }
  if (!Array.isArray(arr)) return { pots: [], bad: true };
  const pots = [];
  let bad = false;
  for (const x of arr) {
    const p = validatePot(x);
    if (!p) bad = true;
    else if (!pots.some((q) => q.id === p.id)) pots.push(p);
  }
  return { pots, bad };
}

export function loadPots(storage) { return parsePots(safeGet(storage, KEY)).pots; }

/** 저장 성공이면 true. 읽지 못한 기록이 있던 자리는 원래 글을 다른 열쇠에 남긴 다음에만 덮어쓴다. */
export function savePots(storage, pots) {
  try {
    const raw = storage.getItem(KEY);
    if (parsePots(raw).bad) storage.setItem(`${KEY}.broken-${Date.now().toString(36)}`, raw);
    storage.setItem(KEY, JSON.stringify(pots));
    return true;
  } catch {
    return false;
  }
}

/**
 * 저장 직전에 진열장을 다시 읽어 그 위에 고친다(다른 탭이 놓은 항아리를 지우지 않게).
 * unsaved: 저장이 안 되어 이 화면에만 있는 항아리. 돌려주는 unsaved는 아직도 저장하지 못한 것.
 */
export function commitPots(storage, change, unsaved = []) {
  const stored = loadPots(storage);
  const has = (p) => stored.some((q) => q.id === p.id);
  const pots = change([...unsaved.filter((p) => !has(p)), ...stored]);
  const ok = savePots(storage, pots);
  if (ok) return { ok, pots, unsaved: [] };
  const left = pots.filter((p) => !has(p)); // 저장이 안 됐으면 저장된 쪽은 그대로다
  return { ok, pots: [...left, ...stored], unsaved: left };
}

/** 새 항아리를 맨 앞에. 자리가 찼는지는 부르는 쪽이 먼저 묻는다(말없이 지우지 않는다). */
export function addPot(pots, pot) { return [pot, ...pots.filter((p) => p.id !== pot.id)]; }

export function removePot(pots, id) { return pots.filter((p) => p.id !== id); }

export function updatePot(pots, id, patch) {
  return pots.map((p) => (p.id === id ? validatePot({ ...p, ...patch }) || p : p));
}

export function loadPrefs(storage) {
  try { return { muted: false, ...JSON.parse(safeGet(storage, PREFS) || '{}') }; } catch { return { muted: false }; }
}

export function savePrefs(storage, prefs) {
  try { storage.setItem(PREFS, JSON.stringify(prefs)); } catch { /* 저장이 막힌 기기: 이번만 기억 */ }
}

// ---------- 빚던 항아리 ----------
// 화면을 연 번마다 열쇠를 따로 써서 두 탭이 서로의 것을 덮지 않는다. { at, cur, prev } (prev: 다시 빚기 전 항아리)
export const DRAFT = 'vp.draft.v1.';

function cleanSnap(x) {
  const pot = validatePot(x?.pot);
  const text = (v) => (typeof v === 'string' ? v.slice(0, 120) : '');
  return pot && { done: x.done === true, name: text(x.name), how: text(x.how), why: text(x.why), pot };
}

export function saveDraft(storage, tab, cur, prev = null) {
  try {
    if (cur || prev) storage.setItem(DRAFT + tab, JSON.stringify({ at: Date.now(), cur, prev }));
    else storage.removeItem(DRAFT + tab);
    return true;
  } catch { return false; }
}

/** 남아 있는 것들. 이 탭에서 쓰던 것(mine)이 먼저, 그다음은 새것부터. */
export function loadDrafts(storage, mine = '') {
  const out = [];
  try {
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (!k.startsWith(DRAFT)) continue;
      let d = null;
      try { d = JSON.parse(storage.getItem(k)); } catch { continue; }
      const cur = cleanSnap(d?.cur), prev = cleanSnap(d?.prev);
      if (cur || prev) out.push({ tab: k.slice(DRAFT.length), at: Number(d.at) || 0, cur: cur || prev, prev: cur && prev });
    }
  } catch { /* 저장이 막힌 기기 */ }
  return out.sort((a, b) => (b.tab === mine) - (a.tab === mine) || b.at - a.at);
}
