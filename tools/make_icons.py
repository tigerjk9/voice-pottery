"""목소리 항아리 아이콘 PNG 만들기 — icons/icon.svg를 Playwright(크로미움)로 그려 PNG로 저장한다.
  python3 -I -B tools/make_icons.py   → icons/icon-192.png, icon-512.png, icon-maskable-512.png
"""
import pathlib, shutil
from playwright.sync_api import sync_playwright

HERE = pathlib.Path(__file__).resolve().parent
ICONS = HERE.parent / "icons"
svg = (ICONS / "icon.svg").read_text(encoding="utf-8")

def page_html(size, maskable):
    # 마스크용은 둥근 모서리 없이 꽉 채우고, 그림은 안전 구역(가운데 80%) 안에 둔다.
    pad = int(size * 0.1) if maskable else 0
    bg = "#221811" if maskable else "transparent"
    return f"""<html><body style="margin:0;background:{bg}">
    <div style="width:{size}px;height:{size}px;display:grid;place-items:center;background:{bg}">
    <div style="width:{size - 2 * pad}px;height:{size - 2 * pad}px">{svg.replace('<svg ', '<svg width="100%" height="100%" ', 1)}</div></div></body></html>"""

with sync_playwright() as p:
    chrome = shutil.which("google-chrome") or shutil.which("chromium")
    b = p.chromium.launch(executable_path=chrome) if chrome else p.chromium.launch()
    for name, size, mask in [("icon-192.png", 192, False), ("icon-512.png", 512, False), ("icon-maskable-512.png", 512, True)]:
        pg = b.new_page(viewport={"width": size, "height": size})
        pg.set_content(page_html(size, mask))
        pg.screenshot(path=str(ICONS / name), omit_background=not mask)
        pg.close()
    b.close()
print("ok")
