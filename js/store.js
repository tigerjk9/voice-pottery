// 진열장 저장: 이 기기의 localStorage에만 둔다. 서버로 보내지 않는다.
import { validatePot } from './pot.js';

export const KEY = 'vp.pots.v1';
export const PREFS = 'vp.prefs.v1';
export const MAX_POTS = 40;

function safeGet(storage, key) {
  try { return storage.getItem(key); } catch { return null; }
}

export function loadPots(storage) {
  const raw = safeGet(storage, KEY);
  if (!raw) return [];
  let arr;
  try { arr = JSON.parse(raw); } catch { return []; }
  if (!Array.isArray(arr)) return [];
  const seen = new Set();
  const out = [];
  for (const x of arr) {
    const p = validatePot(x);
    if (p && !seen.has(p.id)) { seen.add(p.id); out.push(p); }
  }
  return out.slice(0, MAX_POTS);
}

/** 저장 성공이면 true. 저장 공간이 꽉 찼거나 막혀 있으면 false. */
export function savePots(storage, pots) {
  try {
    storage.setItem(KEY, JSON.stringify(pots.slice(0, MAX_POTS)));
    return true;
  } catch {
    return false;
  }
}

/** 새 항아리를 맨 앞에. 넘치면 가장 오래된 것부터 빠진다. */
export function addPot(pots, pot) {
  return [pot, ...pots.filter((p) => p.id !== pot.id)].slice(0, MAX_POTS);
}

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
