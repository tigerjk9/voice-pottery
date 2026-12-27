// 판 도장: 서비스 워커가 담는 파일들의 지문을 sw.js의 VERSION 끝에 찍는다. 껍데기 파일을 고친 뒤 돌린다.
//   node tools/stamp.mjs
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const VERSION_RE = /const VERSION = 'vp-(\d{4}-\d{2}-\d{2})-([0-9a-f]{10})';/;

/** 담는 파일 목록(sw.js의 SHELL)과 sw.js의 나머지 코드까지 묶은 지문. root: 저장소 자리(URL) */
export function shellHash(root) {
  const sw = readFileSync(new URL('sw.js', root), 'utf8');
  const h = createHash('sha256').update(sw.replace(/const VERSION = '[^']*';/, ''));
  for (const [, f] of sw.matchAll(/'\.\/([^']+)'/g)) h.update(f).update(readFileSync(new URL(f, root)));
  return h.digest('hex').slice(0, 10);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = new URL('../', import.meta.url);
  const file = new URL('sw.js', root);
  const name = `vp-${new Date().toISOString().slice(0, 10)}-${shellHash(root)}`;
  writeFileSync(file, readFileSync(file, 'utf8').replace(/const VERSION = '[^']*';/, `const VERSION = '${name}';`));
  console.log(name);
}
