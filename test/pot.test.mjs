import test from 'node:test';
import assert from 'node:assert/strict';
import { makePot, potRows, validatePot, nextName, fileSafe, GLAZES, glazeById, NAME_MAX, HOW_MAX } from '../js/pot.js';
import { loadPots, savePots, addPot, removePot, updatePot, loadPrefs, savePrefs, commitPots, saveDraft, loadDrafts, KEY } from '../js/store.js';

const rows = Array.from({ length: 30 }, (_, i) => ({ r: 0.4 + i * 0.01234, f: i % 7 ? 300 + i : 0, l: (i % 10) / 10 + 0.0049 }));
class Mem { constructor() { this.m = new Map(); } getItem(k) { return this.m.has(k) ? this.m.get(k) : null; } setItem(k, v) { this.m.set(k, String(v)); } removeItem(k) { this.m.delete(k); } key(i) { return [...this.m.keys()][i]; } get length() { return this.m.size; } }
class Full extends Mem { setItem() { throw new Error('QuotaExceededError'); } }

test('기록에는 숫자만: 반지름·높낮이·세기(반올림)와 이름', () => {
  const p = makePot({ rows, name: '  할머니의 \n 항아리 ', how: '나비야 노래', glaze: 'celadon', now: 1, id: 'pabc123' });
  assert.deepEqual(Object.keys(p).sort(), ['createdAt', 'f', 'glaze', 'how', 'id', 'l', 'mode', 'name', 'r', 'v'].sort());
  assert.equal(p.name, '할머니의 항아리');
  assert.equal(p.glaze, 'celadon');
  assert.equal(p.r[1], 0.412);
  assert.equal(p.l[0], 0);
  const back = potRows(p);
  assert.equal(back.length, 30);
  assert.equal(back[3].f, 303);
});

test('이름이 비면 기본 이름, 길면 자른다, 모르는 유약은 날흙', () => {
  const p = makePot({ rows, name: '', how: 'x'.repeat(200), glaze: 'gold' });
  assert.equal(p.name, '이름 없는 항아리');
  assert.equal(p.how.length, HOW_MAX);
  assert.equal(p.glaze, 'clay');
  assert.equal(makePot({ rows, name: '가'.repeat(99) }).name.length, NAME_MAX);
  assert.equal(glazeById('nope').id, 'clay');
  assert.deepEqual(GLAZES.map((g) => g.name), ['날흙', '초벌', '청자', '백자', '분청', '옹기']);
  assert.ok(GLAZES.length >= 5 && GLAZES.every((g) => /^#[0-9a-f]{6}$/i.test(g.color)));
});

test('검사: 정상 기록은 통과, 망가진 값은 거절', () => {
  const p = makePot({ rows, id: 'pgood01' });
  assert.ok(validatePot(JSON.parse(JSON.stringify(p))));
  assert.equal(validatePot(null), null);
  assert.equal(validatePot({ ...p, v: 2 }), null);
  assert.equal(validatePot({ ...p, id: '<script>' }), null);
  assert.equal(validatePot({ ...p, r: p.r.slice(0, 1), f: p.f.slice(0, 1), l: p.l.slice(0, 1) }), null);
  assert.equal(validatePot({ ...p, f: p.f.slice(1) }), null, '길이가 다르면');
  assert.equal(validatePot({ ...p, r: p.r.map((x, i) => (i === 3 ? 99 : x)) }), null);
  assert.equal(validatePot({ ...p, l: p.l.map((x, i) => (i === 3 ? NaN : x)) }), null);
  assert.equal(validatePot({ ...p, r: Array(500).fill(0.5), f: Array(500).fill(0), l: Array(500).fill(0) }), null);
  assert.equal(validatePot({ ...p, name: 42 }).name, '42');
});

test('저장소: 넣고·빼고·고치고, 다시 읽어도 같다', () => {
  const st = new Mem();
  let pots = [];
  const a = makePot({ rows, name: 'A', id: 'paaaa1' });
  const b = makePot({ rows, name: 'B', id: 'pbbbb1' });
  pots = addPot(addPot(pots, a), b);
  assert.deepEqual(pots.map((p) => p.name), ['B', 'A']);
  assert.ok(savePots(st, pots));
  assert.deepEqual(loadPots(st), pots);
  pots = updatePot(pots, 'paaaa1', { glaze: 'onggi', name: 'A2' });
  assert.equal(pots[1].glaze, 'onggi');
  assert.equal(pots[1].name, 'A2');
  pots = updatePot(pots, 'paaaa1', { r: 'broken' });
  assert.equal(pots[1].name, 'A2', '망가뜨리는 고침은 무시');
  pots = removePot(pots, 'pbbbb1');
  assert.deepEqual(pots.map((p) => p.id), ['paaaa1']);
});

test('저장소: 망가진 JSON·이상한 항목·겹친 id는 걸러 낸다', () => {
  const st = new Mem();
  st.setItem(KEY, '{nope');
  assert.deepEqual(loadPots(st), []);
  const good = makePot({ rows, id: 'pdup01' });
  st.setItem(KEY, JSON.stringify([good, good, { v: 1 }, 7]));
  assert.equal(loadPots(st).length, 1);
  st.setItem(KEY, JSON.stringify({ not: 'array' }));
  assert.deepEqual(loadPots(st), []);
});

test('저장소: 꽉 차면 false, 개수가 많아도 말없이 빼지 않는다', () => {
  assert.equal(savePots(new Full(), []), false);
  const st = new Mem();
  savePots(st, Array.from({ length: 45 }, (_, i) => makePot({ rows, id: `pmany${i}` })));
  assert.equal(loadPots(st).length, 45);
});

test('두 탭: 나중에 저장하는 탭이 앞 탭의 항아리를 지우지 않는다', () => {
  const st = new Mem();
  const [a, b] = ['paaaa1', 'pbbbb1'].map((id) => makePot({ rows, id }));
  commitPots(st, (all) => addPot(all, a));
  commitPots(st, (all) => addPot(all, b)); // 나 탭: 화면에는 가 탭 것이 아직 없었다
  assert.deepEqual(loadPots(st).map((p) => p.id), ['pbbbb1', 'paaaa1']);
});

test('저장 실패: 저장된 것은 그대로, 못 한 것은 들고 있다가 다음에 함께 저장한다', () => {
  const st = new Mem(), ok = st.setItem;
  const [a, b] = ['paaaa1', 'pbbbb1'].map((id) => makePot({ rows, id }));
  savePots(st, [a]);
  st.setItem = () => { throw new Error('QuotaExceededError'); };
  const r = commitPots(st, (all) => addPot(all.filter((p) => p.id !== 'paaaa1'), b));
  assert.equal(r.ok, false);
  assert.deepEqual([r.unsaved.map((p) => p.id), r.pots.map((p) => p.id)], [['pbbbb1'], ['pbbbb1', 'paaaa1']]);
  st.setItem = ok;
  assert.deepEqual(commitPots(st, (all) => all, r.unsaved).unsaved, []);
  assert.equal(loadPots(st).length, 2);
});

test('읽지 못한 저장값은 따로 남긴 다음에만 덮어쓴다', () => {
  const good = makePot({ rows, id: 'pgood01' });
  for (const raw of ['{nope', JSON.stringify([{ ...good, v: 2 }, good])]) {
    const st = new Mem();
    st.setItem(KEY, raw);
    commitPots(st, (all) => addPot(all, makePot({ rows, id: 'pnew001' })));
    commitPots(st, (all) => all);
    const kept = [...st.m].filter(([k]) => k.startsWith(`${KEY}.broken-`));
    assert.deepEqual(kept.map(([, v]) => v), [raw], '원래 글이 한 번만 그대로 남는다');
    assert.equal(loadPots(st)[0].id, 'pnew001');
  }
});

test('빚던 항아리: 화면마다 따로 남고, 이 탭 것이 먼저, 망가진 것은 건너뛴다', () => {
  const st = new Mem(), snap = (id) => ({ done: false, name: '가', how: '', why: '', pot: makePot({ rows, id }) });
  saveDraft(st, 'one', snap('pone01'), snap('pprev1'));
  saveDraft(st, 'two', snap('ptwo01'));
  st.setItem('vp.draft.v1.bad', '{');
  assert.deepEqual(loadDrafts(st, 'one').map((d) => d.cur.pot.id), ['pone01', 'ptwo01']);
  assert.equal(loadDrafts(st, 'one')[0].prev.pot.id, 'pprev1');
  saveDraft(st, 'one', null);
  assert.deepEqual(loadDrafts(st).map((d) => d.tab), ['two']);
  assert.equal(saveDraft(new Full(), 'x', snap('pone01')), false);
});

test("이름을 비우면 '항아리 3'처럼 이어서 번호를 붙인다", () => {
  assert.equal(nextName([]), '항아리 1');
  assert.equal(nextName([{ name: '바다' }, { name: '항아리 7' }, { name: '항아리 2' }]), '항아리 8');
});

test('설정: 소리 끄기를 기억한다', () => {
  const st = new Mem();
  assert.equal(loadPrefs(st).muted, false);
  savePrefs(st, { muted: true });
  assert.equal(loadPrefs(st).muted, true);
  savePrefs(new Full(), { muted: true }); // 던지지 않는다
});

test('파일 이름: 쓸 수 없는 글자를 바꾼다', () => {
  assert.equal(fileSafe('우리/반: 항아리?'), '우리-반-항아리');
  assert.equal(fileSafe('...'), '항아리');
});
