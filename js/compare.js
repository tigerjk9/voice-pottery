// 두 항아리 겹쳐 보기: 옆 단면 두 개를 같은 눈금으로 포개고, 무엇이 다른지 한두 문장으로 말한다.
import { outerWall, potStats, FOOT_H, ROW_H } from './geometry.js';
import { levelWord } from './analysis.js';
import { ROW_RATE } from './shaper.js';
import { potRows } from './pot.js';

/** 빚을 때 낸 소리: 가장 큰 세기, 소리 낸 시간, 가장 큰 소리에 가깝게(8할 넘게) 낸 시간 */
export function soundStats(rows) {
  const ls = rows.map((x) => x.l).filter((l) => l > 0);
  const peak = ls.length ? Math.max(...ls) : 0;
  return { peak, seconds: ls.length / ROW_RATE, loudSeconds: ls.filter((l) => l >= peak * 0.8).length / ROW_RATE };
}

/** 너무 큰 소리는 흙에 남지 않아 줄에는 없다. 따로 센 시간으로 말한다. */
export const overWords = (over) => `너무 큰 소리도 ${over.toFixed(1)}초 냈어요(그동안 흙은 자라지 않았어요).`;

/** 낸 소리를 말로: '작은 소리부터 큰 소리까지, 높은 음'. 잠깐 튄 줄(위아래 1할)은 뺀다. */
export function soundWords(rows) {
  const span = (xs, word, none) => {
    if (!xs.length) return none;
    xs.sort((p, q) => p - q);
    const [lo, hi] = [0.1, 0.9].map((k) => word(xs[Math.round((xs.length - 1) * k)]));
    return lo === hi ? lo : `${lo}부터 ${hi}까지`;
  };
  const pitch = (f) => (f < 240 ? '낮은 음' : f < 362 ? '가운데 음' : '높은 음'); // '낮은 도~낮은 라' 건반은 낮은 음
  return `${span(rows.map((x) => x.l).filter((l) => l > 0), levelWord, '조용함')}, ${span(rows.map((x) => x.f).filter((f) => f > 0), pitch, '음 높이는 잡히지 않음')}`;
}

/**
 * 견주는 문장들(순수 계산, 시험 대상). a, b: 항아리 기록(그림에서 a는 실선, b는 점선).
 * 넓이는 세기와 길이가 함께 정한다(흙은 천천히 따라온다). 그래서 까닭은 넓이로 짐작하지 않고 저장된 세기로 확인한 것만 말한다.
 */
export function compareSentences(a, b) {
  const side = (pot, line) => { const rows = potRows(pot); return { ...potStats(rows), snd: soundStats(rows), over: pot.over, who: `'${pot.name}'(${line})` }; };
  const A = side(a, '실선'), B = side(b, '점선');
  const out = [];
  const ratio = A.maxWidth / B.maxWidth;
  const [wide, slim] = ratio >= 1 ? [A, B] : [B, A];
  const gap = wide.snd.peak - slim.snd.peak;       // 양수: 넓은 쪽이 더 큰 소리를 냈다
  const k = Math.max(ratio, 1 / ratio);
  // 둘 다 너무 큰 소리가 없었다고 적혀 있을 때만 '낸 소리'를 말하고, 아니면 흙에 새겨진 소리로 좁혀 말한다
  const all = A.over === 0 && B.over === 0;
  const same = `${all ? '' : '흙에 새겨진 '}가장 큰 소리의 세기`;
  const louder = (x) => (all ? `하지만 더 큰 소리를 낸 쪽은 ${x.who}예요.` : `하지만 흙에 더 큰 소리가 새겨진 쪽은 ${x.who}예요.`);
  const slow = '흙은 천천히 따라와서, 큰 소리도 짧으면 배가 다 넓어지지 못해요.';
  if (k < 1.06) {
    out.push(Math.abs(gap) < 0.06 ? `가장 넓은 배도, ${same}도 비슷해요.`
      : `가장 넓은 배는 비슷해요. ${louder(gap > 0 ? wide : slim)} ${slow}`);
  } else {
    const head = `배가 더 넓은 쪽: ${wide.who}, 약 ${k.toFixed(1)}배.`;
    if (gap >= 0.06) out.push(`${head} ${all ? '더 큰 소리를 낸 자리가 있었어요.' : '흙에 더 큰 소리가 새겨졌어요.'}`);
    else {
      const longer = gap > -0.06 ? wide.snd.loudSeconds - slim.snd.loudSeconds : wide.snd.seconds - slim.snd.seconds;
      const why = longer < 0.25 ? '흙은 천천히 따라와서, 소리를 낸 차례와 길이에 따라서도 넓이가 달라져요.'
        : gap > -0.06 ? '그 소리가 더 오래 새겨져서 넓어졌어요.' : `소리가 더 오래 새겨져서 흙이 넓어질 시간이 있었어요(${wide.snd.seconds.toFixed(1)}초와 ${slim.snd.seconds.toFixed(1)}초).`;
      out.push(`${head} ${gap > -0.06 ? `${same}는 비슷해요.` : louder(slim)} ${why}`);
    }
  }

  const [hot, cool] = A.over > 0 ? [A, B] : [B, A];
  if (cool.over > 0) out.push(`둘 다 너무 큰 소리도 냈어요(${A.over.toFixed(1)}초와 ${B.over.toFixed(1)}초, 그동안 흙은 자라지 않았어요).`);
  else if (hot.over > 0) out.push(`${cool.over === 0 ? '가장 큰 소리를 낸 쪽: ' : ''}${hot.who}. ${overWords(hot.over)}`);

  const dh = A.seconds - B.seconds;
  if (Math.abs(dh) < 0.35) out.push(`키는 비슷해요(${A.seconds.toFixed(1)}초, ${B.seconds.toFixed(1)}초 동안 자람).`);
  else out.push(`키가 더 큰 쪽: ${(dh > 0 ? A : B).who}. 흙이 더 오래 자랐어요(${Math.max(A.seconds, B.seconds).toFixed(1)}초와 ${Math.min(A.seconds, B.seconds).toFixed(1)}초, 쉰 자리 포함).`);

  const [hi, lo] = A.density >= B.density ? [A, B] : [B, A];
  if (!hi.density) out.push('둘 다 음 높이가 잡히지 않아 무늬가 없어요.');
  else if (!lo.density) out.push(`${hi.who}에만 무늬가 있어요. 다른 쪽은 음 높이가 잡히지 않았어요.`);
  else if (hi.density - lo.density < 0.05) out.push('무늬 촘촘함은 비슷해요. 새겨진 높낮이가 대체로 비슷해요.');
  else out.push(`무늬가 더 촘촘한 쪽: ${hi.who}. 대체로 더 높은 소리가 새겨졌어요.`);
  return out;
}

const COLORS = { a: '#e7b46a', b: '#8fc3ad' };
export { COLORS as COMPARE_COLORS };

/** 캔버스에 두 단면을 그린다. 높이 눈금은 '빚은 시간(초)'이다. */
export function drawCompare(canvas, a, b, opts = {}) {
  const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
  const cssW = canvas.clientWidth || 520, cssH = canvas.clientHeight || 360;
  canvas.width = Math.round(cssW * dpr); canvas.height = Math.round(cssH * dpr);
  const g = canvas.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, cssW, cssH);
  const wa = outerWall(potRows(a)), wb = outerWall(potRows(b));
  const maxY = Math.max(wa.at(-1)?.y ?? 0, wb.at(-1)?.y ?? 0, FOOT_H + ROW_H * 20);
  const maxR = Math.max(...wa.map((p) => p.r), ...wb.map((p) => p.r), 0.6);
  const fs = Math.round(Math.min(26, Math.max(15, cssW / 34))); // 앞 화면에서도 읽히게 그림과 함께 커진다
  const padL = fs * 3.6, padR = 16, padT = 16, padB = fs * 2.2;
  const scale = Math.min((cssW - padL - padR) / (2 * maxR * 1.08), (cssH - padT - padB) / (maxY * 1.04));
  const cx = padL + (cssW - padL - padR) / 2;
  const baseY = cssH - padB;
  const X = (r) => cx + r * scale, Y = (y) => baseY - y * scale;

  // 시간 눈금(1초 = 10줄)
  g.font = `${fs}px ${opts.font || 'system-ui, sans-serif'}`;
  g.fillStyle = '#cdb9a3';
  g.strokeStyle = 'rgba(243,231,215,0.12)';
  g.lineWidth = 1;
  const seconds = Math.floor((maxY - FOOT_H) / (ROW_H * 10));
  const step = seconds > 10 ? 2 : 1;
  for (let s = 0; s <= seconds; s += step) {
    const y = Y(FOOT_H + s * 10 * ROW_H);
    g.beginPath(); g.moveTo(padL, y); g.lineTo(cssW - padR, y); g.stroke();
    g.fillText(`${s}초`, 8, y + fs / 3);
  }
  g.strokeStyle = 'rgba(243,231,215,0.35)';
  g.setLineDash([4, 5]);
  g.beginPath(); g.moveTo(cx, padT); g.lineTo(cx, baseY); g.stroke();
  g.setLineDash([]);

  const shape = (wall, color, fill) => {
    if (!wall.length) return;
    g.beginPath();
    g.moveTo(X(0), Y(0));
    g.lineTo(X(wall[0].r * 0.82), Y(0));
    for (const p of wall) g.lineTo(X(p.r), Y(p.y));
    g.lineTo(X(0), Y(wall.at(-1).y));
    for (let i = wall.length - 1; i >= 0; i--) g.lineTo(X(-wall[i].r), Y(wall[i].y));
    g.lineTo(X(-wall[0].r * 0.82), Y(0));
    g.closePath();
    if (fill) { g.fillStyle = fill; g.fill(); }
    g.strokeStyle = color; g.lineWidth = 3; g.stroke();
  };
  shape(wa, COLORS.a, 'rgba(231,180,106,0.22)');
  g.setLineDash([9, 6]);
  shape(wb, COLORS.b, 'rgba(143,195,173,0.16)');
  g.setLineDash([]);
  g.fillStyle = '#cdb9a3';
  g.textAlign = 'center';
  g.fillText('← 배 넓이 →', cx, cssH - fs * 0.5);
  g.textAlign = 'start';
}
