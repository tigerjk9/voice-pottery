// 올리기 전 점검: 서비스 워커가 모든 파일을 담는지, 바깥 주소를 부르지 않는지, 배포에서 뺄 것을 빼는지
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const sw = read('sw.js');
const shell = [...sw.matchAll(/'\.\/([^']*)'/g)].map((m) => m[1]).filter(Boolean);

test('서비스 워커: 캐시 이름이 vp-날짜-번호 꼴', () => {
  assert.match(sw, /const VERSION = 'vp-\d{4}-\d{2}-\d{2}-\d+';/);
});

test('서비스 워커: 담는 파일이 모두 있고, js 모듈·글꼴·three.js를 빠짐없이 담는다', () => {
  for (const f of shell) assert.ok(existsSync(join(ROOT, f)), f);
  for (const f of readdirSync(join(ROOT, 'js'))) assert.ok(shell.includes(`js/${f}`), `sw.js에 js/${f}가 없어요`);
  for (const f of ['index.html', 'style.css', 'manifest.webmanifest', 'vendor/three.module.min.js', 'fonts/gaegu-subset.woff2']) assert.ok(shell.includes(f), f);
});

test('화면 파일은 바깥 주소를 부르지 않는다(CDN·글꼴 서버·분석 도구 없음)', () => {
  const files = ['index.html', 'style.css', 'manifest.webmanifest', ...readdirSync(join(ROOT, 'js')).map((f) => `js/${f}`)];
  for (const f of files) {
    const code = read(f).replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g, '');
    assert.doesNotMatch(code, /https?:\/\//, f);
  }
  for (const f of readdirSync(join(ROOT, 'js'))) {
    const code = read(`js/${f}`).replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '');
    assert.doesNotMatch(code, /MediaRecorder|captureStream|fetch\(|XMLHttpRequest|sendBeacon|WebSocket/, `${f}: 녹음·전송 기능을 쓰지 않는다`);
  }
});

test('three.js는 기기 안 파일을 상대 경로로 부른다', () => {
  assert.match(read('js/wheel.js'), /from '\.\.\/vendor\/three\.module\.min\.js'/);
  assert.ok(existsSync(join(ROOT, 'vendor/three-LICENSE.txt')));
  assert.ok(existsSync(join(ROOT, 'fonts/OFL-Gaegu.txt')));
});

test('매니페스트 아이콘이 있고, 배포에서 시험·도구·스크린샷을 뺀다', () => {
  const m = JSON.parse(read('manifest.webmanifest'));
  for (const i of m.icons) assert.ok(existsSync(join(ROOT, i.src)), i.src);
  assert.equal(m.lang, 'ko');
  const ignore = read('.vercelignore').split('\n').map((s) => s.trim());
  for (const x of ['test/', 'tools/', 'screenshots/', 'SPINOUT.md', 'package.json']) assert.ok(ignore.includes(x), x);
  const v = JSON.parse(read('vercel.json'));
  assert.ok(v.headers.some((h) => h.source === '/sw.js'));
});

test('첫 화면에 "녹음하지도 저장하지도 않아요"와 앱의 약속이 적혀 있다', () => {
  const html = read('index.html');
  assert.match(html, /목소리는 녹음하지도 저장하지도 않아요/);
  assert.match(html, /이 앱이 정한 약속/);
  assert.match(html, /같은 기기/);
  assert.doesNotMatch(html.replace(/<!--[\s\S]*?-->/g, ''), /—/, '화면 문구에 줄표(em dash)를 쓰지 않는다');
});

test('시험 손잡이 window.__vp는 자동 시험(webdriver)이거나 ?e2e일 때만 생긴다', () => {
  const code = read('js/app.js').replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '');
  // __vp를 넣는 곳은 하나뿐이고, testHooks() 안에서 문지기 검사 다음에만 있다
  const sets = [...code.matchAll(/__vp\s*=/g)];
  assert.equal(sets.length, 1, '__vp를 넣는 곳이 하나여야 해요');
  const body = code.slice(code.indexOf('function testHooks()'));
  const guard = body.indexOf('if (!testHooksWanted()) return;');
  assert.ok(guard > 0, 'testHooks()가 문지기 검사로 시작해야 해요');
  assert.ok(guard < body.indexOf('__vp'), '문지기 검사가 __vp보다 먼저여야 해요');
  assert.ok(code.indexOf('function testHooks()') < code.indexOf('__vp'), '__vp는 testHooks() 밖에서 넣으면 안 돼요');
  // 문지기 함수 자체를 떼어 내어 돌려 본다
  const m = code.match(/export function testHooksWanted\(([^)]*)\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(m, 'testHooksWanted를 찾지 못했어요');
  const wanted = new Function('nav', 'search', m[2]);
  assert.equal(wanted({ webdriver: false }, ''), false);
  assert.equal(wanted({}, '?nosw'), false);
  assert.equal(wanted(undefined, ''), false);
  assert.equal(wanted({ webdriver: 'true' }, ''), false);
  assert.equal(wanted({ webdriver: true }, ''), true);
  assert.equal(wanted({ webdriver: false }, '?e2e'), true);
  assert.equal(wanted({ webdriver: false }, '?nosw&e2e'), true);
});
