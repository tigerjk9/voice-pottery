"""묶음으로 골라 돌리는 브라우저 시험. 진단에서 찾은 결함마다 하나 이상 지킨다.
  python3 -I -B test/e2e.py update draft     # 이름을 적은 묶음만
"""
import contextlib, functools, http.server, io, json, os, re, shutil, subprocess, tarfile, tempfile, threading, time
from playwright.sync_api import Error as PlaywrightError, sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FIRST = "5725cb0"  # 처음 배포한 판: 이 판을 깔아 둔 기기에서 새 판이 온전히 열려야 한다
GROUPS, results, errors, external = {}, {}, [], []; group = lambda f: GROUPS.setdefault(f.__name__, f)
V = lambda level, freq: {"level": level, "active": True, "freq": freq, "voiced": freq > 0, "confidence": 0.97}

def check(name, ok, detail=""):
    results[name] = {"ok": bool(ok), "detail": str(detail)}
    print(("PASS " if ok else "FAIL ") + name + (f" — {detail}" if detail != "" else ""), flush=True)

class Handler(http.server.SimpleHTTPRequestHandler):
    slow_sw = 0
    def log_message(self, *a): pass
    def end_headers(self): self.send_header("Cache-Control", "public, max-age=0, must-revalidate"); super().end_headers()  # 배포한 곳(Vercel)과 같게
    def do_GET(self):
        if self.path == "/sw.js": time.sleep(Handler.slow_sw)
        super().do_GET()
@contextlib.contextmanager
def site(folder):
    s = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Handler, directory=folder))
    threading.Thread(target=s.serve_forever, daemon=True).start()
    try: yield f"http://localhost:{s.server_port}/"
    finally: s.shutdown()

def page(ctx, url, watch=True):
    pg = ctx.new_page()
    if watch:
        pg.on("console", lambda m: m.type == "error" and errors.append(m.text))
        pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.on("request", lambda r: r.url.startswith(("http://localhost", "data:", "blob:")) or external.append(r.url))
    pg.goto(url, wait_until="networkidle")
    return pg

def pot(i, name, rows):
    return {"v": 1, "id": f"pot{i:04d}", "name": name, "how": "", "mode": "mic", "glaze": "clay", "createdAt": i, "over": 0, **{k: [r[j] for r in rows] for j, k in enumerate("rfl")}}
def seed(ctx, pots): ctx.add_init_script("localStorage.getItem('vp.pots.v1') ?? localStorage.setItem('vp.pots.v1', %s)" % json.dumps(json.dumps(pots)))
def until(pg, js, arg=None, sec=20):
    """약속(Promise)을 돌려주는 조건을 기다린다. 도중에 화면이 다시 읽혀도 이어서 본다"""
    end = time.time() + sec
    while time.time() < end:
        with contextlib.suppress(PlaywrightError):
            if pg.evaluate(js, arg): return
        pg.wait_for_timeout(200)
def play(pg, *steps):
    pg.evaluate("(s) => window.__vp.play(s)", list(steps)); pg.wait_for_function("() => !window.__vp.busy()", timeout=30000)
rows = lambda pg: pg.evaluate("window.__vp.rows()")
stored = lambda pg: [p["name"] for p in pg.evaluate("JSON.parse(localStorage.getItem('vp.pots.v1') || '[]')")]
INK = """() => { // 예측 점선이 화면 안에 다 있고 카드에 가리지 않는가
  const c = document.getElementById('mold'), W = c.width, H = c.height, d = c.getContext('2d').getImageData(0, 0, W, H).data, r = c.getBoundingClientRect(), k = r.width / W, xs = [], ys = [];
  for (let i = 0; i < W * H; i++) if (d[i * 4 + 3] > 200) { xs.push(i % W); ys.push(Math.floor(i / W)); }
  const [l, x, t, y] = [xs, xs, ys, ys].map((v, i) => v.reduce((a, b) => (i % 2 ? Math.max(a, b) : Math.min(a, b)))), q = document.getElementById('predict-card').getBoundingClientRect();
  return l > 1 && t > 1 && x < W - 2 && y < H - 2 && r.top + y * k < innerHeight && (r.left + l * k > q.right || r.top + t * k > q.bottom);
}"""
def hold(pg, strength, key, ms): pg.click(f"[data-strength={strength}]"); pg.keyboard.down(key); pg.wait_for_timeout(ms); pg.keyboard.up(key)
def save(pg, name): pg.click("#finish"); pg.fill("#pot-name", name); pg.click("#save-form [type=submit]")

@group
def update(b, url):
    """4번: 처음 배포한 판을 깐 기기에서 새 판 열기, 그다음 판으로 넘어가기"""
    d = tempfile.mkdtemp(prefix="vp-site-")
    def put(src):
        shutil.copytree(src, d, dirs_exist_ok=True, ignore=shutil.ignore_patterns(".git", "screenshots", "test", "__pycache__"))
    ver = lambda: re.search(r"VERSION = '([^']+)'", open(f"{d}/sw.js").read())[1]
    ready = "() => navigator.serviceWorker.ready.then(() => caches.keys()).then((k) => navigator.serviceWorker.controller && k.length === 1 && k[0])"
    fresh = "(v) => caches.keys().then((k) => k.length === 1 && k[0] === v && !!document.documentElement.dataset.work && !!window.__vp)"
    try:
        for busy in (False, True):
            shutil.rmtree(d); os.mkdir(d); Handler.slow_sw = 0
            tarfile.open(fileobj=io.BytesIO(subprocess.check_output(["git", "-C", ROOT, "archive", FIRST]))).extractall(d, filter="data")
            with site(d) as u:
                ctx = b.new_context(viewport={"width": 1024, "height": 768}); pg = page(ctx, u + "?e2e"); until(pg, ready); pg.reload(wait_until="networkidle")
                put(ROOT); Handler.slow_sw = 2
                opens = []; pg.on("framenavigated", lambda f: opens.append(f.url)); before = len(errors)
                pg.goto(u + "?e2e", wait_until="load")
                mixed = pg.evaluate("!document.documentElement.dataset.work && !!window.__vp && !!document.getElementById('predict-card')")
                if busy:
                    pg.click("#start-keys"); play(pg, [V(0.5, 300), 1.2]); pg.wait_for_timeout(5000)
                    check("판 섞임: 옛 JS로 빚는 중이면 기다린다(항아리가 남아 있음)", mixed and len(opens) == 1 and rows(pg) >= 8, f"{rows(pg)}줄")
                    save(pg, "빚던 것")
                until(pg, fresh, ver()); pg.wait_for_timeout(1500)
                kept = pg.inner_text("#shelf-count")
                check("판 섞임: " + ("진열장에 놓은 뒤 새 판으로 바뀌고 항아리가 남는다" if busy else "처음 판을 깐 기기가 죽지 않고 한 번만 다시 읽어 새 판이 된다"),
                      mixed and len(opens) == 2 and len(errors) == before and pg.is_visible("#start-predict") and kept == str(int(busy)), f"다시 읽기 {len(opens) - 1}번, 진열장 {kept}")
                if not busy:  # 그다음 판: 단추 id를 HTML과 JS에서 함께 바꾼다
                    for f, x, y in (("index.html", 'id="mute"', 'id="mute2"'), ("js/app.js", "$('mute')", "$('mute2')"), ("sw.js", ver(), "vp-2099-01-01-0123456789")):
                        s = open(f"{d}/{f}").read(); assert x in s; open(f"{d}/{f}", "w").write(s.replace(x, y))
                    pg.evaluate("sessionStorage.clear()"); opens.clear()
                    pg.goto(u + "?e2e", wait_until="load")
                    check("다음 판: 첫 열기에도 HTML과 JS가 같은 판이다", pg.evaluate("!!document.getElementById('mute') && !!window.__vp"))
                    until(pg, fresh, ver()); pg.wait_for_timeout(800)
                    check("다음 판: 한 번 다시 읽어 새 판이 된다", pg.locator("#mute2").count() == 1 and len(opens) == 2 and len(errors) == before)
                ctx.close()
    finally: Handler.slow_sw = 0; shutil.rmtree(d, ignore_errors=True)

@group
def compare(b, url):
    """1·13·19·20번: 견주기 문장, 이름 없는 항아리, 초점"""
    ctx = b.new_context(viewport={"width": 1366, "height": 768})
    seed(ctx, [pot(1, "이름 없는 항아리", [[0.42 + 0.03 * min(i, 5), 300, 0.95] for i in range(6)]), pot(2, "이름 없는 항아리", [[min(0.69, 0.42 + 0.02 * i), 300, 0.35] for i in range(40)])])
    pg = page(ctx, url); pg.click("#tab-shelf")
    for i in (0, 1): pg.locator(".pick-btn").nth(i).focus(); pg.keyboard.press("Enter")
    says = pg.locator("#compare-says li").all_inner_texts()
    check("견주기: 작고 길게가 넓어도 더 큰 소리라고 하지 않고, 실선·점선으로 가린다", "넓은 쪽: '이름 없는 항아리'(점선)" in says[0] and "더 큰 소리를 낸 쪽은 '이름 없는 항아리'(실선)" in says[0], says[0])
    check("겹쳐 보기를 키보드로 골라도 초점이 그 단추에 남는다", pg.evaluate("document.activeElement.matches('[data-id=pot0002] .pick-btn')"))
    ctx.close()
@group
def keys(b, url):
    """2·11·12·23번: 건반의 세기, 16초 뒤 초점, 빚은 방법"""
    ctx = b.new_context(viewport={"width": 1366, "height": 768}); pg = page(ctx, url); pg.click("#start-keys"); pg.click("[data-strength=soft]")
    pg.keyboard.down("z"); pg.wait_for_timeout(3200); pg.keyboard.up("z")
    r = pg.evaluate("window.__vp.S.shaper.rows")
    check("건반: 낮은 음을 작게 3초 눌러도 세기가 그대로이고 놀라지 않는다", len(r) > 25 and {x["l"] for x in r[:25]} == {0.2} and r[5]["f"] == 131 and pg.is_hidden("#surprise"), f"{len(r)}줄")
    n = rows(pg); pg.evaluate("dispatchEvent(new KeyboardEvent('keydown', { key: 'ㅁ', code: 'KeyA' }))"); pg.wait_for_timeout(700); pg.evaluate("dispatchEvent(new KeyboardEvent('keyup', { key: 'ㅁ', code: 'KeyA' }))")
    check("건반: 한글 입력 상태의 자판으로도 빚어진다", rows(pg) > n + 3)
    pg.click("#redo"); pg.evaluate("window.__vp.S.shaper.start(); window.__vp.play([[%s, 28]])" % json.dumps(V(0.5, 300))); pg.wait_for_function("() => window.__vp.state() === 'done'", timeout=40000)
    pg.keyboard.type("gfdsa"); check("16초가 차는 순간 치던 자판이 이름 칸에 들어가지 않는다", pg.is_visible("#save-form") and pg.input_value("#pot-name") == "")
    pg.evaluate("document.getElementById('switch-mode').click()"); pg.wait_for_timeout(300); pg.click("#save-form [type=submit]")
    p = pg.evaluate("JSON.parse(localStorage.getItem('vp.pots.v1'))[0]")
    check("건반으로 빚고 마이크로 바꿔도 '건반'으로 남고, 이름을 비우면 번호가 붙는다", p["mode"] == "keys" and p["name"] == "항아리 1", f"{p['mode']} {p['name']}")
    ctx.close()
@group
def draft(b, url):
    """3번: 빚던 것 잃지 않기"""
    ctx = b.new_context(viewport={"width": 1366, "height": 768}); pg = page(ctx, url)
    pg.click("#start-keys"); play(pg, [V(0.6, 300), 2]); pg.click("#finish"); pg.fill("#pot-name", "적던 이름"); n = rows(pg)
    pg.reload(wait_until="networkidle"); pg.click("#resume-yes")
    check("새로 고쳐도 빚던 항아리와 적던 이름을 이어 한다", rows(pg) == n and pg.input_value("#pot-name") == "적던 이름" and pg.is_visible("#save-form"), f"{n}줄")
    pg.click("#redo"); gone = rows(pg); play(pg, [V(0.3, 500), 1]); pg.click("#undo-pot")
    check("다시 빚기를 되돌린다", gone == 0 and rows(pg) == n and pg.input_value("#pot-name") == "적던 이름")
    pg.click("#redo"); hold(pg, "over", "z", 1500); play(pg, [V(0.3, 500), 1]); pg.reload(wait_until="networkidle"); new = pg.inner_text("#resume-text"); pg.click("#resume-yes")
    kept = pg.evaluate("window.__vp.S.shaper.over"); pg.click("#finish"); pg.click("#save-form [type=submit]"); gone = pg.evaluate("Object.keys(localStorage).filter((k) => k.startsWith('vp.draft'))")
    check("버리고 새로 빚었으면 새것만 내밀고, 놀란 시간도 이어진다. 진열장에 놓은 뒤에는 버린 것을 내밀지 않는다", "(1." in new and kept >= 1 and not gone, f"{new} {kept}초 {gone}")
    pg.click("#undo-pot"); two = page(ctx, url); two.click("#start-keys"); play(two, [V(0.4, 400), 1])
    pg.bring_to_front(); pg.click("#save-form [type=submit]"); two.bring_to_front(); save(two, "나 탭")
    check("두 탭에서 저장하면 둘 다 남고 숫자도 함께 바뀐다", stored(two) == ["나 탭", "적던 이름", "항아리 1"] and pg.inner_text("#shelf-count") == "3", stored(two))
    two.evaluate("Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError') }; 0")
    two.click("#redo"); play(two, [V(0.4, 400), 1]); save(two, "못 한 것"); two.wait_for_timeout(5000)
    check("저장에 실패하면 시간이 지나도 성공 문구로 바뀌지 않는다", "저장하지 못했어요" in two.inner_text("#stage-msg") and "적던 이름" in stored(two), two.inner_text("#stage-msg"))
    ctx.close()
    ctx = b.new_context(viewport={"width": 1366, "height": 768}); seed(ctx, [pot(i, f"{i}번", [[0.5, 300, 0.4]] * 12) for i in range(40, 0, -1)])
    pg = page(ctx, url); pg.click("#start-keys"); play(pg, [V(0.6, 300), 1]); save(pg, "마흔한째")
    asked = pg.is_visible("#full-ask") and "'1번'" in pg.inner_text("#full-text") and len(stored(pg)) == 40 and "마흔한째" not in stored(pg)
    pg.click("#full-yes"); check("40개가 차면 먼저 묻고, 고른 뒤에만 가장 오래된 것을 뺀다", asked and stored(pg)[0] == "마흔한째" and "1번" not in stored(pg) and len(stored(pg)) == 40)
    ctx.close()
@group
def mic(b, url):
    """5·8·9·20번: 허락 기다리기, 몰래 자라지 않기, 마이크 끄기"""
    ctx = b.new_context(viewport={"width": 1366, "height": 768}); pg = page(ctx, url)
    pg.evaluate("window.real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); navigator.mediaDevices.getUserMedia = (c) => new Promise((ok) => { window.late = () => real(c).then((s) => { window.tracks = s.getTracks(); ok(s); }); }); 0")
    pg.click("#start-mic"); pg.wait_for_timeout(1200)
    asked = "허용" in pg.inner_text("#asking"); pg.click("#ask-keys"); pg.evaluate("window.late()"); pg.wait_for_function("() => window.tracks")
    pg.wait_for_timeout(300); check("허락을 기다리는 동안 안내가 남고 건반으로 갈 수 있다. 늦게 온 마이크는 바로 끈다", asked and pg.is_visible("#keys") and pg.evaluate("tracks[0].readyState") == "ended")
    pg.evaluate("navigator.mediaDevices.getUserMedia = (c) => real(c).then((s) => { window.tracks = s.getTracks(); return s; }); 0")
    pg.click("#switch-mode"); pg.wait_for_function("() => window.__vp.S.cal", timeout=9000)
    live = pg.evaluate("tracks[0].readyState"); pg.click("#tab-shelf"); play(pg, [V(0.6, 300), 1.5])
    check("진열장을 보는 동안 자라지 않고 마이크도 꺼진다", live == "live" and rows(pg) == 0 and pg.evaluate("tracks[0].readyState") == "ended")
    pg.click("#tab-wheel"); pg.wait_for_function("() => tracks[0].readyState === 'live'"); play(pg, [V(0.6, 300), 1.5]); pg.click("#pause"); pg.wait_for_timeout(300)
    off = pg.evaluate("tracks[0].readyState") == "ended" and "꺼" in pg.inner_text("#mode-line"); pg.click("#pause"); pg.wait_for_function("() => tracks[0].readyState === 'live'")
    check("멈추면 마이크가 꺼지고, 이어 빚으면 고요 맞추기 없이 다시 켜진다", off and pg.is_hidden("#calib") and pg.evaluate("window.__vp.S.phase === 'ready'")); pg.click("#finish")
    check("다 빚으면 마이크가 꺼진다", rows(pg) > 8 and pg.evaluate("tracks[0].readyState") == "ended" and "꺼" in pg.evaluate("document.getElementById('mode-line').textContent"))
    ctx.close()
SIZES = [(360, 740), (390, 844), (768, 1024), (1024, 768), (1366, 768), (1920, 1080)]
AUDIT = """() => {
  const seen = (e) => e.checkVisibility({ visibilityProperty: true }) && e.getBoundingClientRect().width > 1;
  const rgb = (c) => c.match(/[\\d.]+/g).map(Number), lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
  const back = (e) => { let c = [34, 24, 17]; const up = []; for (; e; e = e.parentElement) up.unshift(rgb(getComputedStyle(e).backgroundColor)); for (const [r, g, b, a = 1] of up) c = c.map((v, i) => v * (1 - a) + [r, g, b][i] * a); return c; };
  const low = [...document.querySelectorAll('body *')].filter((e) => seen(e) && !e.closest('svg, .skip') && [...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim())).filter((e) => { const a = lum(rgb(getComputedStyle(e).color).slice(0, 3)), z = lum(back(e)); return (Math.max(a, z) + .05) / (Math.min(a, z) + .05) < 4.5; });
  const small = [...document.querySelectorAll('button, a, summary, select, .seg-opt, input:not([type=radio])')].filter((e) => { const r = e.getBoundingClientRect(); return seen(e) && !e.matches('.skip') && (r.height < 43.5 || r.width < 43.5); });
  return { wide: document.documentElement.scrollWidth - innerWidth, low: low.map((e) => e.textContent.trim().slice(0, 20)), small: small.map((e) => e.id || e.textContent.slice(0, 20)) };
}"""
@group
def layout(b, url, shots=None):
    """6·17·18번과 새 화면: 여섯 너비에서 가로 넘침, 명암비, 44px, 한 화면에 함께 보이기"""
    whole = lambda pg, *ids: pg.evaluate("(ids) => ids.every((s) => { const r = document.querySelector(s).getBoundingClientRect(); return r.height > 0 && r.top >= 0 && r.bottom <= innerHeight + 1; })", list(ids))
    for w, h in SIZES:
        ctx = b.new_context(viewport={"width": w, "height": h}, is_mobile=w < 800, has_touch=w < 800); seed(ctx, [pot(1, "아주 긴 이름을 가진 우리 모둠의 항아리입니다", [[0.8, 300, 0.4]] * 30)])
        pg = page(ctx, url); bad, fit = [], []
        def look(name):
            pg.wait_for_timeout(250); r = pg.evaluate(AUDIT)
            if r["wide"] > 1 or r["low"] or r["small"]: bad.append((name, r))
            if shots and w in (390, 1366, 1920) and name in ("predict", "result"): pg.screenshot(path=os.path.join(shots, f"w{w}-{name}.png"))
        look("start"); fit.append(whole(pg, "#start-mic", "#start-keys", "#start-predict"))
        pg.click("#start-predict"); pg.fill("#predict-w", "1.2"); pg.fill("#predict-d", "0.7"); look("predict")
        for v in ("2.4", "0.84"): pg.fill("#predict-w", v); pg.wait_for_timeout(2500); fit.append(pg.evaluate(INK))
        pg.fill("#predict-w", "1.2")
        pg.click("#predict-mic"); pg.wait_for_function("() => window.__vp.S.cal", timeout=9000); play(pg, [V(0.5, 300), 1]); fit.append(whole(pg, "#wheel-stage", "#g-loud", "#g-pitch", "#pause", "#finish")); look("mic")
        pg.click("#switch-mode"); play(pg, [V(0.85, 300), 1.5]); pg.evaluate("scrollTo(0, 0)"); fit.append(whole(pg, "#wheel-stage", "#keys-row", "#g-loud", "#pause", "#finish")); look("keys")
        pg.click("#finish"); fit.append(w < 1000 or whole(pg, "#save-form [type=submit]")); look("result")
        pg.fill("#pot-why", "크게 내서 넓어졌어요"); pg.click("#save-form [type=submit]"); pg.click("#tab-shelf"); pg.click(".pred summary"); look("shelf"); pg.click("#tab-kiln"); look("kiln")
        check(f"{w}×{h}: 가로 넘침 0, 명암비 4.5:1, 44px", not bad, bad[:2] or "")
        check(f"{w}×{h}: 예측 점선 전체, 돌림판·바늘·단추가 한 화면에, 놓기 단추가 잘리지 않는다", all(fit), fit)
        ctx.close()
@group
def predict(b, url):
    """새 기능: 예측 틀"""
    ctx = b.new_context(viewport={"width": 1366, "height": 768}); pg = page(ctx, url)
    pg.click("#start-predict"); pg.click("#predict-keys"); check("예측: 막대를 정하지 않으면 시작하지 않고 무엇을 할지 알려 준다", pg.is_visible("#predict-card") and "움직이지 않은 막대" in pg.inner_text("#predict-hint"))
    pg.fill("#predict-w", "1.2"); pg.fill("#predict-d", "0.7"); pg.click("#predict-keys"); play(pg, [V(0.9, 150), 3])
    ink = pg.evaluate("(() => { const c = document.getElementById('mold'); return c.getContext('2d').getImageData(0, 0, c.width, c.height).data.filter((v, i) => i % 4 === 3 && v > 200).length; })()")
    check("예측: 빚는 동안 점선이 겹쳐 보인다", pg.is_visible("#mold") and ink > 500, f"{ink}px")
    pg.click("#finish"); says = pg.inner_text("#predict-says"); pg.fill("#pot-why", "크게 냈더니 넓어졌어요"); pg.click("#save-form [type=submit]")
    check("예측: 결과를 사실대로 견준다", "예측보다 넓어요" in says and "예측보다 성겨요" in says and "큰 소리, 낮은 음" in says, says.replace("\n", " / "))
    pg.click("#new-predict"); pg.fill("#predict-w", "2.0"); pg.fill("#predict-d", "0.2"); pg.click("#predict-keys")
    check("예측하고 빚으려는 참에는 새 판이 와도 다시 읽지 않는다(손대지 않은 지 10분까지)", pg.evaluate("document.documentElement.dataset.work") == "ready")
    pg.click("#tab-kiln"); check("예측이 있어도 굽기에서는 항아리가 제 크기로 보인다", pg.evaluate("window.__vp.S.mold !== null && window.__vp.extra() === null")); pg.click("#tab-wheel")
    hold(pg, "over", "z", 5000); hold(pg, "soft", "z", 1200); pg.click("#finish"); says = pg.inner_text("#predict-says"); pg.fill("#pot-name", "가"); pg.click("#save-form [type=submit]")
    check("너무 크게 5초 낸 것을 빼놓지 않고 말한다", "너무 큰 소리도 5." in says and "흙에 새겨진 것은 작은 소리, 낮은 음" in says, says.splitlines()[-1])
    pg.click("#redo"); hold(pg, "mid", "z", 2500); save(pg, "나"); pg.click("#tab-shelf")
    for i in (0, 1): pg.locator(".pick-btn").nth(i).click()
    says = pg.inner_text("#compare-says"); check("보통 소리 항아리를 더 큰 소리라고 하지 않는다", "더 큰 소리를 낸" not in says and "가장 큰 소리를 낸 쪽: '가'" in says, says.replace("\n", " / "))
    pg.click("[data-id] .pred summary"); check("진열장 카드에도 너무 큰 소리가 남는다", "너무 큰 소리도 5." in pg.inner_text(".pred >> nth=0"))
    pg.reload(wait_until="networkidle"); pg.click("#tab-shelf"); pg.locator(".pred summary").last.click()
    check("예측: 진열장 카드에서 예측과 까닭을 다시 본다", all(x in pg.locator(".pred").last.inner_text() for x in ("작고 높은 소리", "크게 냈더니 넓어졌어요")))
    ctx.close()
@group
def rest(b, url):
    """7·10·19번: 3D가 안 되는 기기, 쉴 때 그리기 멈춤, 고요 맞추기 읽어 주기"""
    ctx = b.new_context(viewport={"width": 1366, "height": 768}); ctx.add_init_script("window.draws = 0; for (const k of ['drawElements', 'drawArrays']) { const f = WebGL2RenderingContext.prototype[k]; WebGL2RenderingContext.prototype[k] = function (...a) { window.draws++; return f.apply(this, a); }; }")
    pg = page(ctx, url); drawn = pg.evaluate("draws"); pg.wait_for_timeout(9000); a = pg.evaluate("draws"); pg.wait_for_timeout(1500); z = pg.evaluate("draws")
    pg.click("#start-keys"); pg.wait_for_timeout(500)
    check("쉴 때는 그리지 않고, 손대면 다시 그린다", drawn > 0 and z == a and pg.evaluate("draws") > z, f"쉬는 1.5초 동안 {z - a}번")
    ctx.close()
    ctx = b.new_context(viewport={"width": 1366, "height": 768}); ctx.add_init_script("HTMLCanvasElement.prototype.getContext = ((f) => function (t, ...a) { return /webgl/.test(t) ? null : f.call(this, t, ...a); })(HTMLCanvasElement.prototype.getContext)")
    seed(ctx, [pot(1, "하나", [[0.8, 300, 0.4]] * 30)]); pg = page(ctx, url, watch=False); pg.click("#tab-shelf"); shelf = pg.locator(".pot-card").count(); pg.click("#tab-wheel")
    check("3D가 안 되는 기기: 까닭과 고칠 길을 말하고 진열장은 열린다", "그래픽 가속" in pg.inner_text("#no-3d") and pg.is_disabled("#start-mic") and shelf == 1)
    ctx.close()

def run_groups(names, shots=None):
    gl = ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--disable-component-update", "--disable-background-networking", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"]
    chrome = "/usr/bin/google-chrome" if os.path.exists("/usr/bin/google-chrome") else None
    if shots: os.makedirs(shots, exist_ok=True)
    with site(ROOT) as url, sync_playwright() as p:
        b = p.chromium.launch(executable_path=chrome, args=gl)
        for n in names:
            print(f"[{n}]", flush=True)
            GROUPS[n](b, url + "?nosw&e2e", **({"shots": shots} if n == "layout" else {}))
        b.close()
    check(f"[{' '.join(names)}] 콘솔 오류 0, 바깥 요청 0", not errors and not external, "; ".join([*errors, *external][:4]))
    return results
