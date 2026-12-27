"""개구(Gaegu, SIL OFL 1.1) 굵은 글꼴에서 이 앱 화면에 나오는 글자만 남겨 fonts/gaegu-subset.woff2 를 만든다.

  python3 -I -B tools/subset_font.py <Gaegu-Bold.woff 또는 .ttf 경로>

원본은 Google Fonts의 Gaegu Bold(npm @fontsource/gaegu 의 gaegu-korean-700-normal.woff2 도 된다). 화면 문구를 고치면 다시 돌린다.
아이가 적는 항아리 이름은 이 글꼴이 아니라 본문 글꼴로 보이므로 모든 한글을 넣을 필요는 없다.
"""
import pathlib, sys
from fontTools import subset

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent
src = sys.argv[1]
chars = set(chr(c) for c in range(0x20, 0x7F))
for p in [ROOT / "index.html", *sorted((ROOT / "js").glob("*.js"))]:
    chars.update(ch for ch in p.read_text(encoding="utf-8") if ord(ch) > 0x7F)
chars.update("—·“”‘’…")
text = "".join(sorted(chars))
opts = subset.Options()
opts.flavor = "woff2"
opts.layout_features = ["*"]
opts.name_IDs = ["*"]
opts.notdef_outline = True
font = subset.load_font(src, opts)
sub = subset.Subsetter(opts)
sub.populate(text=text)
sub.subset(font)
out = ROOT / "fonts" / "gaegu-subset.woff2"
subset.save_font(font, str(out), opts)
(ROOT / "fonts" / "gaegu-glyphs.txt").write_text(text, encoding="utf-8")  # deploy 시험이 빠진 글자를 찾는 데 쓴다
print(f"{len(text)} chars → {out} ({out.stat().st_size} bytes)")
