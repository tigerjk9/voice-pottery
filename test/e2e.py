#!/usr/bin/env python3
"""목소리 항아리 끝까지 눌러 보기(Playwright, 크롬).

  python3 -I -B test/e2e.py [묶음 …] [--shots screenshots]   # 정적 서버(8792)를 스스로 띄운다.
  묶음: base(아래 전체 흐름)와 test/e2e_groups.py 의 이름들. 적지 않으면 모두 돌린다.

마이크 경로는 크롬의 가짜 마이크로 시험한다.
  - 합성한 '목소리 비슷한 소리' WAV(test/make_voice_wav.py)를 마이크 대신 넣어 고요 맞추기 → 항아리가 자라는지
  - 크롬 기본 가짜 마이크(큰 삑 소리)로 '흙이 놀랐어요' 안내가 실제 마이크 경로에서 뜨는지
건반 연습 모드는 마이크 허락을 거절한 것처럼 꾸며 시험한다.
콘솔 오류·페이지 오류가 하나라도 있거나, localhost 밖으로 요청이 하나라도 나가면 실패.
"""
import argparse, json, os, shutil, struct, subprocess, sys, tempfile, time
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ap = argparse.ArgumentParser()
sys.path.insert(0, os.path.join(ROOT, "test"))
from e2e_groups import GROUPS, run_groups
ap.add_argument("groups", nargs="*", metavar="묶음", help="base " + " ".join(GROUPS))
ap.add_argument("--shots", default=os.path.join(ROOT, "screenshots"))
a = ap.parse_args()
unknown = set(a.groups) - {"base", *GROUPS}
if unknown:
    ap.error(f"없는 묶음: {unknown}")
if a.groups and "base" not in a.groups:
    sys.exit(0 if all(r["ok"] for r in run_groups(a.groups, a.shots).values()) else 1)
os.makedirs(a.shots, exist_ok=True)

PORT = 8792
URL = f"http://localhost:{PORT}/"
srv = subprocess.Popen([sys.executable, "-m", "http.server", str(PORT), "--bind", "127.0.0.1"], cwd=ROOT,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(0.8)

TMP = tempfile.mkdtemp(prefix="vp-e2e-")
WAV = os.path.join(TMP, "voice.wav")
subprocess.run([sys.executable, "-I", "-B", os.path.join(ROOT, "test", "make_voice_wav.py"), WAV], check=True, stdout=subprocess.DEVNULL)

CHROME = "/usr/bin/google-chrome" if os.path.exists("/usr/bin/google-chrome") else None
GL = ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist",
      "--disable-component-update", "--disable-background-networking"]  # 브라우저 자체의 업데이트 확인 요청도 막는다
MIC = ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"]

results, errors, external = {}, [], []

def check(name, ok, detail=""):
    results[name] = {"ok": bool(ok), "detail": detail}
    print(("PASS " if ok else "FAIL ") + name + (f" — {detail}" if detail else ""), flush=True)

def watch(pg, tag):
    pg.on("console", lambda m: m.type == "error" and errors.append(f"[{tag}] console: {m.text}"))
    pg.on("pageerror", lambda e: errors.append(f"[{tag}] pageerror: {e}"))
    def req(r):
        u = r.url
        if not (u.startswith(f"http://localhost:{PORT}/") or u.startswith("data:") or u.startswith("blob:")):
            external.append(f"[{tag}] {u}")
    pg.on("request", req)

def shot(pg, name):
    pg.screenshot(path=os.path.join(a.shots, name), full_page=False)

def V(level, freq, conf=0.97):
    return {"level": level, "active": True, "freq": freq, "voiced": freq > 0, "confidence": conf}
QUIET = {"level": 0, "active": False}
# 보기 좋은 항아리 한 점: 굽에서 배까지 부풀다가 목에서 잘록, 입술이 살짝 벌어진다
DESIGN = [
    [V(0.3, 196), 1.0], [V(0.55, 220), 1.0], [V(0.8, 247), 1.4], [V(0.9, 262), 0.9],
    [V(0.65, 330), 0.8], [V(0.4, 392), 0.8], [QUIET, 0.6], [V(0.15, 523), 1.0], [V(0.42, 587), 0.5],
]
TOTAL = sum(s for _, s in DESIGN)

def play_and_wait(pg, steps, timeout=30000):
    pg.evaluate("(s) => window.__vp.play(s)", steps)
    pg.wait_for_function("() => !window.__vp.busy()", timeout=timeout)

def hold(pg, key, ms):
    pg.keyboard.down(key); pg.wait_for_timeout(ms); pg.keyboard.up(key); pg.wait_for_timeout(120)

def no_hscroll(pg):
    return pg.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1")

def save_current(pg, name, how):
    pg.wait_for_selector("#save-form", state="visible", timeout=5000)
    pg.fill("#pot-name", name)
    pg.fill("#pot-how", how)
    pg.click("#save-form button[type=submit]")

def canvas_center_click(pg, dy=0.5):
    box = pg.locator("#wheel-canvas").bounding_box()
    pg.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] * dy)

try:
    with sync_playwright() as p:
        launch = lambda extra: p.chromium.launch(executable_path=CHROME, args=GL + extra) if CHROME else p.chromium.launch(args=GL + extra)

        # ================= 1. 데스크톱 · 마이크(합성 목소리 파일) =================
        b = launch(MIC + [f"--use-file-for-fake-audio-capture={WAV}%noloop"])
        ctx = b.new_context(viewport={"width": 1366, "height": 860}, locale="ko-KR", accept_downloads=True)
        pg = ctx.new_page(); watch(pg, "desktop")
        pg.goto(URL + "?nosw&e2e", wait_until="networkidle")
        pg.wait_for_timeout(1200)
        intro = pg.inner_text("#intro")
        check("첫 화면: 무엇을 하는 곳인지와 '녹음하지도 저장하지도 않아요'", pg.is_visible("#intro") and "목소리는 녹음하지도 저장하지도 않아요" in intro and "소리로 항아리를 빚어요" in intro)
        check("첫 화면: 앱의 약속(넓이=세기, 무늬=높낮이는 약속, 같은 기기)", "이 앱이 정한 약속" in pg.inner_text("#promise") and "같은 기기" in pg.inner_text("#promise"))
        font_ok = pg.evaluate("document.fonts.check('700 32px Gaegu')")
        check("손글씨 글꼴(개구, 기기 안 파일) 불러옴", font_ok)
        shot(pg, "desktop-1-start.png")

        pg.click("#start-mic")
        pg.wait_for_selector("#calib", state="visible", timeout=5000)
        pg.wait_for_timeout(700)
        shot(pg, "desktop-2-calib.png")
        check("고요 맞추기 화면이 뜬다", pg.is_visible("#calib") and "조용히" in pg.inner_text("#calib"))
        pg.wait_for_selector("#calib", state="hidden", timeout=10000)
        cal = pg.evaluate("window.__vp.S.cal")
        check("고요 맞추기: 바닥 소리(중앙값)를 잰다", cal and -80 < cal["floorDb"] < -55 and cal["samples"] > 10, json.dumps(cal))
        check("고요 맞추기 뒤 바닥 소리를 화면에 적는다", "바닥 소리" in pg.inner_text("#mode-line"))
        check("AudioContext가 오류 없이 돈다", pg.evaluate("window.__vp.ctxState()") == "running")

        pg.wait_for_function("() => window.__vp.rows() >= 30", timeout=20000)
        shot(pg, "desktop-3-mic-growing.png")
        pg.wait_for_function("() => window.__vp.rows() >= 60 && window.__vp.S.shaper.waiting", timeout=25000)
        rows = pg.evaluate("window.__vp.S.shaper.rows")
        fs = [r["f"] for r in rows if r["f"] > 0]
        has = lambda lo, hi: any(lo <= f <= hi for f in fs)
        check("마이크로 항아리가 자란다(시간 = 높이)", len(rows) >= 60, f"{len(rows)}줄")
        check("마이크 높낮이를 잡는다(220Hz·330~392Hz·523Hz 구간)", has(214, 226) and has(320, 400) and has(512, 534), f"잡힌 음 {len(fs)}줄")
        rs = [r["r"] for r in rows]
        check("큰 소리 자리에서 배가 넓다", max(rs[30:45]) > max(rs[0:12]) + 0.15, f"{max(rs[0:12]):.2f} → {max(rs[30:45]):.2f}")
        check("조용한 자리에서 목이 잘록해지고 기다린다", min(rs[22:30]) < max(rs[15:24]) - 0.08 and pg.evaluate("window.__vp.S.shaper.waiting"))

        pg.click("#finish")
        check("다 빚었어요 → 진열장에 놓기 칸이 뜬다", pg.is_visible("#save-form"))
        canvas_center_click(pg, 0.55)
        pg.wait_for_timeout(300)
        lr = pg.evaluate("window.__vp.lastRing()")
        check("항아리를 톡 치면 울린다(높낮이 흐름으로 합성)", lr is not None and lr["points"] > 10 and not lr["fallback"], json.dumps(lr))
        save_current(pg, "높아지는 노래", "아아 낮게 시작해서 점점 높게")
        check("진열장에 놓기 → 진열장 숫자 1", pg.inner_text("#shelf-count") == "1")

        # 멈춤 · 이어 빚기 · 다시 빚기
        pg.click("#redo")
        check("다시 빚기 → 흙덩이로", pg.evaluate("window.__vp.rows()") == 0)
        pg.evaluate("window.__vp.feed(%s, 4.0)" % json.dumps(V(0.5, 440)))
        pg.wait_for_timeout(1800)
        pg.click("#pause")
        n1 = pg.evaluate("window.__vp.rows()")
        pg.wait_for_timeout(1200)
        n2 = pg.evaluate("window.__vp.rows()")
        pg.wait_for_function("() => !window.__vp.busy()", timeout=8000)
        check("멈춤 중에는 자라지 않는다(소리가 계속 나도)", n1 >= 12 and n2 == n1, f"{n1} → {n2}")
        check("멈춤 단추가 '이어 빚기'로 바뀐다", pg.inner_text("#pause") == "이어 빚기")
        pg.click("#pause")
        pg.evaluate("window.__vp.feed(%s, 1.0)" % json.dumps(V(0.5, 440)))
        pg.wait_for_function("() => !window.__vp.busy()", timeout=8000)
        check("이어 빚기 → 다시 자란다", pg.evaluate("window.__vp.rows()") > n2)

        # 너무 큰 소리(시험 손잡이)
        pg.wait_for_function("() => window.__vp.S.shaper.waiting", timeout=15000)  # 마이크를 다시 켜면 시험 소리가 처음부터 나온다. 끝난 뒤 목 줄이 다 쌓일 때까지
        n3 = pg.evaluate("window.__vp.rows()")
        pg.evaluate("window.__vp.feed({level:1, active:true, over:true, freq:300, voiced:true, confidence:0.9}, 1.6)")
        pg.wait_for_selector("#surprise", state="visible", timeout=4000)
        shot(pg, "desktop-4-cap.png")
        txt = pg.inner_text("#surprise")
        pg.wait_for_function("() => !window.__vp.busy()", timeout=8000)
        n3b = pg.evaluate("window.__vp.rows()")
        check("너무 큰 소리: '흙이 놀랐어요, 조금 작게', 흙이 더 자라지 않는다", txt == "흙이 놀랐어요, 조금 작게" and n3b == n3, f"{txt} {n3}→{n3b}")
        pg.wait_for_selector("#surprise", state="hidden", timeout=4000)
        check("조용해지면 안내가 사라진다", True)

        # 보기 좋은 항아리 → 굽기(청자) → 돌림판 사진
        pg.click("#redo")
        play_and_wait(pg, DESIGN)
        pg.click("#finish")
        pg.click("#tap-btn")
        pg.wait_for_timeout(200)
        check("두드리기 단추로도 울린다(키보드로 쓸 수 있음)", pg.evaluate("window.__vp.lastRing()") is not None)
        pg.click("#tab-kiln")
        pg.wait_for_selector("#view-kiln", state="visible")
        check("굽기: 돌림판의 항아리가 골라져 있다", pg.input_value("#kiln-pot") == "current")
        pg.click(".glaze[data-id=celadon]")
        pg.wait_for_timeout(1900)
        pg.click("#tab-wheel")
        pg.wait_for_timeout(1500)
        shot(pg, "desktop-6-finished-pot.png")
        save_current(pg, "배가 넓은 항아리", "크게 부풀렸다가 작고 높게 이이")
        check("유약을 고른 채로 진열장에 놓인다", pg.evaluate("JSON.parse(localStorage.getItem('vp.pots.v1'))[0].glaze") == "celadon")

        # 건반으로 바꾸기
        pg.click("#switch-mode")
        pg.wait_for_selector("#keys", state="visible")
        check("건반으로 바꾸기 → 건반 연습 모드", pg.evaluate("window.__vp.S.mode") == "keys" and "건반 연습 모드" in pg.inner_text("#mode-line"))
        pg.click("#redo") if not pg.is_disabled("#redo") else None
        pg.mouse.click(5, 300)  # 초점을 입력칸 밖으로
        for k, ms in [("a", 1300), ("s", 700), ("d", 700), ("g", 1500), ("k", 1200), ("h", 900)]:
            hold(pg, k, ms)
        rows = pg.evaluate("window.__vp.S.shaper.rows")
        fs = set(r["f"] for r in rows)
        check("건반: 자판으로 빚는다(건반 = 높낮이)", len(rows) >= 45 and {262, 392, 523} <= fs, f"{len(rows)}줄, 음 {sorted(fs)}")
        pg.wait_for_timeout(300)
        shot(pg, "desktop-5-keys.png")
        # 화면 건반을 마우스로 누르기
        key = pg.locator(".key[data-id=E4]").bounding_box()
        n4 = pg.evaluate("window.__vp.rows()")
        pg.mouse.move(key["x"] + key["width"] / 2, key["y"] + key["height"] / 2)
        pg.mouse.down(); pg.wait_for_timeout(900); pg.mouse.up()
        check("화면 건반을 눌러도 빚어진다", pg.evaluate("window.__vp.rows()") > n4 + 5 and pg.evaluate("window.__vp.S.shaper.rows.at(-3).f") == 330)
        # '너무 크게'를 고르면 너무 센 소리
        pg.click("[data-strength=over]")
        pg.keyboard.down("j")
        pg.wait_for_selector("#surprise", state="visible", timeout=6000)
        pg.keyboard.up("j")
        check("건반을 '너무 크게'로 누르면 '흙이 놀랐어요'", True)
        pg.wait_for_timeout(1600)
        pg.click("#finish")
        save_current(pg, "도레미솔 건반", "건반 도·레·미·솔·높은 도·라")
        check("진열장 숫자 3", pg.inner_text("#shelf-count") == "3")

        # 다시 열어도 남아 있다
        pg.reload(wait_until="networkidle")
        pg.wait_for_timeout(600)
        check("다시 열어도 진열장이 남아 있다(localStorage)", pg.inner_text("#shelf-count") == "3")
        pg.click("#tab-shelf")
        pg.wait_for_selector(".pot-card", timeout=8000)
        pg.wait_for_timeout(500)
        cards = pg.locator(".pot-card").count()
        thumbs_ok = pg.evaluate("""() => [...document.querySelectorAll('.pot-card img')].every(im => im.complete && im.naturalWidth === 280 && im.src.startsWith('data:image/png'))""")
        thumb_var = pg.evaluate("""() => { const im = document.querySelector('.pot-card img'); const c = document.createElement('canvas'); c.width = 280; c.height = 320;
            const g = c.getContext('2d'); g.drawImage(im, 0, 0); const d = g.getImageData(0, 0, 280, 320).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++; return n / (280*320); }""")
        check("진열장: 세 항아리가 나란히, 그림이 그려진다", cards == 3 and thumbs_ok and thumb_var > 0.08, f"불투명 비율 {thumb_var:.2f}")
        check("진열장 카드: 이름과 '무슨 소리로'", "높아지는 노래" in pg.inner_text("#shelf-list") and "“아아 낮게 시작해서 점점 높게”" in pg.inner_text("#shelf-list"))
        pg.locator(".pot-card").nth(1).locator(".pick-btn").click()
        pg.locator(".pot-card").nth(0).locator(".pick-btn").click()
        pg.wait_for_selector("#compare", state="visible")
        pg.wait_for_timeout(400)
        says = pg.locator("#compare-says li").all_inner_texts()
        drawn = pg.evaluate("""() => { const c = document.getElementById('compare-canvas'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 180 && d[i+1] > 140) n++; return n; }""")
        check("겹쳐 보기: 두 단면을 그리고 세 문장으로 견준다", len(says) == 3 and drawn > 500 and any("넓은 쪽" in s or "비슷" in s for s in says), " / ".join(says))
        pg.locator(".pot-card").nth(0).locator(".ring-btn").click()
        pg.wait_for_timeout(150)
        check("진열장에서 두드려도 울린다", pg.evaluate("window.__vp.lastRing()") is not None)
        pg.evaluate("window.scrollTo(0, 0)")
        shot(pg, "desktop-7-shelf.png")
        pg.locator("#compare").scroll_into_view_if_needed()
        shot(pg, "desktop-7b-compare.png")

        # 굽기: 유약 · PNG · STL
        pg.locator(".pot-card").nth(1).locator(".kiln-btn").click()
        pg.wait_for_selector("#view-kiln", state="visible")
        pid = pg.input_value("#kiln-pot")
        pg.click(".glaze[data-id=white]")
        pg.wait_for_timeout(1900)
        stored = pg.evaluate("(id) => JSON.parse(localStorage.getItem('vp.pots.v1')).find(p => p.id === id).glaze", pid)
        check("유약 고르기 → 저장된 항아리에 남는다", stored == "white" and pg.get_attribute(".glaze[data-id=white]", "aria-pressed") == "true")
        with pg.expect_download() as dl:
            pg.click("#png-btn")
        d = dl.value
        data = open(d.path(), "rb").read()
        check("PNG 사진 저장", data[:8] == b"\x89PNG\r\n\x1a\n" and len(data) > 30000 and d.suggested_filename.endswith(".png"), f"{d.suggested_filename} {len(data)}바이트")
        pg.check("#size-80", force=True)
        pg.check("#wall-2", force=True)
        pg.wait_for_timeout(300)
        info = pg.inner_text("#stl-info")
        expect = pg.evaluate("window.__vp.stl()")
        with pg.expect_download() as dl:
            pg.click("#stl-btn")
        d = dl.value
        data = open(d.path(), "rb").read()
        n = struct.unpack("<I", data[80:84])[0]
        zs, rmax = [], 0.0
        for t in range(n):
            o = 84 + 50 * t + 12
            for k in range(3):
                x, y, z = struct.unpack("<fff", data[o + 12 * k: o + 12 * k + 12])
                zs.append(z); rmax = max(rmax, (x * x + y * y) ** 0.5)
        biggest = max(max(zs), 2 * rmax)
        check("STL 내려받기: 크기 = 84 + 50×삼각형 수, 화면에 적힌 삼각형 수와 같음",
              len(data) == 84 + 50 * n and n == expect["tris"] and n > 5000 and f"{n:,}" in info and d.suggested_filename.endswith("80mm.stl"),
              f"{d.suggested_filename} 삼각형 {n:,}개 {len(data):,}바이트")
        check("STL: 바닥 Z=0, 가장 긴 쪽 80mm", abs(min(zs)) < 1e-4 and abs(biggest - 80) < 0.6, f"z {min(zs):.3f}~{max(zs):.1f}, 지름 {2*rmax:.1f}")
        pg.evaluate("window.scrollTo(0, 0)")
        pg.wait_for_timeout(300)
        shot(pg, "desktop-8-kiln.png")

        # 키보드로 탭 옮기기
        pg.focus("#tab-kiln")
        pg.keyboard.press("ArrowLeft")
        check("탭은 화살표 키로 옮겨 다닌다", pg.evaluate("window.__vp.S.view") == "shelf" and pg.evaluate("document.activeElement.id") == "tab-shelf")
        pots_json = pg.evaluate("localStorage.getItem('vp.pots.v1')")
        ctx.close(); b.close()

        # ================= 2. 실제 마이크 경로의 '너무 큰 소리'(크롬 기본 가짜 마이크의 삑 소리) =================
        b = launch(MIC)
        ctx = b.new_context(viewport={"width": 1366, "height": 860}, locale="ko-KR")
        pg = ctx.new_page(); watch(pg, "beep")
        pg.goto(URL + "?nosw&e2e", wait_until="networkidle")
        pg.click("#start-mic")
        pg.wait_for_selector("#calib", state="hidden", timeout=10000)
        pg.wait_for_selector("#surprise", state="visible", timeout=15000)
        check("마이크 경로: 아주 큰 소리(삑)에 '흙이 놀랐어요', 흙은 자라지 않음", pg.evaluate("window.__vp.rows()") == 0)
        ctx.close(); b.close()

        # 보통 사용자 화면(자동 조종 표시 없음, ?e2e 없음)에는 시험 손잡이가 없다
        b = launch(MIC)
        ctx = b.new_context(viewport={"width": 1366, "height": 860}, locale="ko-KR")
        ctx.add_init_script("Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false });")
        pg = ctx.new_page(); watch(pg, "nohook")
        pg.goto(URL + "?nosw", wait_until="networkidle")
        check("보통 화면에는 시험 손잡이(window.__vp)가 없다", pg.evaluate("typeof window.__vp") == "undefined" and pg.evaluate("navigator.webdriver") is False and pg.is_visible("#start-mic"))
        ctx.close(); b.close()

        # ================= 3. 마이크 거절 → 건반 연습 모드 · 모바일 390px =================
        b = launch(MIC)
        deny = "navigator.mediaDevices && (navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('거절', 'NotAllowedError')));"
        seed = "if (!localStorage.getItem('vp.pots.v1')) localStorage.setItem('vp.pots.v1', %s);" % json.dumps(pots_json)
        ctx = b.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, device_scale_factor=2, locale="ko-KR", accept_downloads=True)
        ctx.add_init_script(deny)
        ctx.add_init_script(seed)
        pg = ctx.new_page(); watch(pg, "mobile")
        pg.goto(URL + "?nosw&e2e", wait_until="networkidle")
        pg.wait_for_timeout(800)
        check("모바일 첫 화면: 가로 스크롤 없음, 시작 단추 보임", no_hscroll(pg) and pg.is_visible("#start-mic") and pg.is_visible("#start-keys"))
        shot(pg, "mobile-1-start.png")
        pg.tap("#start-mic")
        pg.wait_for_selector("#keys", state="visible", timeout=5000)
        msg = pg.inner_text("#stage-msg")
        check("마이크 거절 → 건반 연습 모드로, 이유를 말해 준다", pg.evaluate("window.__vp.S.mode") == "keys" and "허락하지 않아서" in msg and "건반 연습 모드" in msg, msg)
        check("모바일 건반: 가로 스크롤 없음", no_hscroll(pg))
        play_and_wait(pg, DESIGN)
        shot(pg, "mobile-2b-keys.png")
        pg.tap("#finish")
        pg.wait_for_timeout(1200)
        pg.evaluate("window.scrollTo(0, 0)")
        shot(pg, "mobile-2-pot.png")
        pg.evaluate("window.scrollTo(0, 0)")
        pg.tap("#tab-shelf")
        pg.wait_for_selector(".pot-card", timeout=8000)
        pg.wait_for_timeout(400)
        check("모바일 진열장: 가로 스크롤 없음", no_hscroll(pg))
        shot(pg, "mobile-3-shelf.png")
        pg.tap("#tab-kiln")
        pg.wait_for_timeout(1200)
        check("모바일 굽기: 가로 스크롤 없음", no_hscroll(pg))
        shot(pg, "mobile-4-kiln.png")
        ctx.close()

        # mediaDevices 자체가 없는 브라우저
        ctx = b.new_context(viewport={"width": 1024, "height": 768}, locale="ko-KR")
        ctx.add_init_script("Object.defineProperty(navigator, 'mediaDevices', { value: undefined, configurable: true });")
        pg = ctx.new_page(); watch(pg, "nomedia")
        pg.goto(URL + "?nosw&e2e", wait_until="networkidle")
        pg.click("#start-mic")
        pg.wait_for_selector("#keys", state="visible", timeout=5000)
        check("마이크 기능이 없는 브라우저 → 건반 연습 모드", pg.evaluate("window.__vp.S.mode") == "keys")
        ctx.close()

        # 움직임 줄이기
        ctx = b.new_context(viewport={"width": 1366, "height": 860}, locale="ko-KR", reduced_motion="reduce")
        pg = ctx.new_page(); watch(pg, "reduced")
        pg.goto(URL + "?nosw&e2e", wait_until="networkidle")
        pg.click("#start-keys")
        pg.keyboard.down("g"); pg.wait_for_timeout(600)
        spin = pg.evaluate("window.__vp.spin()")
        pg.keyboard.up("g")
        check("움직임 줄이기: 돌림판이 아주 천천히 돈다", 0 < spin <= 0.15, f"{spin} rad/s")
        ctx.close()

        # 오프라인: 서비스 워커가 담아 둔 껍데기로 다시 열기
        ctx = b.new_context(viewport={"width": 1366, "height": 860}, locale="ko-KR")
        pg = ctx.new_page(); watch(pg, "offline")
        pg.goto(URL + "?e2e", wait_until="networkidle")
        pg.evaluate("navigator.serviceWorker.ready")
        pg.wait_for_function("() => navigator.serviceWorker.controller !== null || true", timeout=5000)
        pg.reload(wait_until="networkidle")
        cached = pg.evaluate("caches.keys()")
        ctx.set_offline(True)
        pg.reload(wait_until="load")
        pg.wait_for_timeout(1200)
        check("오프라인에서 다시 열어도 돈다(캐시 vp-…)", any(k.startswith("vp-") for k in cached) and pg.is_visible("#intro") and pg.evaluate("!!window.__vp"), str(cached))
        pg.click("#start-keys")
        hold(pg, "d", 800)
        check("오프라인에서도 빚어진다(three.js도 기기 안 파일)", pg.evaluate("window.__vp.rows()") > 3)
        ctx.close()
        b.close()
finally:
    srv.terminate()
    shutil.rmtree(TMP, ignore_errors=True)

results.update(run_groups([g for g in GROUPS if not a.groups or g in a.groups], a.shots))
check("콘솔 오류·페이지 오류 0", not errors, "; ".join(errors[:5]))
check("바깥(인터넷)으로 나가는 요청 0", not external, "; ".join(external[:5]))
passed = sum(1 for r in results.values() if r["ok"])
print(f"\n{passed}/{len(results)} 통과")
with open(os.path.join(a.shots, "e2e.json"), "w", encoding="utf-8") as f:
    json.dump({"passed": passed, "total": len(results), "results": results, "errors": errors, "external": external}, f, ensure_ascii=False, indent=2)
sys.exit(0 if passed == len(results) else 1)
