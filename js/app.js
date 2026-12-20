// 목소리 항아리 화면 묶음: 돌림판 · 진열장 · 굽기
import { calibrateFloor, loudness, pitchNorm, noteName } from './analysis.js';
import { Shaper, ROW_RATE } from './shaper.js';
import { potProfile, potStats, densityWord } from './geometry.js';
import { buildSolid, writeBinarySTL } from './stl.js';
import { makePot, potRows, GLAZES, glazeById, fileSafe } from './pot.js';
import { loadPots, savePots, addPot, removePot, updatePot, loadPrefs, savePrefs } from './store.js';
import { ringPlan, playRing } from './ring.js';
import { MicSource, micErrorText } from './mic.js';
import { KeySource, KEYS } from './keys.js';
import { Sfx } from './sfx.js';
import { Wheel, ThumbCamera } from './wheel.js';
import { compareSentences, drawCompare } from './compare.js';

const $ = (id) => document.getElementById(id);
const CALIB_SEC = 3;
const SIZES = [40, 60, 80, 100, 120];
const WALLS = [1.2, 1.6, 2.0, 2.4];

const S = {
  view: 'wheel',
  mode: null,              // 'mic' | 'keys'
  phase: 'intro',          // intro · calibrating · ready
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
  // 돌림판을 떠나면 빚기를 멈춘다(다른 화면을 보는 동안 몰래 자라지 않게)
  if (v !== 'wheel' && S.shaper.state === 'shaping' && S.shaper.started) S.shaper.pause();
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
    fillKilnSelect();
    showKilnPot();
  } else if (v === 'wheel') {
    $('wheel-stage').prepend(canvas);
    S.dirty = true;
    wheel?.setGlaze(S.currentGlaze, false);
  } else if (v === 'shelf') {
    renderShelf();
  }
  if (v === 'wheel' && S.mode === 'keys') S.keys.releaseAll();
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
  $('pause').disabled = !ready || !(sh.state === 'shaping' || sh.state === 'paused') || !sh.started;
  $('pause').textContent = sh.state === 'paused' ? '이어 빚기' : '멈춤';
  $('finish').disabled = !ready || !hasRows || sh.state === 'done';
  $('redo').disabled = !ready || !sh.rows.length;
  $('recalib').disabled = S.mode !== 'mic' || S.phase === 'calibrating';
  $('recalib').hidden = S.mode === 'keys';
  $('switch-mode').hidden = !S.mode;
  $('switch-mode').textContent = S.mode === 'mic' ? '건반으로 바꾸기' : '마이크로 바꾸기';
  $('tap-btn').hidden = !hasRows;
  $('save-form').hidden = !(sh.state === 'done' && hasRows && !S.savedId);
  $('keys').hidden = S.mode !== 'keys';
  document.body.classList.toggle('mode-keys', S.mode === 'keys');
  const st = potStats(sh.rows);
  $('wheel-canvas').setAttribute('aria-label', hasRows
    ? `돌림판 위 항아리: ${st.seconds.toFixed(1)}초 동안 빚음, 가장 넓은 지름 ${st.maxWidth.toFixed(2)}, ${densityWord(st.density)}`
    : '돌림판 위의 흙덩이');
}

function modeLine() {
  if (S.mode === 'mic' && S.cal) return `마이크로 빚는 중 · 바닥 소리 ${Math.round(S.cal.floorDb)}dB${S.cal.noisy ? ' (조금 시끄러워요)' : ''}`;
  if (S.mode === 'mic') return '마이크로 빚기';
  if (S.mode === 'keys') return '건반 연습 모드 · 마이크를 쓰지 않아요';
  return '아직 시작하지 않았어요';
}

// ---------- 시작 ----------
/** 첫 화면 안내 카드가 떠 있는 넓은 화면에서는 흙덩이를 카드 옆(오른쪽)으로 비켜 보인다. */
function introShift() {
  wheel.setShift(S.view === 'wheel' && !$('intro').hidden && window.innerWidth > 980 ? 0.2 : 0);
}

function hideIntro() {
  $('intro').hidden = true;
  wheel.setShift(0);
}

async function startMic() {
  ensureAudio();
  hideIntro();
  S.keys.releaseAll();
  setMsg('마이크를 여는 중이에요. 허락을 물으면 "허용"을 눌러 주세요.');
  try {
    if (!S.mic) {
      const m = new MicSource(S.ctx);
      await m.start();
      S.mic = m;
    }
    S.mode = 'mic';
    S.sfx?.setListening(true);
    startCalibration();
  } catch (err) {
    S.mic = null;
    startKeys(`${micErrorText(err)} 건반 연습 모드로 바꿨어요. 건반으로도 똑같이 빚을 수 있어요.`);
  }
  $('mode-line').textContent = modeLine();
  updateControls();
}

function startKeys(note) {
  ensureAudio();
  hideIntro();
  if (S.mic) { S.mic.stop(); S.mic = null; }
  S.mode = 'keys';
  S.cal = null;
  S.sfx?.setListening(false);
  S.phase = 'ready';
  $('calib').hidden = true;
  if (S.shaper.state === 'idle' || S.shaper.state === 'paused') S.shaper.start();
  $('mode-line').textContent = modeLine();
  updateControls();
  if (note) { S.lastMsg = ''; setMsg(note); S.noteUntil = performance.now() + 6000; }
  $('keys-row').querySelector('button')?.focus({ preventScroll: true });
}

function startCalibration() {
  const sh = S.shaper;
  S.resumeAfterCal = sh.state === 'shaping';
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
  if (sh.state === 'idle' || (sh.state === 'paused' && (S.resumeAfterCal || !sh.started))) sh.start();
  $('mode-line').textContent = modeLine();
  if (S.cal.noisy) { S.lastMsg = ''; setMsg('주변이 조금 시끄러워요. 기기에 가까이 대고 소리를 내요.'); S.noteUntil = performance.now() + 4000; }
  updateControls();
}

// ---------- 빚기 버튼 ----------
function togglePause() {
  const sh = S.shaper;
  if (sh.state === 'shaping') sh.pause(); else if (sh.state === 'paused') sh.start();
  S.dirty = true;
  updateControls();
}
function finish() {
  S.shaper.finish();
  S.dirty = true;
  updateControls();
  $('pot-name').focus({ preventScroll: true });
}
function redo() {
  S.shaper.reset();
  S.savedId = null;
  S.currentGlaze = 'clay';
  wheel.setGlaze('clay', false);
  if (S.phase === 'ready') S.shaper.start();
  $('save-form').reset();
  S.dirty = true;
  updateControls();
}

function savePot(e) {
  e.preventDefault();
  const pot = makePot({ rows: S.shaper.rows, mode: S.mode, name: $('pot-name').value, how: $('pot-how').value, glaze: S.currentGlaze });
  S.pots = addPot(S.pots, pot);
  const ok = savePots(localStorage, S.pots);
  S.savedId = pot.id;
  $('save-form').reset();
  updateShelfCount();
  S.lastMsg = '';
  setMsg(ok ? `'${pot.name}'을(를) 진열장에 놓았어요.` : '이 기기에 저장할 수 없어요(저장 공간이 꽉 찼거나 막혀 있어요). 이번 화면에서만 볼 수 있어요.');
  S.noteUntil = performance.now() + 4000;
  updateControls();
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
  if (S.mode === 'mic' && S.shaper.state === 'shaping') { S.shaper.pause(); updateControls(); }
  const plan = ringPlan(rows);
  playRing(ctx, S.sfx.out, plan);
  wheel.wobble();
  S.lastRing = { at: performance.now(), points: plan.points.length, duration: plan.duration, fallback: plan.fallback };
  if (S.view === 'wheel') {
    S.lastMsg = '';
    setMsg(plan.fallback ? '음 높이가 잡히지 않아 항아리 크기로 정한 한 음으로 울려요.' : '빚을 때의 높낮이를 따라 울려요.');
    S.noteUntil = performance.now() + plan.duration * 1000 + 800;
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
    b.innerHTML = `<span class="key-fill" aria-hidden="true"></span><span class="key-label">${k.label}</span><kbd>${k.key.toUpperCase()}</kbd>`;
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
  window.addEventListener('keydown', (e) => {
    if (S.mode !== 'keys' || S.view !== 'wheel' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return;
    const k = KEYS.find((x) => x.key === e.key.toLowerCase());
    if (k) { e.preventDefault(); pressKey(k.id); }
  });
  window.addEventListener('keyup', (e) => {
    const k = KEYS.find((x) => x.key === e.key.toLowerCase());
    if (k) releaseKey(k.id);
  });
  window.addEventListener('blur', () => { S.keys.releaseAll(); syncKeyLook(); });
}
function pressKey(id) {
  if (S.mode !== 'keys') return;
  ensureAudio();
  const sh = S.shaper;
  if (sh.state === 'paused') sh.start();
  S.keys.press(id, performance.now());
  syncKeyLook();
}
function releaseKey(id) { S.keys.release(id); syncKeyLook(); }
function syncKeyLook() {
  const held = new Set(S.keys.held.map((h) => h.key.id));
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
  return { h, w };
}

function thumbFor(pot, ref) {
  const key = `${pot.id}|${pot.glaze}|${ref.h.toFixed(3)}|${ref.w.toFixed(3)}`;
  if (S.thumbs.has(key)) return S.thumbs.get(key);
  if (!thumbCam) thumbCam = new ThumbCamera(280, 320);
  const url = thumbCam.shoot(potProfile(potRows(pot)), pot.glaze, ref);
  S.thumbs.set(key, url);
  return url;
}

function renderShelf() {
  const list = $('shelf-list');
  list.textContent = '';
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
    meta.textContent = `${st.seconds.toFixed(1)}초 · 배 지름 ${st.maxWidth.toFixed(2)} · ${densityWord(st.density)} · ${glazeById(pot.glaze).name} · ${pot.mode === 'keys' ? '건반' : '마이크'}`;
    const acts = document.createElement('div'); acts.className = 'card-acts';
    const mk = (label, cls, fn) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; if (cls) b.className = cls; b.addEventListener('click', fn); acts.appendChild(b); return b; };
    mk('두드리기', 'ring-btn', () => ring(potRows(pot)));
    mk('굽기', 'kiln-btn', () => { S.kilnId = pot.id; showView('kiln'); });
    const pick = mk(sel >= 0 ? '겹쳐 보기 고름' : '겹쳐 보기', 'pick-btn', () => togglePick(pot.id));
    pick.setAttribute('aria-pressed', String(sel >= 0));
    const del = mk('지우기', 'ghost del-btn', () => {
      if (del.dataset.armed) { S.pots = removePot(S.pots, pot.id); savePots(localStorage, S.pots); if (S.savedId === pot.id) S.savedId = null; updateShelfCount(); renderShelf(); return; }
      del.dataset.armed = '1'; del.textContent = '정말 지울까요?';
      setTimeout(() => { if (del.isConnected) { delete del.dataset.armed; del.textContent = '지우기'; } }, 4000);
    });
    li.append(img, h, how, meta, acts);
    list.appendChild(li);
  }
  renderCompare();
}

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
  $('legend-a').textContent = `${a.name} (실선)`;
  $('legend-b').textContent = `${b.name} (점선)`;
  const says = $('compare-says');
  says.textContent = '';
  for (const s of compareSentences(a, b)) { const li = document.createElement('li'); li.textContent = s; says.appendChild(li); }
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
  for (const id of ['png-btn', 'stl-btn']) $(id).disabled = !p;
  for (const b of $('glaze-list').children) {
    b.disabled = !p;
    b.setAttribute('aria-pressed', String(!!p && b.dataset.id === p.glaze));
  }
  if (!p) { wheel.setProfile(potProfile([])); wheel.setGlaze('clay', false); $('stl-info').textContent = ''; return; }
  wheel.setProfile(potProfile(p.rows));
  wheel.setGlaze(p.glaze, false);
  wheel.setSpin('slow');
  updateStlInfo();
}

function chooseGlaze(id) {
  const p = kilnPot();
  if (!p) return;
  if (p.id === 'current') S.currentGlaze = id;
  else { S.pots = updatePot(S.pots, p.id, { glaze: id }); savePots(localStorage, S.pots); }
  if (p.id === S.savedId || p.id === 'current') S.currentGlaze = id;
  for (const b of $('glaze-list').children) b.setAttribute('aria-pressed', String(b.dataset.id === id));
  wheel.setGlaze(id, true);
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
    $('stl-info').textContent = `높이 ${s.heightMm.toFixed(0)}mm · 가장 넓은 지름 ${s.widthMm.toFixed(0)}mm · 벽 ${s.wallMm}mm · 바닥 ${s.bottomMm}mm · 삼각형 ${n.toLocaleString('ko-KR')}개(${kb.toLocaleString('ko-KR')}KB)`;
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
let lastT = 0;
let lastBuild = 0;
function loop(t) {
  const dt = Math.min(0.25, lastT ? (t - lastT) / 1000 : 1 / 60);
  lastT = t;
  readInput(t, dt);
  if (S.view === 'wheel') drawWheelView(t);
  if (S.view === 'wheel' || S.view === 'kiln') wheel.tick(dt);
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
    $('calib-num').textContent = String(Math.ceil(left) || 1);
    $('calib-bar').style.width = `${Math.min(100, (S.calT / CALIB_SEC) * 100)}%`;
    if (S.calT >= CALIB_SEC) endCalibration();
    return;
  }
  const sh = S.shaper;
  const before = sh.rows.length, beforeState = sh.state;
  const ev = sh.push(frame, dt);
  if (sh.state === 'shaping' && sh.started) S.dirty = true;
  if (ev.row || sh.state !== beforeState || sh.rows.length !== before) updateControls();
  if (ev.done) { S.dirty = true; $('pot-name').focus({ preventScroll: true }); }

  // 놀란 흙
  const surprised = sh.surprised && S.phase === 'ready';
  if (surprised !== S.wasSurprised) {
    $('surprise').hidden = !surprised;
    if (surprised && S.mode === 'keys') S.sfx?.bump();
    S.wasSurprised = surprised;
  }
  // 소리
  if (S.sfx) {
    S.sfx.setSpinning(S.view !== 'shelf' && S.phase === 'ready');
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
  $('g-loud-read').textContent = f.over ? '너무 커요' : !f.active ? '조용해요' : f.level < 0.35 ? '작은 소리' : f.level < 0.7 ? '보통 소리' : '큰 소리';
  $('g-pitch-read').textContent = f.voiced && f.freq > 0 ? `${noteName(f.freq)} 근처 · ${Math.round(f.freq)}Hz` : '음 없음';
  document.querySelector('[data-gauge="pitch"]').classList.toggle('off', !f.voiced);
  document.querySelector('[data-gauge="loud"]').classList.toggle('over', !!f.over);
  if (!S.noteUntil || t > S.noteUntil) { S.noteUntil = 0; setMsg(stateMessage()); }

  wheel.setSpin(sh.state === 'shaping' ? 'fast' : S.phase === 'ready' || sh.rows.length ? 'slow' : 'slow');
  // 그물은 1초에 30번까지만 다시 만든다
  if (S.dirty && t - lastBuild > 33) {
    lastBuild = t;
    S.dirty = false;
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
    rows: () => S.shaper.rows.length,
    state: () => S.shaper.state,
    ctxState: () => S.ctx?.state ?? null,
    lastRing: () => S.lastRing ?? null,
    stl: () => { const p = kilnPot(); if (!p) return null; const s = stlFor(p); return { tris: s.triangles.length / 3, heightMm: s.heightMm, widthMm: s.widthMm }; },
  };
}

// ---------- 처음 ----------
export function start() {
  S.prefs = loadPrefs(localStorage);
  S.pots = loadPots(localStorage);
  for (const el of document.querySelectorAll('.gauge-face')) el.innerHTML = gaugeSvg(el.dataset.gauge);
  wheel = new Wheel($('wheel-canvas'), { reducedMotion: reduceMQ.matches });
  introShift();
  window.addEventListener('resize', introShift);
  reduceMQ.addEventListener?.('change', (e) => wheel.setReducedMotion(e.matches));
  wireTabs();
  buildKeys();
  buildKiln();
  wireCanvasTap();
  $('start-mic').addEventListener('click', startMic);
  $('start-keys').addEventListener('click', () => startKeys());
  $('pause').addEventListener('click', togglePause);
  $('finish').addEventListener('click', finish);
  $('redo').addEventListener('click', redo);
  $('recalib').addEventListener('click', () => { ensureAudio(); startCalibration(); });
  $('switch-mode').addEventListener('click', () => (S.mode === 'mic' ? startKeys() : startMic()));
  $('save-form').addEventListener('submit', savePot);
  $('compare-clear').addEventListener('click', () => { S.selected = []; renderShelf(); });
  const mute = $('mute');
  const syncMute = () => { mute.setAttribute('aria-pressed', String(S.prefs.muted)); mute.textContent = S.prefs.muted ? '소리 켜기' : '소리 끄기'; };
  mute.addEventListener('click', () => { S.prefs.muted = !S.prefs.muted; savePrefs(localStorage, S.prefs); S.sfx?.setMuted(S.prefs.muted); syncMute(); });
  syncMute();
  window.addEventListener('resize', () => { if (S.view === 'shelf') renderCompare(); });
  updateShelfCount();
  updateControls();
  testHooks();
  requestAnimationFrame(loop);
}
