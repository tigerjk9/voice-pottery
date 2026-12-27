// 목소리 항아리 화면 묶음: 돌림판 · 진열장 · 굽기
import { calibrateFloor, loudness, pitchNorm, noteName, levelWord } from './analysis.js';
import { Shaper } from './shaper.js';
import { potProfile, potStats, densityWord } from './geometry.js';
import { buildSolid, writeBinarySTL } from './stl.js';
import { makePot, potRows, nextName, MODES, GLAZES, glazeById, fileSafe } from './pot.js';
import { loadPots, commitPots, addPot, removePot, updatePot, loadPrefs, savePrefs, saveDraft, loadDrafts, KEY, MAX_POTS } from './store.js';
import { ringPlan, playRing } from './ring.js';
import { MicSource, micErrorText, micFixText } from './mic.js';
import { KeySource, KEYS, STRENGTHS, keyFor } from './keys.js';
import { Sfx } from './sfx.js';
import { Wheel, ThumbCamera } from './wheel.js';
import { compareSentences, drawCompare } from './compare.js';
import { GOALS, goalName, cleanPredict, moldOutline, predictSentences } from './predict.js';

const $ = (id) => document.getElementById(id);
const CALIB_SEC = 3;
const SIZES = [40, 60, 80, 100, 120];
const WALLS = [1.2, 1.6, 2.0, 2.4];
const AWAKE_MS = 6000;     // 손대지 않으면 이만큼 뒤에 돌림판이 멎고 그리기도 멈춘다
const TAB = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`; // 이 화면의 빚던 항아리 열쇠
const disk = (() => { try { return window.localStorage; } catch { return null; } })();

const S = {
  view: 'wheel',
  mode: null,              // 'mic' | 'keys'
  phase: 'intro',          // intro · predicting(예측 고르는 중) · asking(마이크 허락 기다림) · calibrating · ready
  ask: 0,                  // 마이크를 연 번호: 늦게 온 허락을 가려낸다
  made: { mic: 0, keys: 0 }, // 지금 항아리를 무엇으로 몇 줄 빚었나
  predict: null,           // 이번 항아리의 예측 { goal, w, d }
  mold: null,              // 돌림판에 겹쳐 그리는 점선 { predict, count, lines }
  prev: null, stale: null, // 다시 빚기 전 항아리(되돌리기), 다음에 열 때 내밀지 않을 그 항아리
  offer: null,             // 첫 화면에서 이어 하라고 내미는, 지난번에 빚던 항아리
  unsaved: [],             // 저장이 안 되어 이 화면에만 있는 항아리
  awake: 0,
  cal: null,
  calDbs: [],
  calT: 0,
  shaper: new Shaper(),
  currentGlaze: 'clay',
  savedId: null,           // 지금 돌림판의 항아리를 진열장에 놓았으면 그 id
  pots: [],
  prefs: { muted: false },
  selected: [],
  kilnId: null,            // 'current' 또는 항아리 id
  ctx: null, sfx: null, mic: null,
  keys: new KeySource(),
  frame: null,
  override: null,          // 시험용: { frame, until }
  dirty: true,
  thumbs: new Map(),
  size: 60, wall: 1.6,
  lastMsg: '',
  wasSurprised: false,
};

let wheel = null;
let thumbCam = null;
const reduceMQ = window.matchMedia('(prefers-reduced-motion: reduce)');

// ---------- 소리 장치 ----------
function ensureAudio() {
  if (!S.ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    S.ctx = new AC();
    S.sfx = new Sfx(S.ctx);
    S.sfx.setMuted(S.prefs.muted);
  }
  if (S.ctx.state === 'suspended') S.ctx.resume().catch(() => {});
  return S.ctx;
}

// ---------- 화면 전환 ----------
const TABS = ['wheel', 'shelf', 'kiln'];
function showView(v, focusTab = false) {
  wake();
  // 돌림판을 떠나면 빚기를 멈춘다(다른 화면을 보는 동안 몰래 자라지 않게)
  if (v !== 'wheel' && S.shaper.state === 'shaping' && S.shaper.started) S.shaper.pause();
  if (v !== 'wheel' && S.phase === 'calibrating') { S.phase = 'ready'; S.cal = null; $('calib').hidden = true; }
  S.view = v;
  for (const t of TABS) {
    const tab = $(`tab-${t}`), panel = $(`view-${t}`);
    const on = t === v;
    tab.setAttribute('aria-selected', String(on));
    tab.tabIndex = on ? 0 : -1;
    panel.hidden = !on;
    if (on && focusTab) tab.focus();
  }
  const canvas = $('wheel-canvas');
  if (v === 'kiln') {
    $('kiln-stage').prepend(canvas);
    fitMold();
    fillKilnSelect();
    showKilnPot();
  } else if (v === 'wheel') {
    $('wheel-stage').prepend(canvas);
    S.dirty = true;
    fitMold();
    wheel.setGlaze(S.currentGlaze, false);
    if (S.phase === 'ready' && S.mode && !S.shaper.started) S.shaper.start();
  } else if (v === 'shelf') {
    renderShelf();
  }
  if (v === 'wheel' && S.mode === 'keys') S.keys.releaseAll();
  syncMic();
  updateControls();
  introShift();
}

function wireTabs() {
  for (const t of TABS) $(`tab-${t}`).addEventListener('click', () => showView(t));
  $('main').previousElementSibling.querySelector('.tabs').addEventListener('keydown', (e) => {
    const i = TABS.indexOf(S.view);
    let j = null;
    if (e.key === 'ArrowRight') j = (i + 1) % TABS.length;
    if (e.key === 'ArrowLeft') j = (i + TABS.length - 1) % TABS.length;
    if (e.key === 'Home') j = 0;
    if (e.key === 'End') j = TABS.length - 1;
    if (j !== null) { e.preventDefault(); showView(TABS[j], true); }
  });
}

// ---------- 바늘 두 개 ----------
function gaugeSvg(kind) {
  // 반원 눈금판: 왼쪽(작게/낮게) → 오른쪽(크게/높게). 세기 눈금판의 끝은 '너무 큼' 구역.
  const ticks = [];
  for (let k = 0; k <= 10; k++) {
    const a = Math.PI * (1 - k / 10);
    const r1 = 78, r2 = k % 5 ? 70 : 64;
    ticks.push(`<line x1="${100 + r1 * Math.cos(a)}" y1="${100 - r1 * Math.sin(a)}" x2="${100 + r2 * Math.cos(a)}" y2="${100 - r2 * Math.sin(a)}"/>`);
  }
  const arc = (from, to, r) => {
    const a0 = Math.PI * (1 - from), a1 = Math.PI * (1 - to);
    return `M ${100 + r * Math.cos(a0)} ${100 - r * Math.sin(a0)} A ${r} ${r} 0 0 1 ${100 + r * Math.cos(a1)} ${100 - r * Math.sin(a1)}`;
  };
  const zone = kind === 'loud' ? `<path class="g-zone" d="${arc(0.9, 1, 86)}"/>` : '';
  return `<svg viewBox="0 0 200 112" aria-hidden="true">
    <path class="g-track" d="${arc(0, 1, 86)}"/>${zone}
    <g class="g-ticks">${ticks.join('')}</g>
    <g class="g-needle" style="transform: rotate(-90deg)"><line x1="100" y1="100" x2="100" y2="30"/><circle cx="100" cy="100" r="7"/></g>
  </svg>`;
}
function setNeedle(kind, v) {
  const g = document.querySelector(`[data-gauge="${kind}"] .g-needle`);
  if (g) g.style.transform = `rotate(${-90 + 180 * Math.max(0, Math.min(1.04, v))}deg)`;
}

// ---------- 안내 문구 ----------
function setMsg(text) {
  if (text === S.lastMsg) return;
  S.lastMsg = text;
  $('stage-msg').textContent = text;
  $('stage-msg').hidden = !text;
}

function stateMessage() {
  const sh = S.shaper;
  if (S.phase !== 'ready') return '';
  if (S.savedId && S.unsaved.length) return '이 기기에 저장하지 못했어요. 이 화면을 닫으면 항아리가 사라져요. 굽기에서 사진이나 STL로 받아 두세요.';
  if (S.micLost) return "마이크가 끊겼어요. 다시 연결하고 '이어 빚기'를 누르거나, 건반으로 바꿔서 빚어요.";
  if (sh.state === 'done') return S.savedId ? '진열장에 놓았어요. 항아리를 톡 치면 울려요.' : '다 빚었어요. 항아리를 톡 치면 빚을 때의 높낮이로 울려요.';
  if (sh.state === 'paused') return '멈췄어요. 항아리를 톡 쳐 보거나, 이어 빚기를 눌러요.';
  if (!sh.started) return S.mode === 'keys' ? '건반을 눌러 빚기 시작해요.' : "준비됐어요. 기기에 가까이 대고 '아' 하고 길게 소리를 내 보세요.";
  if (sh.waiting) return '조용해서 기다리고 있어요. 다시 소리를 내면 이어서 자라요.';
  return '빚는 중이에요. 소리를 멈추면 목이 잘록해져요.';
}

function updateControls() {
  const sh = S.shaper;
  const ready = S.phase === 'ready';
  const hasRows = sh.rows.length >= 2;
  $('pause').disabled = !ready || !(sh.state === 'paused' || (sh.state === 'shaping' && sh.started));
  $('pause').textContent = sh.state === 'paused' ? '이어 빚기' : '멈춤';
  $('finish').disabled = !ready || !hasRows || sh.state === 'done';
  $('redo').disabled = !ready || !sh.rows.length;
  $('recalib').disabled = !ready || S.mode !== 'mic' || sh.state === 'done';
  $('recalib').hidden = S.mode === 'keys';
  $('switch-mode').hidden = !S.mode || S.phase === 'predicting';
  $('undo-pot').hidden = !ready || !S.prev;
  $('new-predict').hidden = !ready || !(S.savedId || !sh.rows.length);
  $('asking').hidden = S.phase !== 'asking';
  $('switch-mode').textContent = S.mode === 'mic' ? '건반으로 바꾸기' : '마이크로 바꾸기';
  $('tap-btn').hidden = !hasRows;
  const naming = sh.state === 'done' && hasRows && !S.savedId;
  if (naming && $('save-form').hidden) showPredictResult();
  $('save-form').hidden = !naming;
  const keys = S.mode === 'keys' && S.phase !== 'predicting';
  $('keys').hidden = !keys;
  document.body.classList.toggle('mode-keys', keys);
  document.body.classList.toggle('is-naming', naming); // 이름 적는 동안 바늘과 건반은 접어 둔다
  $('goal-line').hidden = !S.predict || !ready;
  $('mode-line').textContent = modeLine();
  // index.html의 새 판 스크립트가 본다: busy면 다시 읽지 않고 기다리고, ready(예측했거나 막 빚으려는 참)면 손댄 지 10분까지만 기다린다
  document.documentElement.dataset.work = (sh.rows.length && !S.savedId) || S.unsaved.length ? 'busy' : S.phase === 'intro' || (ready && S.savedId) ? 'free' : 'ready';
  const st = potStats(sh.rows);
  $('wheel-canvas').setAttribute('aria-label', hasRows
    ? `돌림판 위 항아리: ${st.seconds.toFixed(1)}초 동안 자람, 가장 넓은 지름 ${st.maxWidth.toFixed(2)}, ${densityWord(st.density)}`
    : '돌림판 위의 흙덩이');
}

function modeLine() {
  if (S.mode === 'mic' && !S.mic && S.phase === 'ready') return '마이크는 꺼 두었어요. 빚을 때만 켜요';
  if (S.mode === 'mic' && S.cal) return `마이크로 빚는 중 · 바닥 소리 ${Math.round(S.cal.floorDb)}dB${S.cal.noisy ? ' (조금 시끄러워요)' : ''}`;
  if (S.mode === 'mic') return '마이크로 빚기';
  if (S.mode === 'keys') return '건반 연습 모드 · 마이크를 쓰지 않아요';
  return '아직 시작하지 않았어요';
}

// ---------- 시작 ----------
/** 안내 카드가 왼쪽에 떠 있는 넓은 화면에서는 흙덩이와 점선을 카드 오른쪽 빈자리 가운데에 다 보이게 놓는다. */
function introShift() {
  const card = $(S.phase === 'predicting' ? 'predict-card' : 'intro'), stage = $('wheel-stage').clientWidth;
  const beside = S.view === 'wheel' && document.body.classList.contains('is-intro') && getComputedStyle(card).position === 'absolute';
  const left = beside ? (card.offsetLeft + card.offsetWidth) / stage : 0;
  wheel.setShift(left / 2, 1 - left);
}

function hideIntro() {
  $('intro').hidden = true;
  $('predict-card').hidden = true;
  document.body.classList.remove('is-intro');
  wheel.setShift(0);
  S.dirty = true;
  wake();
}

/** 마이크로 빚기: 허락을 기다리는 동안에도 건반으로 갈 수 있다. 바닥 소리를 이미 쟀으면 다시 재지 않는다. */
async function startMic() {
  ensureAudio();
  takeOffer();
  hideIntro();
  S.keys.releaseAll();
  S.mode = 'mic'; S.micLost = false;
  if (S.shaper.state === 'done') { S.phase = 'ready'; updateControls(); return; } // 빚을 때 켠다
  S.phase = 'asking';
  setMsg(''); updateControls();
  const ask = ++S.ask;
  const m = new MicSource(S.ctx);
  try {
    await m.start();
  } catch (err) {
    m.stop();
    if (ask === S.ask) startKeys(`${micErrorText(err)} 건반 연습 모드로 바꿨어요. ${micFixText(err)}`);
    return;
  }
  if (ask !== S.ask) { m.stop(); return; } // 기다리다 건반으로 갔다
  S.mic = m;
  m.onended = () => { closeMic(); S.shaper.pause(); S.micLost = true; S.phase = 'ready'; $('calib').hidden = true; updateControls(); };
  S.sfx?.setListening(true);
  S.phase = 'ready';
  if (S.view === 'wheel') {
    if (!S.cal) startCalibration();
    else if (!S.shaper.started) S.shaper.start();
  }
  syncMic();
  updateControls();
}

function closeMic() {
  S.mic?.stop(); S.mic = null;
  S.sfx?.setListening(false);
}

/** 마이크는 빚는 동안에만 켠다: 다 빚었거나 다른 화면으로 가면 끄고, 이어 빚으면 다시 연다. */
function syncMic() {
  if (S.mode !== 'mic' || S.phase !== 'ready') return;
  const st = S.shaper.state;
  if (S.view === 'wheel' && st === 'shaping') { if (!S.mic) startMic(); }
  else closeMic();
}

function startKeys(note) {
  ensureAudio();
  takeOffer();
  hideIntro();
  S.ask++; closeMic();
  S.mode = 'keys';
  S.cal = null;
  S.micLost = false;
  S.phase = 'ready';
  $('calib').hidden = true;
  if (!S.shaper.started) S.shaper.start();
  updateControls();
  if (note) say(note, 9000);
  $('keys-row').querySelector('button')?.focus({ preventScroll: true });
}

/** 잠깐 보여 주는 안내. 시간이 지나면 지금 상태 문구로 돌아간다. */
function say(text, ms = 4000) {
  S.lastMsg = ''; setMsg(text);
  S.noteUntil = performance.now() + ms;
}

function startCalibration() {
  const sh = S.shaper;
  S.resumeAfterCal = sh.state === 'shaping' && sh.started;
  sh.pause();
  S.phase = 'calibrating';
  S.calDbs = [];
  S.calT = 0;
  $('calib').hidden = false;
  $('calib-num').textContent = String(CALIB_SEC);
  setMsg('');
  updateControls();
}

function endCalibration() {
  S.cal = calibrateFloor(S.calDbs);
  S.phase = 'ready';
  $('calib').hidden = true;
  const sh = S.shaper;
  if (!sh.started || S.resumeAfterCal) sh.start();
  if (S.cal.noisy) say('주변이 조금 시끄러워요. 기기에 가까이 대고 소리를 내요.');
  syncMic();
  updateControls();
}

// ---------- 빚기 버튼 ----------
function togglePause() {
  const sh = S.shaper;
  if (sh.state === 'shaping') sh.pause(); else if (sh.state === 'paused') sh.start();
  S.micLost = false;
  S.dirty = true;
  syncMic(); updateControls(); keepDraft();
}
/** 다 빚음. 단추로 끝냈을 때만 이름 칸으로 초점을 옮긴다(16초가 차서 끝나면 치던 자판이 이름 칸에 들어가지 않게). */
function finish(byHand = true) {
  S.shaper.finish();
  S.keys.releaseAll();
  S.dirty = true;
  syncMic(); updateControls(); keepDraft();
  if (byHand) $(S.predict ? 'pot-why' : 'pot-name').focus({ preventScroll: true });
}

/** 돌림판의 항아리를 그대로 담은 것. 진열장에 저장했거나 아직 줄이 없으면 null. */
function snapshot() {
  const sh = S.shaper;
  if (sh.rows.length < 2 || (S.savedId && !S.unsaved.some((p) => p.id === S.savedId))) return null;
  const why = $('pot-why').value;
  return { done: sh.state === 'done', name: $('pot-name').value, how: $('pot-how').value, why, pot: makePot({ rows: sh.rows, mode: madeBy(), glaze: S.currentGlaze, predict: S.predict, why, over: sh.over }) };
}
function madeBy() { return S.made.mic && S.made.keys ? 'mix' : S.made.keys ? 'keys' : 'mic'; }
/** 다시 빚기로 버린 항아리(prev)는, 그 뒤에 빚은 것을 진열장에 놓았으면(stale) 다음에 열 때 내밀지 않는다. */
function keepDraft() { const cur = snapshot(); saveDraft(disk, TAB, cur, cur || S.prev !== S.stale ? S.prev : null); }

function restore(snap) {
  const n = snap.pot.r.length;
  S.shaper.load(potRows(snap.pot), snap.done, snap.pot.over);
  S.made = { mic: snap.pot.mode === 'keys' ? 0 : n, keys: snap.pot.mode === 'mic' ? 0 : n };
  S.savedId = null;
  S.currentGlaze = snap.pot.glaze;
  S.predict = snap.pot.predict ?? null;
  for (const k of ['name', 'how', 'why']) $(`pot-${k}`).value = snap[k];
  wheel.setGlaze(S.currentGlaze, false);
  setMold(S.predict);
  $('save-form').hidden = true; // 견준 글을 이 항아리 것으로 다시 쓰게
  S.dirty = true;
  syncMic(); updateControls(); keepDraft();
}

/** 흙덩이부터 새로. 저장하지 않은 항아리는 '앞 항아리 되돌리기'에 남긴다. */
function freshPot(predict = null) {
  S.prev = snapshot() ?? S.prev;
  S.shaper.reset();
  S.made = { mic: 0, keys: 0 };
  S.savedId = null; S.micLost = false; S.predict = predict;
  setMold(predict);
  S.currentGlaze = 'clay';
  wheel.setGlaze('clay', false);
  if (S.phase === 'ready') S.shaper.start();
  $('save-form').reset();
  $('full-ask').hidden = true;
  S.dirty = true;
  syncMic(); updateControls(); keepDraft();
}
function undoPot() { const back = S.prev; S.prev = snapshot(); restore(back); }

/** 지난번에 빚던 항아리: 이어 하지 않고 새로 시작하면 되돌리기 자리에 둔다. */
function takeOffer() {
  const d = S.offer;
  if (!d) return;
  S.offer = null; $('resume').hidden = true;
  if (d.resume) S.prev = d.prev; else S.prev = d.cur;
  if (saveDraft(disk, TAB, d.resume ? d.cur : null, S.prev)) saveDraft(disk, d.tab, null);
}
function showOffer() {
  let mine = '';
  try { mine = sessionStorage.getItem('vp.tab') ?? ''; sessionStorage.setItem('vp.tab', TAB); } catch { /* 저장이 막힌 기기 */ }
  S.offer = loadDrafts(disk, mine)[0] ?? null;
  $('resume').hidden = !S.offer;
  if (S.offer) $('resume-text').textContent = `빚던 항아리가 남아 있어요(${(S.offer.cur.pot.r.length / 10).toFixed(1)}초 빚음). 이어 할까요?`;
}
function resumeOffer() {
  const { cur } = S.offer;
  S.offer.resume = true;
  if (cur.pot.mode === 'mic') { takeOffer(); hideIntro(); S.mode = 'mic'; S.phase = 'ready'; } else startKeys();
  restore(cur);
}

// ---------- 예측 ----------
function openPredict() {
  S.back = S.phase; S.phase = 'predicting';
  if (S.savedId) freshPot();
  S.shaper.reset(); closeMic();
  $('intro').hidden = true; $('predict-card').hidden = false;
  document.body.classList.add('is-intro');
  S.touched = new Set(); previewPredict(); introShift(); updateControls();
  $('predict-title').focus({ preventScroll: true });
}
function readPredict() {
  return cleanPredict({ goal: document.querySelector('input[name=goal]:checked').value, w: Number($('predict-w').value), d: Number($('predict-d').value) });
}
function previewPredict() {
  const p = readPredict();
  $('predict-w').setAttribute('aria-valuetext', `지름 ${p.w.toFixed(1)}`);
  $('predict-d').setAttribute('aria-valuetext', densityWord(p.d));
  setMold(p);
}
function closePredict(start) {
  if (start && S.touched.size < 2) {
    $('predict-hint').textContent = '아직 움직이지 않은 막대가 있어요. 배 넓이와 무늬를 모두 정한 다음 빚어요.';
    $(S.touched.has('predict-w') ? 'predict-d' : 'predict-w').focus();
    return;
  }
  S.predict = start ? readPredict() : null;
  setMold(S.predict);
  if (start) { S.phase = S.back; start(); return; }
  $('predict-card').hidden = true;
  S.phase = S.back;
  if (S.phase === 'intro') { $('intro').hidden = false; $('start-predict').focus(); } else { hideIntro(); S.shaper.start(); syncMic(); }
  introShift(); updateControls();
}
/** 예측 점선을 정한다(null이면 없앤다). 항아리와 점선이 함께 화면에 들어오게 카메라도 맞춘다. */
function setMold(p, count = 0) {
  const lines = p && moldOutline(p, count);
  S.mold = p && { predict: p, count, lines };
  fitMold();
  $('mold').hidden = !p;
  if (p) $('goal-line').textContent = `도전: ${goalName(p.goal)} · 점선은 내 예측`;
}
/** 점선까지 담는 카메라는 돌림판에서만: 굽기의 항아리는 제 크기대로 꽉 차게 보인다. */
function fitMold() { wheel.setMinExtent(S.mold && S.view === 'wheel' ? { h: S.mold.lines[0].at(-1).y, w: S.mold.predict.w } : null); }
function drawMold() {
  if (!S.mold || S.view !== 'wheel') return;
  const c = $('mold'), { w, h } = wheel.size, dpr = Math.min(2, window.devicePixelRatio || 1);
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
  c.style.top = `${$('wheel-canvas').offsetTop}px`; c.style.height = `${h}px`;
  const g = c.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  g.lineJoin = 'round';
  const thick = Math.max(2.5, h / 220);
  for (const [color, width] of [['rgba(20,12,7,0.75)', thick * 2], ['#fff3df', thick]]) {
    g.strokeStyle = color; g.lineWidth = width; g.setLineDash([thick * 3.2, thick * 2]);
    for (const line of S.mold.lines) {
      g.beginPath();
      for (const p of line) { const q = wheel.project(p.x, p.y); g.lineTo(q.x, q.y); }
      g.stroke();
    }
  }
}
function fillSays(ul, lines) {
  ul.textContent = '';
  for (const s of lines) { const li = document.createElement('li'); li.textContent = s; ul.appendChild(li); }
}
function showPredictResult() {
  $('predict-result').hidden = !S.predict;
  if (S.predict) fillSays($('predict-says'), [`도전: ${goalName(S.predict.goal)}`, ...predictSentences(S.predict, S.shaper.rows, S.shaper.over)]);
}

/** 진열장을 고치는 길은 여기 하나: 다른 탭이 저장한 것을 다시 읽어 그 위에 고친다. */
function commit(change) {
  const r = commitPots(disk, change, S.unsaved);
  S.pots = r.pots; S.unsaved = r.unsaved;
  updateShelfCount();
  if (r.ok) keepDraft();
  return r.ok;
}

function savePot(e, dropId = null) {
  e?.preventDefault();
  const pots = [...S.unsaved, ...loadPots(disk)];
  if (pots.length >= MAX_POTS && !dropId) { // 말없이 지우지 않고 먼저 묻는다
    const old = pots.at(-1);
    $('full-text').textContent = `진열장에 항아리 ${pots.length}개가 꽉 찼어요. 가장 오래된 '${old.name}'을(를) 지우고 놓을까요?`;
    $('full-yes').textContent = '오래된 것 지우고 놓기';
    $('full-yes').onclick = () => savePot(null, old.id);
    $('full-ask').hidden = false;
    $('full-no').focus();
    return;
  }
  const pot = makePot({ rows: S.shaper.rows, mode: madeBy(), name: $('pot-name').value.trim() || nextName(pots), how: $('pot-how').value, glaze: S.currentGlaze, predict: S.predict, why: $('pot-why').value, over: S.shaper.over });
  const ok = commit((all) => addPot(all.filter((p) => p.id !== dropId), pot));
  S.savedId = pot.id;
  $('full-ask').hidden = true;
  S.noteUntil = 0; updateControls();
  if (!ok) return; // 상태 문구가 저장하지 못했다고 계속 알린다. 빚던 기록도 남겨 둔다
  $('save-form').reset();
  S.stale = S.prev; keepDraft();
  say(`'${pot.name}'을(를) 진열장에 놓았어요.`);
}

// ---------- 두드리기 ----------
function displayedRows() {
  if (S.view === 'kiln') {
    if (S.kilnId === 'current') return S.shaper.rows;
    const p = S.pots.find((x) => x.id === S.kilnId);
    return p ? potRows(p) : [];
  }
  return S.shaper.rows;
}

function ring(rows = displayedRows()) {
  if (rows.length < 2) return;
  const ctx = ensureAudio();
  if (!ctx) return;
  // 마이크로 빚는 중이면 먼저 멈춘다(울림이 다시 마이크로 들어가 항아리를 키우지 않게)
  if (S.mode === 'mic' && S.shaper.state === 'shaping') { S.shaper.pause(); syncMic(); updateControls(); }
  const plan = ringPlan(rows);
  playRing(ctx, S.sfx.out, plan);
  wheel.wobble();
  S.lastRing = { at: performance.now(), points: plan.points.length, duration: plan.duration, fallback: plan.fallback };
  if (S.view === 'wheel') {
    say(plan.fallback ? '음 높이가 잡히지 않아 항아리 크기로 정한 한 음으로 울려요.' : '빚을 때의 높낮이를 따라 울려요.', plan.duration * 1000 + 800);
  }
}

function wireCanvasTap() {
  const canvas = $('wheel-canvas');
  canvas.addEventListener('pointerdown', (e) => {
    if (displayedRows().length >= 2 && wheel.hit(e.clientX, e.clientY)) ring();
  });
  $('tap-btn').addEventListener('click', () => ring());
}

// ---------- 건반 ----------
function buildKeys() {
  const row = $('keys-row');
  for (const k of KEYS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'key';
    b.dataset.id = k.id;
    b.innerHTML = `<span class="key-fill" aria-hidden="true"></span><span class="key-label">${k.label.replace(' ', '<br>')}</span><kbd>${k.key.toUpperCase()}</kbd>`;
    b.setAttribute('aria-label', `${k.label} 건반(${Math.round(k.freq)}Hz), 자판 ${k.key.toUpperCase()}`);
    const down = (e) => { e.preventDefault(); pressKey(k.id); try { b.setPointerCapture?.(e.pointerId); } catch { /* */ } };
    const up = () => releaseKey(k.id);
    b.addEventListener('pointerdown', down);
    b.addEventListener('pointerup', up);
    b.addEventListener('pointercancel', up);
    b.addEventListener('lostpointercapture', up);
    b.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) { e.preventDefault(); pressKey(k.id); } });
    b.addEventListener('keyup', (e) => { if (e.key === 'Enter' || e.key === ' ') releaseKey(k.id); });
    row.appendChild(b);
  }
  for (const s of STRENGTHS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.strength = s.id;
    b.textContent = s.label;
    b.addEventListener('click', () => pickStrength(s.id));
    $('strengths').appendChild(b);
  }
  pickStrength('mid');
  window.addEventListener('keydown', (e) => {
    if (S.mode !== 'keys' || S.view !== 'wheel' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return;
    const k = keyFor(e);
    if (k) { e.preventDefault(); pressKey(k.id); }
  });
  window.addEventListener('keyup', (e) => {
    const k = keyFor(e);
    if (k) releaseKey(k.id);
  });
  window.addEventListener('blur', () => { S.keys.releaseAll(); syncKeyLook(); });
}
function pickStrength(id) {
  S.keys.setStrength(id);
  for (const b of $('strengths').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.strength === id));
  $('keys').style.setProperty('--fill', `${S.keys.strength.level * 100}%`);
}
function pressKey(id) {
  if (S.mode !== 'keys' || S.phase !== 'ready') return;
  ensureAudio();
  const sh = S.shaper;
  if (sh.state === 'paused') sh.start();
  S.keys.press(id);
  syncKeyLook();
}
function releaseKey(id) { S.keys.release(id); syncKeyLook(); }
function syncKeyLook() {
  const held = new Set(S.keys.held.map((k) => k.id));
  for (const b of $('keys-row').children) b.classList.toggle('down', held.has(b.dataset.id));
}

// ---------- 진열장 ----------
function updateShelfCount() { $('shelf-count').textContent = String(S.pots.length); }

function shelfScale() {
  let h = 0.6, w = 1.0;
  for (const p of S.pots) {
    const st = potStats(potRows(p));
    h = Math.max(h, st.height + 0.06);
    w = Math.max(w, st.maxWidth + 0.08);
  }
  const up = (x) => Math.ceil(x * 4) / 4; // 눈금을 띄엄띄엄 올려, 하나 놓을 때마다 모든 그림을 다시 찍지 않게
  return { h: up(h), w: up(w) };
}

function thumbFor(pot, ref) {
  const key = `${pot.id}|${pot.glaze}|${ref.h.toFixed(3)}|${ref.w.toFixed(3)}`;
  if (S.thumbs.has(key)) return S.thumbs.get(key);
  let url = '';
  try {
    thumbCam ??= new ThumbCamera(280, 320);
    url = thumbCam.shoot(potProfile(potRows(pot)), pot.glaze, ref);
  } catch { /* 3D를 못 그리는 기기: 그림 없이 글만 */ }
  for (const k of S.thumbs.keys()) if (k.startsWith(`${pot.id}|`)) S.thumbs.delete(k); // 옛 눈금의 그림은 버린다
  S.thumbs.set(key, url);
  return url;
}

function renderShelf() {
  const list = $('shelf-list');
  const at = document.activeElement?.closest?.('.pot-card') ? [document.activeElement.closest('.pot-card').dataset.id, document.activeElement.className.split(' ').pop()] : null;
  list.textContent = '';
  $('shelf-warn').hidden = !S.unsaved.length;
  $('shelf-warn').textContent = `이 기기에 저장하지 못한 항아리가 ${S.unsaved.length}개 있어요. 이 화면을 닫으면 사라져요. 다른 항아리를 지워 자리를 만들면 함께 저장돼요.`;
  $('shelf-empty').hidden = S.pots.length > 0;
  S.selected = S.selected.filter((id) => S.pots.some((p) => p.id === id));
  const ref = shelfScale();
  for (const pot of S.pots) {
    const st = potStats(potRows(pot));
    const li = document.createElement('li');
    li.className = 'pot-card';
    li.dataset.id = pot.id;
    const sel = S.selected.indexOf(pot.id);
    if (sel >= 0) li.classList.add(sel === 0 ? 'pick-a' : 'pick-b');
    const img = document.createElement('img');
    img.alt = `${pot.name} 항아리 그림`;
    img.width = 280; img.height = 320;
    img.className = 'thumb';
    img.src = thumbFor(pot, ref);
    img.addEventListener('click', () => ring(potRows(pot)));
    const h = document.createElement('h3'); h.textContent = pot.name;
    const how = document.createElement('p'); how.className = 'how';
    how.textContent = pot.how ? `“${pot.how}”` : '무슨 소리로 빚었는지 적지 않았어요';
    const meta = document.createElement('p'); meta.className = 'meta';
    meta.textContent = `${st.seconds.toFixed(1)}초 · 배 지름 ${st.maxWidth.toFixed(2)} · ${densityWord(st.density)} · ${glazeById(pot.glaze).name} · ${MODES[pot.mode]}`;
    const acts = document.createElement('div'); acts.className = 'card-acts';
    const mk = (label, cls, fn) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; if (cls) b.className = cls; b.addEventListener('click', fn); acts.appendChild(b); return b; };
    mk('두드리기', 'ring-btn', () => ring(potRows(pot)));
    mk('굽기', 'kiln-btn', () => { S.kilnId = pot.id; showView('kiln'); });
    const pick = mk(sel >= 0 ? '겹쳐 보기 고름' : '겹쳐 보기', 'pick-btn', () => togglePick(pot.id));
    pick.setAttribute('aria-pressed', String(sel >= 0));
    const del = mk('지우기', 'ghost del-btn', () => {
      if (del.dataset.armed) { commit((pots) => removePot(pots, pot.id)); syncSaved(); renderShelf(); return; }
      del.dataset.armed = '1'; del.textContent = '정말 지울까요?';
      setTimeout(() => { if (del.isConnected) { delete del.dataset.armed; del.textContent = '지우기'; } }, 4000);
    });
    li.append(img, h, how, meta);
    if (pot.predict) {
      const d = document.createElement('details'); d.className = 'pred';
      const s = document.createElement('summary'); s.textContent = '예측과 까닭';
      const ul = document.createElement('ul');
      fillSays(ul, [`도전: ${goalName(pot.predict.goal)}`, ...predictSentences(pot.predict, potRows(pot), pot.over), `왜 그렇게 되었을까: ${pot.why || '적지 않았어요'}`]);
      d.append(s, ul); li.append(d);
    }
    li.append(acts);
    list.appendChild(li);
  }
  // 목록을 다시 만들어도 키보드 초점은 누르던 단추에 남긴다(지웠으면 진열장 탭으로)
  if (at) (list.querySelector(`[data-id="${at[0]}"] .${at[1]}`) ?? $('tab-shelf')).focus({ preventScroll: true });
  renderCompare();
}

/** 돌림판의 항아리를 진열장에서 지웠으면 다시 '저장하지 않은 항아리'로 본다. */
function syncSaved() { if (S.savedId && !S.pots.some((p) => p.id === S.savedId)) S.savedId = null; }

function togglePick(id) {
  const i = S.selected.indexOf(id);
  if (i >= 0) S.selected.splice(i, 1);
  else { S.selected.push(id); if (S.selected.length > 2) S.selected.shift(); }
  renderShelf();
  if (S.selected.length === 2) $('compare').scrollIntoView({ behavior: reduceMQ.matches ? 'auto' : 'smooth', block: 'nearest' });
}

function renderCompare() {
  const box = $('compare');
  const [a, b] = S.selected.map((id) => S.pots.find((p) => p.id === id));
  if (!a || !b) { box.hidden = true; return; }
  box.hidden = false;
  const ref = shelfScale();
  $('mini-a').src = thumbFor(a, ref);
  $('mini-b').src = thumbFor(b, ref);
  $('legend-a').textContent = `${a.name} (실선)`;
  $('legend-b').textContent = `${b.name} (점선)`;
  fillSays($('compare-says'), compareSentences(a, b));
  requestAnimationFrame(() => drawCompare($('compare-canvas'), a, b, { font: getComputedStyle(document.body).fontFamily }));
}

// ---------- 굽기 ----------
function buildKiln() {
  const gl = $('glaze-list');
  for (const g of GLAZES) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'glaze';
    b.dataset.id = g.id;
    b.setAttribute('aria-pressed', 'false');
    b.innerHTML = `<span class="chip" style="--chip:${g.color}" aria-hidden="true"></span><span class="g-title">${g.name}</span><span class="g-hint">${g.hint}</span>`;
    b.addEventListener('click', () => chooseGlaze(g.id));
    gl.appendChild(b);
  }
  const seg = (box, values, unit, key) => {
    for (const v of values) {
      const id = `${key}-${String(v).replace('.', '_')}`;
      const lab = document.createElement('label');
      lab.className = 'seg-opt';
      lab.innerHTML = `<input type="radio" name="${key}" id="${id}" value="${v}"${v === S[key] ? ' checked' : ''}><span>${key === 'wall' ? v.toFixed(1) : v}${unit}</span>`;
      lab.querySelector('input').addEventListener('change', () => { S[key] = v; updateStlInfo(); });
      box.appendChild(lab);
    }
  };
  seg($('size-set'), SIZES, 'mm', 'size');
  seg($('wall-set'), WALLS, 'mm', 'wall');
  $('kiln-pot').addEventListener('change', (e) => { S.kilnId = e.target.value; showKilnPot(); });
  $('kiln-ring').addEventListener('click', () => ring());
  $('png-btn').addEventListener('click', savePng);
  $('stl-btn').addEventListener('click', saveStl);
}

function kilnPot() {
  if (S.kilnId === 'current') {
    if (S.shaper.rows.length < 2) return null;
    return { id: 'current', name: '돌림판의 항아리', glaze: S.currentGlaze, rows: S.shaper.rows };
  }
  const p = S.pots.find((x) => x.id === S.kilnId);
  return p ? { id: p.id, name: p.name, glaze: p.glaze, rows: potRows(p) } : null;
}

function fillKilnSelect() {
  const sel = $('kiln-pot');
  sel.textContent = '';
  const opts = [];
  if (S.shaper.rows.length >= 2 && !S.savedId) opts.push(['current', '돌림판의 항아리(진열장에 아직 없음)']);
  for (const p of S.pots) opts.push([p.id, p.name]);
  for (const [v, t] of opts) { const o = document.createElement('option'); o.value = v; o.textContent = t; sel.appendChild(o); }
  if (S.kilnId === 'current' && S.savedId) S.kilnId = S.savedId;
  if (!opts.some(([v]) => v === S.kilnId)) S.kilnId = opts[0]?.[0] ?? null;
  if (S.kilnId) sel.value = S.kilnId;
  sel.disabled = !opts.length;
}

function showKilnPot() {
  const p = kilnPot();
  $('kiln-empty').hidden = !!p;
  for (const id of ['kiln-ring', 'png-btn', 'stl-btn']) $(id).disabled = !p || (id === 'png-btn' && S.no3d);
  for (const b of $('glaze-list').children) {
    b.disabled = !p;
    b.setAttribute('aria-pressed', String(!!p && b.dataset.id === p.glaze));
  }
  if (!p) { wheel.setProfile(potProfile([])); wheel.setGlaze('clay', false); $('stl-info').textContent = ''; return; }
  wheel.setProfile(potProfile(p.rows));
  wheel.setGlaze(p.glaze, false);
  updateStlInfo();
}

function chooseGlaze(id) {
  const p = kilnPot();
  if (!p) return;
  if (p.id === 'current') S.currentGlaze = id;
  else commit((pots) => updatePot(pots, p.id, { glaze: id }));
  if (p.id === S.savedId || p.id === 'current') S.currentGlaze = id;
  for (const b of $('glaze-list').children) b.setAttribute('aria-pressed', String(b.dataset.id === id));
  wheel.setGlaze(id, true);
  wake();
}

function stlFor(p) {
  return buildSolid(p.rows, { sizeMm: S.size, wallMm: S.wall, segments: 80, sub: 4 });
}

let infoTimer = 0;
function updateStlInfo() {
  clearTimeout(infoTimer);
  infoTimer = setTimeout(() => {
    const p = kilnPot();
    if (!p) return;
    const s = stlFor(p);
    const n = s.triangles.length / 3;
    const kb = Math.round((84 + 50 * n) / 1024);
    $('stl-info').textContent = `높이 ${s.heightMm.toFixed(0)}mm · 가장 넓은 지름 ${s.widthMm.toFixed(0)}mm · 가장 얇은 벽 ${Math.min(s.wallMm, s.minWallMm)}mm${s.wallMm < S.wall ? `(항아리가 가늘어서 고른 ${S.wall.toFixed(1)}mm보다 얇게 했어요)` : ''} · 바닥 ${s.bottomMm}mm · 삼각형 ${n.toLocaleString('ko-KR')}개(${kb.toLocaleString('ko-KR')}KB)`;
  }, 60);
}

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function today() {
  const d = new Date();
  return `${d.getFullYear()}. ${d.getMonth() + 1}. ${d.getDate()}.`;
}

function savePng() {
  const p = kilnPot();
  if (!p) return;
  const g = glazeById(S.view === 'kiln' ? (p.id === 'current' ? S.currentGlaze : p.glaze) : p.glaze);
  const c = wheel.photo({ title: p.name, detail: `${g.name} · 목소리 항아리 · ${today()}` });
  c.toBlob((blob) => { if (blob) download(blob, `${fileSafe(p.name)}-${g.name}.png`); }, 'image/png');
}

function saveStl() {
  const p = kilnPot();
  if (!p) return;
  const s = stlFor(p);
  const buf = writeBinarySTL(s, `voice-pottery ${S.size}mm wall ${S.wall}mm`);
  download(new Blob([buf], { type: 'model/stl' }), `${fileSafe(p.name)}-${S.size}mm.stl`);
}

// ---------- 매 장면 ----------
/** 손대거나 소리가 나면 돌림판이 깨어난다. 그대로 두면 멎고, 그리기도 멈춘다. */
function wake() { S.awake = performance.now() + AWAKE_MS; }

let lastT = 0;
let lastBuild = 0;
function loop(t) {
  const dt = Math.min(0.25, lastT ? (t - lastT) / 1000 : 1 / 60);
  lastT = t;
  readInput(t, dt);
  if (S.view === 'wheel') drawWheelView(t);
  if (S.view !== 'shelf') {
    if (S.frame.active) wake();
    wheel.setSpin(t > S.awake ? 'stop' : S.view === 'wheel' && S.shaper.state === 'shaping' ? 'fast' : 'slow');
    wheel.tick(dt);
  }
  requestAnimationFrame(loop);
}

function readInput(t, dt) {
  let frame = null;
  if (S.override && t >= S.override.until) S.override = null;
  if (!S.override && S.script?.length) {
    const [f, sec] = S.script.shift();
    S.override = { frame: blankFrame(f), until: t + sec * 1000 };
  }
  if (S.override) frame = S.override.frame;
  if (!frame && S.mode === 'mic' && S.mic) {
    const m = S.mic.read();
    if (m) {
      if (S.phase === 'calibrating') S.calDbs.push(m.db);
      const L = loudness(m.db, S.cal);
      frame = { ...L, db: m.db, freq: m.voiced ? m.freq : 0, voiced: m.voiced && L.active, confidence: m.confidence };
    }
  } else if (!frame && S.mode === 'keys') {
    frame = S.keys.read(t);
  }
  frame = frame || { level: 0, active: false, over: false, freq: 0, voiced: false, confidence: 0 };
  S.frame = frame;

  if (S.phase === 'calibrating') {
    S.calT += dt;
    const left = Math.max(0, CALIB_SEC - S.calT);
    const num = String(Math.ceil(left) || 1);
    if ($('calib-num').textContent !== num) $('calib-num').textContent = num;
    $('calib-bar').style.width = `${Math.min(100, (S.calT / CALIB_SEC) * 100)}%`;
    if (S.calT >= CALIB_SEC) endCalibration();
    return;
  }
  const sh = S.shaper;
  const before = sh.rows.length, beforeState = sh.state;
  // 다른 화면을 보거나 준비 중일 때는 자라지 않는다
  const ev = S.phase === 'ready' && S.view === 'wheel' ? sh.push(frame, dt) : {};
  if (sh.state === 'shaping' && sh.started) S.dirty = true;
  if (ev.row || sh.state !== beforeState || sh.rows.length !== before) updateControls();
  if (ev.row) S.made[S.mode === 'keys' ? 'keys' : 'mic']++;
  if (ev.done) finish(false);
  else if (ev.row && sh.rows.length % 10 === 0) keepDraft();

  // 놀란 흙
  const surprised = sh.surprised && S.phase === 'ready';
  if (surprised !== S.wasSurprised) {
    $('surprise').hidden = !surprised;
    if (surprised && S.mode === 'keys') S.sfx?.bump();
    S.wasSurprised = surprised;
  }
  // 소리
  if (S.sfx) {
    S.sfx.setSpinning(wheel.speed > 0);
    if (S.mode === 'keys') {
      S.sfx.key(frame.active ? frame.freq : 0, frame.level);
      S.sfx.push(sh.state === 'shaping' && frame.active && !frame.over ? frame.level : 0);
    }
  }
}

function drawWheelView(t) {
  const f = S.frame;
  const sh = S.shaper;
  setNeedle('loud', f.over ? 1.04 : f.level);
  setNeedle('pitch', f.voiced ? pitchNorm(f.freq) : 0);
  $('g-loud-read').textContent = f.over ? '너무 커요' : !f.active ? '조용해요' : levelWord(f.level);
  $('g-pitch-read').textContent = f.voiced && f.freq > 0 ? `${noteName(f.freq)} 근처 · ${Math.round(f.freq)}Hz` : '음 없음';
  document.querySelector('[data-gauge="pitch"]').classList.toggle('off', !f.voiced);
  document.querySelector('[data-gauge="loud"]').classList.toggle('over', !!f.over);
  if (!S.noteUntil || t > S.noteUntil) { S.noteUntil = 0; setMsg(stateMessage()); }

  // 그물은 1초에 30번까지만 다시 만든다
  if (S.dirty && t - lastBuild > 33) {
    lastBuild = t;
    S.dirty = false;
    if (S.mold && sh.rows.length > Math.max(45, S.mold.count)) setMold(S.mold.predict, sh.rows.length + 10);
    const live = sh.liveRow();
    wheel.setProfile(potProfile(sh.rows, { live }));
  }
}

// ---------- 시험 손잡이 ----------
function blankFrame(f) { return { level: 0, active: false, over: false, freq: 0, voiced: false, confidence: 0, ...f }; }
/** 자동 시험 중일 때만 참: 브라우저를 프로그램이 몰고 있거나(navigator.webdriver) 주소에 ?e2e가 붙었을 때 */
export function testHooksWanted(nav = globalThis.navigator, search = globalThis.location?.search ?? '') {
  return nav?.webdriver === true || new URLSearchParams(search).has('e2e');
}
function testHooks() {
  // 자동 시험(test/e2e.py)이 마이크·건반 대신 소리 숫자를 넣어 보는 손잡이. 화면에는 아무것도 바꾸지 않는다.
  // 보통 사용자 화면에는 내보내지 않는다.
  if (!testHooksWanted()) return;
  window.__vp = {
    S,
    /** 같은 소리 숫자를 seconds 동안 넣는다 */
    feed(frame, seconds) { S.script = []; S.override = { frame: blankFrame(frame), until: performance.now() + seconds * 1000 }; },
    /** [[frame, seconds], ...]를 차례로 넣는다 */
    play(steps) { S.override = null; S.script = steps.slice(); },
    busy: () => !!S.override || !!S.script?.length,
    spin: () => wheel.speed,
    extra: () => wheel.minExtent,
    rows: () => S.shaper.rows.length,
    state: () => S.shaper.state,
    ctxState: () => S.ctx?.state ?? null,
    lastRing: () => S.lastRing ?? null,
    stl: () => { const p = kilnPot(); if (!p) return null; const s = stlFor(p); return { tris: s.triangles.length / 3, heightMm: s.heightMm, widthMm: s.widthMm }; },
  };
}

// ---------- 처음 ----------
export function start() {
  S.prefs = loadPrefs(disk);
  S.pots = loadPots(disk);
  for (const el of document.querySelectorAll('.gauge-face')) el.innerHTML = gaugeSvg(el.dataset.gauge);
  try {
    wheel = new Wheel($('wheel-canvas'), { reducedMotion: reduceMQ.matches });
    wheel.onRender = drawMold;
  } catch { // WebGL이 없는 기기: 까닭과 고칠 길을 보이고, 진열장과 약속은 그대로 볼 수 있게
    S.no3d = true;
    wheel = new Proxy({}, { get: () => () => false, set: () => true });
    $('no-3d').hidden = false;
    for (const id of ['start-mic', 'start-keys', 'start-predict', 'resume-yes', 'resume-no']) $(id).disabled = true;
  }
  introShift();
  window.addEventListener('resize', introShift);
  reduceMQ.addEventListener?.('change', (e) => wheel.setReducedMotion(e.matches));
  wireTabs();
  buildKeys();
  buildKiln();
  wireCanvasTap();
  for (const g of GOALS) $('goal-set').insertAdjacentHTML('beforeend', `<label class="seg-opt"><input type="radio" name="goal" value="${g.id}"${g === GOALS[0] ? ' checked' : ''}><span>${g.name}</span></label>`);
  for (const id of ['predict-w', 'predict-d']) {
    const mark = () => { S.touched.add(id); previewPredict(); };
    for (const type of ['input', 'pointerup', 'keyup']) $(id).addEventListener(type, (e) => { if (e.key !== 'Tab') mark(); });
  }
  $('start-predict').hidden = false;
  showOffer();
  $('start-mic').addEventListener('click', startMic);
  $('start-keys').addEventListener('click', () => startKeys());
  $('pause').addEventListener('click', togglePause);
  $('finish').addEventListener('click', () => finish());
  $('redo').addEventListener('click', () => freshPot(S.savedId ? null : S.predict)); // 아직 놓지 않았으면 같은 예측으로 다시
  $('undo-pot').addEventListener('click', undoPot);
  $('start-predict').addEventListener('click', openPredict);
  $('new-predict').addEventListener('click', openPredict);
  $('predict-mic').addEventListener('click', () => closePredict(startMic));
  $('predict-keys').addEventListener('click', () => closePredict(startKeys));
  $('predict-back').addEventListener('click', () => closePredict(null));
  $('ask-keys').addEventListener('click', () => startKeys());
  $('resume-yes').addEventListener('click', resumeOffer);
  $('resume-no').addEventListener('click', (e) => {
    if (!e.target.dataset.armed) { e.target.dataset.armed = '1'; e.target.textContent = '정말 버릴까요?'; return; }
    saveDraft(disk, S.offer.tab, null);
    delete e.target.dataset.armed;
    e.target.textContent = '버리기';
    showOffer();
  });
  $('recalib').addEventListener('click', () => { ensureAudio(); S.cal = null; if (S.mic) startCalibration(); else startMic(); });
  $('switch-mode').addEventListener('click', () => (S.mode === 'mic' ? startKeys() : startMic()));
  $('save-form').addEventListener('submit', (e) => savePot(e));
  $('save-form').addEventListener('input', keepDraft);
  $('full-no').addEventListener('click', () => { $('full-ask').hidden = true; showView('shelf', true); });
  for (const type of ['pointerdown', 'keydown', 'resize']) window.addEventListener(type, wake, true);
  window.addEventListener('pagehide', keepDraft);
  document.addEventListener('visibilitychange', () => { if (document.hidden) keepDraft(); });
  window.addEventListener('beforeunload', (e) => { if (S.unsaved.length) e.preventDefault(); });
  window.addEventListener('storage', (e) => { // 다른 탭이 진열장을 고쳤다
    if (e.key && e.key !== KEY) return;
    S.pots = [...S.unsaved, ...loadPots(disk)];
    syncSaved();
    updateShelfCount();
    updateControls();
    if (S.view === 'shelf') renderShelf();
  });
  $('compare-clear').addEventListener('click', () => { S.selected = []; renderShelf(); });
  const mute = $('mute');
  const syncMute = () => { mute.setAttribute('aria-pressed', String(S.prefs.muted)); mute.textContent = S.prefs.muted ? '소리 켜기' : '소리 끄기'; };
  mute.addEventListener('click', () => { S.prefs.muted = !S.prefs.muted; savePrefs(disk, S.prefs); S.sfx?.setMuted(S.prefs.muted); syncMute(); });
  syncMute();
  window.addEventListener('resize', () => { if (S.view === 'shelf') renderCompare(); });
  updateShelfCount();
  updateControls();
  testHooks();
  wake();
  requestAnimationFrame(loop);
}
