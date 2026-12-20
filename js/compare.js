// 두 항아리 겹쳐 보기: 옆 단면 두 개를 같은 눈금으로 포개고, 무엇이 다른지 한두 문장으로 말한다.
import { outerWall, potStats, densityWord, FOOT_H, ROW_H } from './geometry.js';
import { potRows } from './pot.js';

/** 견주는 문장들(순수 계산, 시험 대상). a, b: 항아리 기록 */
export function compareSentences(a, b) {
  const sa = potStats(potRows(a)), sb = potStats(potRows(b));
  const out = [];
  const wRatio = sa.maxWidth / sb.maxWidth;
  if (Math.abs(wRatio - 1) < 0.06) out.push(`가장 넓은 배는 비슷해요.`);
  else {
    const [big, k] = wRatio > 1 ? [a, wRatio] : [b, 1 / wRatio];
    out.push(`배가 더 넓은 쪽: '${big.name}'(약 ${k.toFixed(1)}배). 더 큰 소리로 빚은 자리가 있었어요.`);
  }

  const dh = sa.seconds - sb.seconds;
  if (Math.abs(dh) < 0.35) out.push(`키는 비슷해요(${sa.seconds.toFixed(1)}초, ${sb.seconds.toFixed(1)}초 동안 빚음).`);
  else out.push(`키가 더 큰 쪽: '${dh > 0 ? a.name : b.name}'. 소리를 더 오래 냈어요(${Math.max(sa.seconds, sb.seconds).toFixed(1)}초와 ${Math.min(sa.seconds, sb.seconds).toFixed(1)}초).`);

  if (!sa.density && !sb.density) out.push('둘 다 음 높이가 잡히지 않아 무늬가 없어요.');
  else if (Math.abs(sa.density - sb.density) < 0.05) out.push(`무늬 촘촘함은 비슷해요(${densityWord(sa.density)}).`);
  else {
    const hi = sa.density > sb.density ? a : b;
    out.push(`무늬가 더 촘촘한 쪽: '${hi.name}'. 더 높은 소리로 빚었어요.`);
  }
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
  const padL = 56, padR = 16, padT = 16, padB = 34;
  const scale = Math.min((cssW - padL - padR) / (2 * maxR * 1.08), (cssH - padT - padB) / (maxY * 1.04));
  const cx = padL + (cssW - padL - padR) / 2;
  const baseY = cssH - padB;
  const X = (r) => cx + r * scale, Y = (y) => baseY - y * scale;

  // 시간 눈금(1초 = 10줄)
  g.font = `15px ${opts.font || 'system-ui, sans-serif'}`;
  g.fillStyle = '#cdb9a3';
  g.strokeStyle = 'rgba(243,231,215,0.12)';
  g.lineWidth = 1;
  const seconds = Math.floor((maxY - FOOT_H) / (ROW_H * 10));
  const step = seconds > 10 ? 2 : 1;
  for (let s = 0; s <= seconds; s += step) {
    const y = Y(FOOT_H + s * 10 * ROW_H);
    g.beginPath(); g.moveTo(padL, y); g.lineTo(cssW - padR, y); g.stroke();
    g.fillText(`${s}초`, 8, y + 5);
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
  g.fillText('← 세기(넓이) →', cx - 52, cssH - 8);
}
