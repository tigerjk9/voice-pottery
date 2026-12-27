// 돌림판 장면(three.js): 저녁 공방 조명, 도는 물레 머리, 항아리 겉면.
// 항아리 그물은 미리 크게 잡아 둔 배열에 매번 다시 써 넣는다(자랄 때마다 새 그물을 만들지 않는다).
import * as THREE from '../vendor/three.module.min.js';
import { writeSurface, surfaceSize, MAX_POINTS, lumpProfile } from './geometry.js';
import { glazeById } from './pot.js';

const SEGMENTS = 72;
const HEAD_R = 1.05;
const HEAD_TOP = 0.0;

/** 흙 알갱이·물레 자국 무늬(밝기 지도). speck: 0~1 */
function speckTexture(speck, seed = 1) {
  const S = 512;
  const c = document.createElement('canvas');
  c.width = S; c.height = S;
  const g = c.getContext('2d');
  g.fillStyle = 'rgb(236,236,236)';
  g.fillRect(0, 0, S, S);
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  // 물레 자국: 가로로 아주 옅은 줄
  for (let y = 0; y < S; y += 2) {
    const v = 236 + (rnd() - 0.5) * 18 * speck;
    g.fillStyle = `rgb(${v},${v},${v})`;
    g.fillRect(0, y, S, 2);
  }
  // 알갱이
  const n = Math.round(2600 * speck);
  for (let i = 0; i < n; i++) {
    const x = rnd() * S, y = rnd() * S, r = 0.6 + rnd() * 1.6;
    const dark = rnd() < 0.75;
    const v = dark ? 150 + rnd() * 50 : 250;
    g.fillStyle = `rgba(${v},${v - 6},${v - 14},${0.35 + rnd() * 0.5})`;
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(3, 2);
  t.anisotropy = 4;
  return t;
}

/** 물레 머리 윗면: 동심원 자국과 젖은 흙 얼룩(돌아가는 게 보이게) */
function headTexture() {
  const S = 512;
  const c = document.createElement('canvas');
  c.width = S; c.height = S;
  const g = c.getContext('2d');
  g.fillStyle = '#6a5442';
  g.fillRect(0, 0, S, S);
  for (let r = 8; r < S / 2; r += 6) {
    g.strokeStyle = `rgba(${r % 18 ? '40,28,20' : '140,112,88'},${0.12 + (r % 5) * 0.03})`;
    g.lineWidth = 2;
    g.beginPath(); g.arc(S / 2, S / 2, r, 0, Math.PI * 2); g.stroke();
  }
  // 흙 얼룩 몇 개(비대칭이라 도는 것이 보인다)
  for (const [a, d, w] of [[0.4, 150, 40], [2.3, 190, 26], [4.1, 120, 30], [5.2, 210, 18]]) {
    g.fillStyle = 'rgba(160,120,90,0.45)';
    g.beginPath(); g.ellipse(S / 2 + Math.cos(a) * d, S / 2 + Math.sin(a) * d, w, w * 0.55, a, 0, Math.PI * 2); g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** 은은한 반사를 위한 작은 '공방' 환경(따뜻한 창과 전등 몇 개) */
function workshopEnvironment(renderer) {
  const env = new THREE.Scene();
  const room = new THREE.Mesh(new THREE.BoxGeometry(10, 6, 10), new THREE.MeshBasicMaterial({ color: 0x1d140e, side: THREE.BackSide }));
  env.add(room);
  const panel = (color, w, h, x, y, z, ry = 0, rx = 0) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }));
    m.position.set(x, y, z); m.rotation.y = ry; m.rotation.x = rx;
    env.add(m);
  };
  panel(0xffd6a0, 3.2, 1.6, -3.5, 2.2, 1, Math.PI / 2);      // 왼쪽 창
  panel(0xffc27a, 2.6, 2.6, 0, 2.95, 0, 0, Math.PI / 2);     // 천장 전등
  panel(0x7a5638, 4, 1.2, 3.8, 1.2, -1, -Math.PI / 2);       // 오른쪽 벽 반사
  panel(0xfff0dc, 1.2, 0.8, 1.5, 2.6, -4.9);                  // 뒤쪽 작은 등
  const pm = new THREE.PMREMGenerator(renderer);
  const rt = pm.fromScene(env, 0.04);
  pm.dispose();
  return rt.texture;
}

/** 장면 하나(돌림판 화면과 진열장 썸네일이 같이 쓴다) */
export class Studio {
  constructor(renderer, { withWheel = true } = {}) {
    this.renderer = renderer;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const scene = (this.scene = new THREE.Scene());
    scene.environment = workshopEnvironment(renderer);
    scene.environmentIntensity = 0.55;

    scene.add(new THREE.HemisphereLight(0xffe3c4, 0x2b1a10, 0.5));
    const key = new THREE.DirectionalLight(0xffe0c2, 2.1);
    key.position.set(-3.2, 5.2, 3.4);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.left = -3; key.shadow.camera.right = 3; key.shadow.camera.top = 4; key.shadow.camera.bottom = -2;
    key.shadow.bias = -0.0008;
    key.shadow.normalBias = 0.02;
    key.shadow.radius = 4;
    scene.add(key);
    const rim = new THREE.DirectionalLight(0xffa860, 1.3);
    rim.position.set(3.5, 2.8, -3.2);
    scene.add(rim);
    const fill = new THREE.DirectionalLight(0xc9a27e, 0.35);
    fill.position.set(2.5, 1.0, 4);
    scene.add(fill);

    this.spin = new THREE.Group();
    scene.add(this.spin);

    if (withWheel) {
      const headMat = new THREE.MeshStandardMaterial({ color: 0x8a7663, roughness: 0.55, metalness: 0.15, map: headTexture() });
      const sideMat = new THREE.MeshStandardMaterial({ color: 0x4a3a2e, roughness: 0.5, metalness: 0.3 });
      const head = new THREE.Mesh(new THREE.CylinderGeometry(HEAD_R, HEAD_R * 0.97, 0.12, 96), [sideMat, headMat, sideMat]);
      head.position.y = HEAD_TOP - 0.06;
      head.receiveShadow = true;
      this.spin.add(head);
      // 물받이(돌지 않음)
      const pan = new THREE.Mesh(
        new THREE.LatheGeometry([new THREE.Vector2(1.25, -0.32), new THREE.Vector2(1.7, -0.3), new THREE.Vector2(1.78, 0.02), new THREE.Vector2(1.83, 0.03), new THREE.Vector2(1.84, -0.4)], 96),
        new THREE.MeshStandardMaterial({ color: 0x33261d, roughness: 0.7, metalness: 0.05, side: THREE.DoubleSide }),
      );
      pan.receiveShadow = true;
      scene.add(pan);
      const basin = new THREE.Mesh(new THREE.CircleGeometry(1.72, 72), new THREE.MeshStandardMaterial({ color: 0x281d16, roughness: 0.9 }));
      basin.rotation.x = -Math.PI / 2; basin.position.y = -0.3; basin.receiveShadow = true;
      scene.add(basin);
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.3, 24), sideMat);
      shaft.position.y = -0.27;
      scene.add(shaft);
    } else {
      const floor = new THREE.Mesh(new THREE.CircleGeometry(3, 48), new THREE.ShadowMaterial({ opacity: 0.35 }));
      floor.rotation.x = -Math.PI / 2; floor.position.y = 0.001; floor.receiveShadow = true;
      scene.add(floor);
    }

    // 항아리 그물(미리 넉넉히)
    const size = surfaceSize(MAX_POINTS, SEGMENTS);
    const geo = (this.geo = new THREE.BufferGeometry());
    const mk = (n, k) => { const a = new THREE.BufferAttribute(new Float32Array(n * k), k); a.setUsage(THREE.DynamicDrawUsage); return a; };
    geo.setAttribute('position', mk(size.vertices, 3));
    geo.setAttribute('normal', mk(size.vertices, 3));
    geo.setAttribute('color', mk(size.vertices, 3));
    geo.setAttribute('uv', mk(size.vertices, 2));
    const idx = new THREE.BufferAttribute(new Uint32Array(size.indices), 1);
    idx.setUsage(THREE.DynamicDrawUsage);
    geo.setIndex(idx);
    this.out = {
      position: geo.attributes.position.array, normal: geo.attributes.normal.array,
      color: geo.attributes.color.array, uv: geo.attributes.uv.array, index: idx.array,
    };
    this.textures = new Map();
    this.mat = new THREE.MeshPhysicalMaterial({ vertexColors: true, color: 0xa3785a, roughness: 0.9 });
    this.pot = new THREE.Mesh(geo, this.mat);
    this.pot.castShadow = true;
    this.pot.receiveShadow = true;
    this.pot.position.y = HEAD_TOP;
    this.spin.add(this.pot);
    this.glazeId = null;
    this.glazeAnim = null;
    this.extent = { h: 0.5, w: 1.1 };
    this.setProfile(lumpProfile());
    this.setGlaze('clay', false, true);
  }

  setProfile(pts) {
    const c = writeSurface(pts, SEGMENTS, this.out);
    const g = this.geo;
    for (const k of ['position', 'normal', 'color', 'uv']) {
      const a = g.attributes[k];
      a.clearUpdateRanges?.();
      a.addUpdateRange?.(0, c.vertexCount * a.itemSize);
      a.needsUpdate = true;
    }
    g.index.clearUpdateRanges?.();
    g.index.addUpdateRange?.(0, c.indexCount);
    g.index.needsUpdate = true;
    g.setDrawRange(0, c.indexCount);
    let h = 0, w = 0;
    for (const p of pts) { if (p.y > h) h = p.y; if (2 * (p.r + (p.amp || 0)) > w) w = 2 * (p.r + (p.amp || 0)); }
    this.extent = { h, w };
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, h / 2, 0), Math.hypot(h / 2, w / 2) + 0.05);
    g.boundingBox = new THREE.Box3(new THREE.Vector3(-w / 2, 0, -w / 2), new THREE.Vector3(w / 2, h, w / 2));
  }

  texFor(glaze) {
    const key = glaze.speck > 0.3 ? 'clay' : 'glaze';
    if (!this.textures.has(key)) this.textures.set(key, speckTexture(key === 'clay' ? 0.9 : 0.22, key === 'clay' ? 7 : 3));
    return this.textures.get(key);
  }

  /** 유약 바꾸기. animate면 가마에서 익듯 천천히 바뀐다. */
  setGlaze(id, animate = false, force = false) {
    const gz = glazeById(id);
    if (!force && gz.id === this.glazeId) return;
    this.glazeId = gz.id;
    const target = { color: new THREE.Color(gz.color), roughness: gz.roughness, clearcoat: gz.clearcoat, sheen: gz.sheen };
    this.mat.map = this.texFor(gz);
    this.mat.clearcoatRoughness = 0.18;
    this.mat.sheenColor = new THREE.Color(0xffe0c0);
    this.mat.needsUpdate = true;
    if (!animate) {
      this.mat.color.copy(target.color);
      this.mat.roughness = target.roughness;
      this.mat.clearcoat = target.clearcoat;
      this.mat.sheen = target.sheen;
      this.mat.emissive.setRGB(0, 0, 0);
      this.glazeAnim = null;
      return;
    }
    this.glazeAnim = {
      t: 0, dur: 1.6,
      from: { color: this.mat.color.clone(), roughness: this.mat.roughness, clearcoat: this.mat.clearcoat, sheen: this.mat.sheen },
      to: target,
    };
  }

  step(dt) {
    const a = this.glazeAnim;
    if (!a) return;
    a.t = Math.min(a.dur, a.t + dt);
    const k = a.t / a.dur;
    const e = k * k * (3 - 2 * k);
    this.mat.color.copy(a.from.color).lerp(a.to.color, e);
    this.mat.roughness = a.from.roughness + (a.to.roughness - a.from.roughness) * e;
    this.mat.clearcoat = a.from.clearcoat + (a.to.clearcoat - a.from.clearcoat) * e;
    this.mat.sheen = a.from.sheen + (a.to.sheen - a.from.sheen) * e;
    // 가마 불빛: 가운데쯤 가장 붉게 달아오른다
    const glow = Math.sin(Math.PI * k) * 0.55;
    this.mat.emissive.setRGB(glow, glow * 0.38, glow * 0.08);
    if (a.t >= a.dur) { this.mat.emissive.setRGB(0, 0, 0); this.glazeAnim = null; }
  }
}

/** 돌림판 화면: 캔버스 하나, 카메라, 돌리기, 두드리기 판정, 사진 찍기 */
export class Wheel {
  constructor(canvas, { reducedMotion = false } = {}) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.setClearColor(0x000000, 0);
    this.studio = new Studio(this.renderer);
    this.camera = new THREE.PerspectiveCamera(30, 1, 0.1, 60);
    this.look = new THREE.Vector3(0, 0.4, 0);
    this.camDist = 6;
    this.camGoal = { dist: 6, y: 0.4 };
    this.reducedMotion = reducedMotion;
    this.speed = 0;          // 지금 도는 빠르기(라디안/초)
    this.speedGoal = 0;
    this.stale = true;       // 다시 그릴 것이 있음
    this.minExtent = null;   // 예측 틀처럼 항아리 말고도 화면에 담을 크기 { h, w }
    this.onRender = null;
    this.wobbleT = 0;
    this.shift = 0;          // 화면 가로 비율만큼 항아리를 오른쪽으로(첫 화면 안내 카드 옆에 보이게)
    this.shiftGoal = 0;
    this.room = 1;           // 안내 카드에 가리지 않는 화면 폭의 비율
    this.ray = new THREE.Raycaster();
    canvas.addEventListener('webglcontextrestored', () => { this.stale = true; });
    this.resize();
    this.fit(true);
  }

  setReducedMotion(on) { this.reducedMotion = on; }
  setMinExtent(e) { this.minExtent = e; this.stale = true; this.fit(false); }
  /** 도는 빠르기: fast(빚는 중) · slow(다 빚음) · stop */
  setSpin(mode) {
    const base = mode === 'fast' ? 1.5 : mode === 'slow' ? 0.5 : 0;
    this.speedGoal = this.reducedMotion ? Math.min(base, 0.15) : base;
  }

  setProfile(pts) { this.studio.setProfile(pts); this.stale = true; this.fit(false); }
  setGlaze(id, animate) { this.stale = true; this.studio.setGlaze(id, animate && !this.reducedMotion); }

  /** 항아리가 화면에 꽉 차되 넘치지 않게 카메라 거리를 고른다. */
  fit(now) {
    const { h, w } = this.studio.extent;
    const H = Math.max(h, 0.5, this.minExtent?.h ?? 0), W = Math.max(w, 1.2, HEAD_R * 1.6, this.minExtent?.w ?? 0);
    const fov = (this.camera.fov * Math.PI) / 180;
    const aspect = this.camera.aspect || 1;
    const halfH = H * 0.5 + 0.38;
    const halfW = W * 0.5 + 0.22;
    const dist = Math.max(halfH / Math.tan(fov / 2), halfW / (Math.tan(fov / 2) * aspect * this.room)) * 1.08;
    this.camGoal = { dist: Math.max(3.2, dist), y: H * 0.42 };
    if (now) { this.camDist = this.camGoal.dist; this.look.y = this.camGoal.y; }
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(r.width)), h = Math.max(1, Math.round(r.height));
    if (this.size && this.size.w === w && this.size.h === h) return;
    this.size = { w, h };
    this.stale = true;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.fit(true);
  }

  wobble() { if (!this.reducedMotion) this.wobbleT = 0.9; }
  setShift(frac, room = 1) { this.shiftGoal = frac; if (room !== this.room) { this.room = room; this.stale = true; this.fit(false); } }

  /** 돌림판 가운데 세운 판 위의 점(x, y) → 캔버스 안 자리(CSS px) */
  project(x, y) {
    const v = new THREE.Vector3(x, y + HEAD_TOP, 0).project(this.camera);
    return { x: ((v.x + 1) / 2) * this.size.w, y: ((1 - v.y) / 2) * this.size.h };
  }

  /** 움직이는 것도 바뀐 것도 없으면 그리지 않는다(쉬는 동안 배터리를 아끼게). */
  get resting() {
    return !this.stale && this.speed === 0 && this.speedGoal === 0 && !this.studio.glazeAnim && this.wobbleT <= 0
      && Math.abs(this.camGoal.dist - this.camDist) < 0.004 && Math.abs(this.camGoal.y - this.look.y) < 0.002 && Math.abs(this.shiftGoal - this.shift) < 0.001;
  }

  tick(dt) {
    this.resize();
    if (this.resting) return;
    this.stale = false;
    this.speed += (this.speedGoal - this.speed) * (1 - Math.exp(-dt * 6));
    if (Math.abs(this.speedGoal - this.speed) < 0.01) this.speed = this.speedGoal;
    this.studio.spin.rotation.y += this.speed * dt;
    this.studio.step(dt);
    const k = 1 - Math.exp(-dt * 3);
    this.camDist += (this.camGoal.dist - this.camDist) * k;
    this.look.y += (this.camGoal.y - this.look.y) * k;
    const elev = 0.24;
    this.camera.position.set(0, this.look.y + Math.sin(elev) * this.camDist, Math.cos(elev) * this.camDist);
    this.camera.lookAt(this.look);
    this.shift += (this.shiftGoal - this.shift) * (this.reducedMotion ? 1 : k);
    if (Math.abs(this.shift) > 0.002) {
      const { w, h } = this.size;
      this.camera.setViewOffset(w, h, -this.shift * w, 0, w, h);
    } else if (this.camera.view?.enabled) this.camera.clearViewOffset();
    if (this.wobbleT > 0) {
      this.wobbleT = Math.max(0, this.wobbleT - dt);
      const s = Math.sin(this.wobbleT * 50) * 0.012 * (this.wobbleT / 0.9);
      this.studio.pot.scale.set(1 + s, 1 - s * 0.5, 1 + s);
    } else this.studio.pot.scale.set(1, 1, 1);
    this.renderer.render(this.studio.scene, this.camera);
    this.onRender?.();
  }

  /** 화면 좌표가 항아리 위인가 */
  hit(clientX, clientY) {
    const r = this.canvas.getBoundingClientRect();
    const v = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(v, this.camera);
    return this.ray.intersectObject(this.studio.pot, false).length > 0;
  }

  /** 지금 화면을 사진으로(아래에 이름표). 돌려주는 값: 2D 캔버스 */
  photo(caption) {
    this.renderer.render(this.studio.scene, this.camera);
    const src = this.canvas;
    const W = src.width, H = src.height;
    const fs = Math.round(Math.max(22, Math.min(W * 0.045, H * 0.06)));
    const band = Math.round(fs * 3.4), pad = Math.round(fs * 0.8);
    const c = document.createElement('canvas');
    c.width = W; c.height = H + band;
    const g = c.getContext('2d');
    const bg = g.createRadialGradient(W / 2, H * 0.45, H * 0.05, W / 2, H * 0.5, H * 0.75);
    bg.addColorStop(0, '#47321f'); bg.addColorStop(1, '#1b130d');
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    g.drawImage(src, 0, 0);
    g.fillStyle = '#efe3d1'; g.fillRect(0, H, W, band);
    g.fillStyle = '#2a1d14';
    const FONT = "SUITE, 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif";
    g.textBaseline = 'middle';
    // 이름 한 줄, 유약·날짜 한 줄. 긴 이름은 들어갈 만큼 글자를 줄이고, 그래도 넘치면 끝을 줄인다.
    const line = (text, weight, size, y) => {
      g.font = `${weight} ${size}px ${FONT}`;
      const fit = Math.max(0.7, Math.min(1, (W - 2 * pad) / g.measureText(text).width));
      g.font = `${weight} ${Math.floor(size * fit)}px ${FONT}`;
      let t = text;
      while (t.length > 1 && g.measureText(t).width > W - 2 * pad) t = `${t.slice(0, -2)}…`;
      g.fillText(t, pad, y);
    };
    line(caption.title, 800, fs, H + band * 0.34);
    line(caption.detail, 500, Math.round(fs * 0.7), H + band * 0.72);
    return c;
  }
}

/** 진열장 썸네일: 따로 작은 렌더러 하나로 항아리마다 한 장씩 찍는다. */
export class ThumbCamera {
  constructor(w = 280, h = 320) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = w; this.canvas.height = h;
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(w, h, false);
    this.renderer.setClearColor(0x000000, 0);
    this.studio = new Studio(this.renderer, { withWheel: false });
    this.camera = new THREE.PerspectiveCamera(28, w / h, 0.1, 60);
  }

  /** 모든 항아리를 같은 눈금으로 찍는다(진열장에서 크기를 견줄 수 있게). maxH·maxW: 진열장 전체의 최대 */
  shoot(pts, glazeId, scaleRef) {
    const st = this.studio;
    st.setProfile(pts);
    st.setGlaze(glazeId, false);
    st.spin.rotation.y = 0.6;
    const H = Math.max(scaleRef.h, 0.6), W = Math.max(scaleRef.w, 1.0);
    const fov = (this.camera.fov * Math.PI) / 180;
    const dist = Math.max((H * 0.5 + 0.2) / Math.tan(fov / 2), (W * 0.5 + 0.15) / (Math.tan(fov / 2) * this.camera.aspect)) * 1.06;
    const elev = 0.2;
    const ly = H * 0.47;
    this.camera.position.set(0, ly + Math.sin(elev) * dist, Math.cos(elev) * dist);
    this.camera.lookAt(0, ly, 0);
    this.renderer.render(st.scene, this.camera);
    return this.canvas.toDataURL('image/png');
  }
}
