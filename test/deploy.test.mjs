// 올리기 전 점검: 서비스 워커가 모든 파일을 담는지, 바깥 주소를 부르지 않는지, 배포에서 뺄 것을 빼는지
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { shellHash, VERSION_RE } from '../tools/stamp.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const sw = read('sw.js');
const shell = [...sw.matchAll(/'\.\/([^']*)'/g)].map((m) => m[1]).filter(Boolean);

test('판 도장: 담는 파일을 고치고 캐시 이름을 올리지 않으면 실패한다', () => {
  const stamp = VERSION_RE.exec(sw)?.[2];
  assert.ok(stamp, "캐시 이름은 vp-날짜-지문 꼴");
  assert.equal(stamp, shellHash(new URL('../', import.meta.url)), '담는 파일이 바뀌었어요. node tools/stamp.mjs 를 돌려 주세요');
});

test('HTML과 JS가 늘 같은 판: 첫 화면도 같은 캐시에서 먼저 주고, 새 판은 index.html이 한 번 다시 읽어 연다', () => {
  assert.match(sw, /home \? mine\('\.\/index\.html'\)/);
  assert.doesNotMatch(sw, /c\.put\(/, '파일 하나만 새것으로 바꿔 담지 않는다');
  const html = read('index.html');
  assert.ok(html.indexOf('controllerchange') > 0 && html.indexOf('controllerchange') < html.indexOf('js/main.js'));
});

test('서비스 워커: 담는 파일이 모두 있고, js 모듈·글꼴·three.js를 빠짐없이 담는다', () => {
  for (const f of shell) assert.ok(existsSync(join(ROOT, f)), f);
  for (const f of readdirSync(join(ROOT, 'js'))) assert.ok(shell.includes(`js/${f}`), `sw.js에 js/${f}가 없어요`);
  for (const f of ['index.html', 'style.css', 'manifest.webmanifest', 'vendor/three.module.min.js', 'fonts/gaegu-subset.woff2', 'fonts/SUITE-Variable.woff2', 'icons/profile-caricature.jpg']) assert.ok(shell.includes(f), f);
});

test('화면 파일은 바깥 주소를 부르지 않는다(CDN·글꼴 서버·분석 도구 없음)', () => {
  const files = ['index.html', 'style.css', 'manifest.webmanifest', ...readdirSync(join(ROOT, 'js')).map((f) => `js/${f}`)];
  for (const f of files) {
    // 누르면 여는 링크(<a>)와 공유 미리보기(<meta>)는 화면이 스스로 부르는 주소가 아니다
    const code = read(f).replace(/<(a|meta) [^>]*>|<!--[\s\S]*?-->/g, '').replace(/(^|[^:])\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '$1');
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
  for (const f of ['fonts/OFL-Gaegu.txt', 'fonts/OFL-SUITE.txt']) assert.ok(existsSync(join(ROOT, f)));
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

test('푸터에 만든 사람과 링크가 있고 재료 이름은 없다, OG 그림은 1200×630', () => {
  const html = read('index.html');
  const foot = html.slice(html.indexOf('<footer'), html.indexOf('</footer>'));
  for (const x of ['닷커넥터(김진관)', 'https://tigerjk9.github.io/about/', 'profile-caricature.jpg', '질문 중심 수업', '학습과학']) assert.ok(foot.includes(x), x);
  assert.doesNotMatch(foot, /SUITE|Gaegu|three|OFL|MIT/);
  for (const x of ['og:title', 'og:description', 'og:image', 'twitter:card']) assert.ok(html.includes(x), x);
  const png = readFileSync(join(ROOT, 'icons/og.png'));
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1200, 630]);
});

test('hover 규칙은 모두 @media (hover: hover) 안에', () => {
  assert.doesNotMatch(read('style.css').replace(/@media \(hover: hover\) \{[\s\S]*?\n\}/g, ''), /:hover/);
});

test('개구 부분 글꼴에 화면 글자가 빠지지 않게: 새 문구의 글자는 subset_font.py를 다시 돌려야 한다', () => {
  // 글꼴 파일을 풀지 않고, 글꼴을 만들 때 남긴 글자 목록과 견준다
  const have = new Set(read('fonts/gaegu-glyphs.txt'));
  const text = read('index.html') + readdirSync(join(ROOT, 'js')).map((f) => read(`js/${f}`)).join('');
  assert.deepEqual([...new Set(text.match(/[가-힣]/g))].filter((c) => !have.has(c)), []);
});
