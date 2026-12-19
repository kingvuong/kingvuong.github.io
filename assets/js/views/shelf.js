// The 3D shelf: an IKEA KALLAX 4x2 on its underframe, with every record standing
// spine-out in its cubby. Pick a cubby to flip through it; the current record
// slides out and turns to face you.
import * as THREE from 'three';
import { RoomEnvironment } from 'three';
import { SEVEN_INCH_CUBBIES, FAMILY, fmtDuration, artURL } from '../data.js';
import { esc, playButton, wirePlayButtons, toast, icon, tintStyle, tintOf, setAmbient } from '../ui.js';
import { play, stop, onAudio, onProgress, state as audioState } from '../audio.js';
import { pushOp, pendingOps, hasToken, autoSaveOn } from '../github.js';

// ---- real-world sizes in centimetres (KALLAX 147 x 77 x 39, underframe adds 17)
const W = 147, H = 77, D = 39, T = 3.9, t = 1.6, CUBE = 33.5, LEGS = 17;
const LP = 31.4, SEVEN = 18;
const FRONT = D / 2;
const cubbyOf = (n) => {
  const i = +n - 1, c = i % 4, r = Math.floor(i / 4); // 1-4 top row, 5-8 bottom row
  const x0 = -W / 2 + T + c * (CUBE + t);
  const y0 = LEGS + T + (1 - r) * (CUBE + t);
  return { x0, y0, cx: x0 + CUBE / 2, cy: y0 + CUBE / 2 };
};
const WALL_Z = -24;
const damp = (cur, target, k, dt) => cur + (target - cur) * (1 - Math.exp(-k * dt));

export async function createShelf(root, app) {
  root.innerHTML = '<div class="loading">Setting up the shelf…</div>';
  const canvas = document.createElement('canvas');
  let renderer;
  try {
    // Multisampling is wasted on high-density screens, where pixels are already tiny.
    renderer = new THREE.WebGLRenderer({ canvas, antialias: devicePixelRatio < 1.5, powerPreference: 'high-performance', stencil: false });
  } catch (e) {
    root.innerHTML = `<div class="webgl-missing"><h2>3D isn't available here</h2><p class="lede">This browser couldn't start WebGL. Everything else works: <a href="#/records">browse the records</a>.</p></div>`;
    return { show() {}, hide() {}, setModel() {} };
  }
  // spines are drawn with the site's typeface, so make sure it has arrived (but don't wait long)
  await Promise.race([document.fonts?.load('600 17px "Plus Jakarta Sans"'), new Promise((r) => setTimeout(r, 1500))]).catch(() => {});
  root.innerHTML = '';
  root.appendChild(canvas);
  const ui = document.createElement('div');
  ui.className = 'shelf-ui';
  root.appendChild(ui);

  app.shelfRenderer = renderer; // for debugging in the console
  // Resolution adapts to the device: it starts at the screen's density (capped)
  // and steps down if frames take too long, back up when there's headroom.
  const maxDpr = Math.min(devicePixelRatio, 1.75);
  let dpr = maxDpr;
  renderer.setPixelRatio(dpr);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  // Shadows are only redrawn when something in the scene moves, not when the camera does.
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#081016');
  scene.fog = new THREE.Fog('#081016', 420, 950);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.35;

  const camera = new THREE.PerspectiveCamera(38, 1, 1, 2000);
  const maxAniso = renderer.capabilities.getMaxAnisotropy();

  // ------------------------------------------------------------ room
  const wall = buildRoom(scene, maxAniso);
  const shelfGroup = buildKallax(maxAniso);
  scene.add(shelfGroup);
  const lampLight = buildLamp(scene);
  const turntable = buildTurntable(scene);

  // lights
  scene.add(new THREE.HemisphereLight('#d6e6f2', '#0b1218', 0.6));
  const key = new THREE.DirectionalLight('#f4f8ff', 2.3);
  key.position.set(-120, 260, 220);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -130, right: 130, top: 170, bottom: -30, near: 50, far: 700 });
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.6;
  scene.add(key);
  const fill = new THREE.DirectionalLight('#8fc6e6', 0.45);
  fill.position.set(200, 80, 160);
  scene.add(fill);

  // The afterglow, in 3D: a soft glow on the wall behind the shelf, in the colour
  // of whichever record is out. It's part of the wall itself (an emissive map), so
  // there's no extra layer to draw or to flicker against the picture disc.
  const glow = wall.material;
  const washTarget = new THREE.Color();
  const hslColor = (css, target, scale = 1) => {
    const m = /hsl\((\d+) (\d+)% (\d+)%\)/.exec(css);
    if (m) target.setHSL(+m[1] / 360, +m[2] / 100, +m[3] / 100, THREE.SRGBColorSpace);
    else target.set(css);
    return target.multiplyScalar(scale);
  };
  const setWash = (rec) => { hslColor(tintOf(rec).vivid, washTarget, 0.3); invalidate(); };
  hslColor(tintOf(null).vivid, glow.emissive, 0.3);
  washTarget.copy(glow.emissive);

  // ------------------------------------------------------------ records
  // Covers are decoded off the main thread (ImageBitmap) so flipping never stutters
  // while a new cover loads. The 640px webp copy is used, falling back to the original.
  const bitmaps = typeof createImageBitmap === 'function';
  const bmpLoader = bitmaps ? new THREE.ImageBitmapLoader().setOptions({ imageOrientation: 'flipY', premultiplyAlpha: 'none' }) : null;
  const imgLoader = new THREE.TextureLoader();
  const texCache = new Map();
  const coverTex = (src, fallback) => {
    if (!src) src = fallback;
    if (texCache.has(src)) return texCache.get(src);
    const tx = new THREE.Texture();
    tx.colorSpace = THREE.SRGBColorSpace;
    tx.anisotropy = Math.min(8, maxAniso);
    texCache.set(src, tx);
    const done = (img) => { tx.image = img; tx.flipY = !bitmaps; tx.needsUpdate = true; invalidate(); };
    const viaImg = (url) => imgLoader.load(artURL(url), (t) => { tx.flipY = true; tx.image = t.image; tx.needsUpdate = true; invalidate(); });
    if (bmpLoader) {
      bmpLoader.load(artURL(src), done, undefined, () => {
        if (fallback && fallback !== src) bmpLoader.load(artURL(fallback), done, undefined, () => viaImg(fallback));
      });
    } else viaImg(src);
    return tx;
  };
  const recCover = (rec) => coverTex(rec.cover, rec.art);
  const recSmall = (rec) => coverTex(rec.small, rec.thumb || rec.art);

  // Only draw when something changes: an idle shelf costs nothing, and the
  // animation loop stops altogether until there's something to do.
  let needsRender = true;
  let shadowsDirty = true;
  let raf = 0;
  let visible = false;
  let model = app.model;
  let recGroup = null;
  let recInst = null;      // every record is one instance of a single box mesh
  let items = [];          // one per shelved record
  let byCubby = new Map(); // cubby -> items in shelf order
  let wallItem = null;
  const hitBoxes = [];

  // One material for all records: the spine face (+z) shows its slot in the
  // spine atlas, every other face is the record's own colour.
  const recMat = new THREE.MeshStandardMaterial({ roughness: 0.72 });
  recMat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aSpine;\nvarying float vSpine;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvSpine = step(0.5, normal.z);\n#ifdef USE_MAP\nvMapUv = aSpine.xy + uv * aSpine.zw;\n#endif');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vSpine;')
      .replace('#include <map_fragment>', '#ifdef USE_MAP\nif (vSpine > 0.5) diffuseColor *= texture2D(map, vMapUv);\n#endif')
      .replace('#include <color_fragment>', '#if defined( USE_COLOR )\nif (vSpine < 0.5) diffuseColor.rgb *= vColor.rgb;\n#endif');
  };
  const unitBox = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);

  // Covers are only drawn for the record that's out (and the one going back in).
  const discMat = new THREE.MeshStandardMaterial({ color: '#0b0b0b', roughness: 0.32, metalness: 0.1, map: grooveTexture() });
  const overlays = [makeOverlay(), makeOverlay()];
  function makeOverlay() {
    const g = new THREE.Group();
    const cover = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshStandardMaterial({ roughness: 0.55 }));
    cover.rotation.y = Math.PI / 2;
    cover.castShadow = true;
    const disc = new THREE.Group();
    const vinyl = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.48, 0.12, 64), discMat);
    vinyl.rotation.z = Math.PI / 2;
    const label = new THREE.Mesh(new THREE.CircleGeometry(0.48 * 0.34, 48), new THREE.MeshStandardMaterial({ roughness: 0.6 }));
    label.position.x = 0.07;
    label.rotation.y = Math.PI / 2;
    disc.add(vinyl, label);
    g.add(cover, disc);
    g.visible = false;
    scene.add(g);
    return { g, cover, disc, vinyl, label, item: null };
  }
  function attachOverlay(o, item) {
    o.item = item;
    if (!item) { o.g.visible = false; return; }
    const s = item.size;
    o.cover.material.map = recCover(item.rec);
    o.cover.material.needsUpdate = true;
    o.cover.scale.set(s, s, 1);
    o.cover.position.set(item.th / 2 + 0.05, s / 2, 0);
    o.vinyl.scale.set(s, 1, s);
    o.label.scale.set(s, s, 1);
    o.label.material.map = recSmall(item.rec);
    o.label.material.needsUpdate = true;
    o.disc.position.y = s / 2;
    o.g.visible = true;
  }

  function buildRecords() {
    if (recGroup) {
      scene.remove(recGroup);
      recGroup.traverse((o) => { if (o.isMesh && o !== recInst) { o.geometry.dispose(); o.material.dispose(); } });
      recInst?.dispose();
    }
    recGroup = new THREE.Group();
    scene.add(recGroup);
    items = []; byCubby = new Map(); wallItem = null;
    overlays.forEach((o) => attachOverlay(o, null));
    const shelved = model.records.filter((r) => /^[1-8]$/.test(r.location));
    const atlas = makeSpineAtlas(shelved);
    recMat.map?.dispose();
    recMat.map = atlas.texture;
    recMat.needsUpdate = true;

    recInst = new THREE.InstancedMesh(unitBox.clone(), recMat, Math.max(1, shelved.length));
    recInst.count = shelved.length;
    recInst.castShadow = true;
    recInst.receiveShadow = true;
    recInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const spineAttr = new Float32Array(Math.max(1, shelved.length) * 4);
    const color = new THREE.Color();

    for (const loc of ['1', '2', '3', '4', '5', '6', '7', '8']) {
      const recs = shelved.filter((r) => r.location === loc);
      const c = cubbyOf(loc);
      const seven = SEVEN_INCH_CUBBIES.has(loc);
      const size = seven ? SEVEN : LP;
      const thick = recs.map((r) => (seven ? 0.32 : 0.42 + Math.min(2, r.discs - 1) * 0.22));
      const sum = thick.reduce((a, b) => a + b, 0);
      const room = CUBE - 1.2;
      const scale = sum > room ? room / sum : 1;
      const gap = scale < 1 ? 0 : Math.min(0.22, (room - sum) / Math.max(1, recs.length));
      let x = c.x0 + 0.6;
      const list = [];
      recs.forEach((rec, i) => {
        const th = thick[i] * scale;
        const id = items.length;
        const uv = atlas.uv(rec.id);
        spineAttr.set([uv.u0, uv.v0, uv.u1 - uv.u0, uv.v1 - uv.v0], id * 4);
        recInst.setColorAt(id, color.set(rec.colors?.average || '#555'));
        const item = { rec, id, th, size, cubby: loc, index: i, base: new THREE.Vector3(x + th / 2, c.y0, FRONT - 1.2 - size / 2),
          a: { dx: 0, dy: 0, pull: 0, rotY: 0, tilt: 0, disc: 0 }, dirty: true };
        list.push(item);
        items.push(item);
        x += th + gap;
      });
      byCubby.set(loc, list);
    }
    recInst.geometry.setAttribute('aSpine', new THREE.InstancedBufferAttribute(spineAttr, 4));
    recInst.instanceColor.needsUpdate = true;
    items.forEach(writeMatrix);
    recInst.instanceMatrix.needsUpdate = true;
    // records move out of the shelf, so give picking a generous bound
    recInst.frustumCulled = false;
    recInst.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, LEGS + H / 2, 0), 160);
    recGroup.add(recInst);
    // The picture disc on the wall
    const wallRec = model.records.find((r) => r.location === 'Wall');
    if (wallRec) wallItem = makeWallDisc(wallRec);
    shadowsDirty = true;
    invalidate();
  }

  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e3 = new THREE.Euler(), v3 = new THREE.Vector3(), s3 = new THREE.Vector3();
  function itemMatrix(it, target) {
    const a = it.a;
    v3.set(it.base.x + a.dx, it.base.y + a.dy, it.base.z + a.pull);
    q.setFromEuler(e3.set(0, a.rotY, a.tilt));
    return target.compose(v3, q, s3.set(1, 1, 1));
  }
  function writeMatrix(it) {
    itemMatrix(it, m4);
    m4.multiply(new THREE.Matrix4().makeScale(it.th, it.size, it.size));
    recInst.setMatrixAt(it.id, m4);
  }

  function makeWallDisc(rec) {
    const r = LP * 0.48;
    const g = new THREE.Group();
    const tex = recCover(rec);
    const face = new THREE.Mesh(new THREE.CircleGeometry(r, 64), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.25, metalness: 0.05 }));
    // The rim is an open tube with no front cap, so nothing sits in the same
    // plane as the picture. Phones have less depth precision, and two surfaces
    // that close flicker against each other there.
    face.position.z = 0.15;
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.3, 64, 1, true), new THREE.MeshStandardMaterial({ color: '#111', roughness: 0.4 }));
    rim.rotation.x = Math.PI / 2;
    const hole = new THREE.Mesh(new THREE.CircleGeometry(0.4, 16), new THREE.MeshBasicMaterial({ color: '#000', polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 }));
    hole.position.z = 0.4;
    g.add(rim, face, hole);
    g.position.set(4, LEGS + H + 36, WALL_Z + 0.6);
    g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.userData.wall = rec; } });
    recGroup.add(g);
    return { rec, group: g };
  }

  // Invisible boxes over each cubby opening, for picking a cubby
  for (const loc of ['1', '2', '3', '4', '5', '6', '7', '8']) {
    const c = cubbyOf(loc);
    const b = new THREE.Mesh(new THREE.BoxGeometry(CUBE, CUBE, 2), new THREE.MeshBasicMaterial({ visible: false }));
    b.position.set(c.cx, c.cy, FRONT + 0.5);
    b.userData.cubby = loc;
    scene.add(b);
    hitBoxes.push(b);
  }

  buildRecords();

  // ------------------------------------------------------------ HTML overlay
  // Soundbites play as records come out, unless that's been switched off.
  let autoplay = localStorage.getItem('rc.autoplay') !== '0';
  const shelvedCount = model.records.filter((r) => /^[1-8]$/.test(r.location)).length;
  ui.innerHTML = `
    <div class="shelf-intro" data-intro>
      <div class="kicker">${icon('library-big', 14)}IKEA Kallax · ${shelvedCount} records</div>
      <h1>The shelf</h1>
      <p>Pick a cubby to flip through it, one record at a time.</p>
    </div>
    <div class="shelf-hint" data-hint><span>Click a cubby</span><span>Drag to look around</span></div>
    <a class="btn small shelf-back" href="#/" data-back hidden>${icon('arrow-left', 16)}Whole shelf</a>
    <label class="switch shelf-auto" data-auto-wrap hidden><input type="checkbox" data-auto ${autoplay ? 'checked' : ''}> Play as I flip</label>
    <div class="flip-dock" data-dock>
      <div class="flip-controls" data-controls hidden>
        <button class="icon-btn ghost" data-prev aria-label="Previous record">${icon('chevron-left', 20)}</button>
        <input type="range" min="1" max="1" value="1" data-scrub aria-label="Position in cubby">
        <span class="count" data-count></span>
        <button class="icon-btn ghost" data-next aria-label="Next record">${icon('chevron-right', 20)}</button>
      </div>
      <div class="flip-card hide" data-card>
        <div class="fc-body" data-body></div>
        <div class="fc-now" data-now hidden>
          <span class="eq" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
          <button class="fc-now-text" data-now-open><b data-now-title></b><span data-now-sub></span></button>
          <button class="icon-btn ghost fc-now-stop" data-now-stop aria-label="Stop">${icon('x', 16)}</button>
          <div class="fc-progress"><span></span></div>
        </div>
      </div>
    </div>
    ${['1', '2', '3', '4', '5', '6', '7', '8'].map((n) => `<div class="shelf-label" data-label="${n}"></div>`).join('')}
    <div class="shelf-label hover-tip" data-hover></div>`;
  const $ = (s) => ui.querySelector(s);
  const card = $('[data-card]');
  const cardBody = $('[data-body]');
  // When the card grows or shrinks (a long title, the now-playing line coming
  // and going), the record is framed again so the card never covers it.
  new ResizeObserver(() => {
    if (view.mode === 'flip' && innerWidth < 760) { flipCamera(); invalidate(); }
  }).observe($('[data-dock]'));
  const offAudio = wirePlayButtons(card, { byId: { get: (id) => model.byId.get(id) } });

  // ------------------------------------------------------------ state
  const view = { mode: 'overview', cubby: null, index: 0, hover: null };
  const cam = { pos: new THREE.Vector3(0, 95, 300), target: new THREE.Vector3(0, 55, 0) };
  const want = { pos: cam.pos.clone(), target: cam.target.clone() };
  const orbit = { theta: 0, phi: 0.12, radius: 265 };
  // On phones the picture is shifted up so the record sits in the clear space
  // between the top buttons and the card, instead of behind them.
  const shift = { cur: 0, want: 0, applied: 0 };
  // Play a record's soundbite, switching from whatever else is playing. A record
  // that's already loaded is left alone, so coming back to it never pauses it.
  function autoPlay(rec) {
    if (!autoplay || !rec?.soundbite?.p || audioState().rec === rec) return;
    play(rec);
  }
  let urlTimer = 0;

  function overviewCamera() {
    const narrow = innerWidth < 760;
    const r = orbit.radius * (narrow ? 1.25 : 1);
    want.target.set(0, narrow ? 78 : 70, 0);
    shift.want = 0;
    want.pos.set(
      want.target.x + r * Math.sin(orbit.theta) * Math.cos(orbit.phi),
      want.target.y + r * Math.sin(orbit.phi),
      want.target.z + r * Math.cos(orbit.theta) * Math.cos(orbit.phi));
  }

  function poppedPosition(loc) {
    const c = cubbyOf(loc);
    return new THREE.Vector3(c.cx, c.y0 + (SEVEN_INCH_CUBBIES.has(loc) ? 8 : 2), FRONT + 14);
  }

  function flipCamera() {
    const p = poppedPosition(view.cubby);
    const narrow = innerWidth < 760;
    const size = SEVEN_INCH_CUBBIES.has(view.cubby) ? SEVEN : LP;
    if (narrow) return phoneFlipCamera(p, size);
    shift.want = 0;
    const dist = 1.8 * size + 44;
    want.target.set(p.x + size * 0.42, p.y + size / 2, p.z - 8);
    want.pos.set(want.target.x - 12 + orbit.theta * 40, want.target.y + 14, want.target.z + dist);
  }

  // Fit the whole record, sleeve and the vinyl sliding out of it, into the
  // space no buttons or cards cover, and centre it there.
  function phoneFlipCamera(p, size) {
    const box = canvas.getBoundingClientRect();
    const W = box.width || innerWidth, H = box.height || innerHeight;
    const above = Math.max($('[data-back]').getBoundingClientRect().bottom, $('[data-auto-wrap]').getBoundingClientRect().bottom);
    const below = $('[data-dock]').getBoundingClientRect().top;
    const top = (above > box.top ? above : box.top + 110) - box.top + 14;
    const bottom = (below > top ? below : box.bottom - 260) - box.top - 18;
    const freeH = Math.max(140, bottom - top), freeW = W - 40;
    const perUnit = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)); // visible height per unit of distance
    // sleeve plus vinyl: about 1.36 sleeves wide (the vinyl comes out to the right), one tall
    const dist = Math.max((1.36 * size * H) / (perUnit * freeW), (1.08 * size * H) / (perUnit * freeH));
    want.target.set(p.x + size * 0.16, p.y + size / 2, p.z);
    want.pos.set(want.target.x - 8 + orbit.theta * 40, want.target.y + 10, want.target.z + dist);
    shift.want = H / 2 - (top + bottom) / 2;
  }

  // Lets the page hide its own now-playing bar on phones while a record is out;
  // the record card shows what's playing instead.
  const flipClass = () => document.body.classList.toggle('shelf-flip', visible && view.mode === 'flip');

  function setOverview() {
    view.mode = 'overview';
    view.cubby = null;
    orbit.theta = 0; orbit.phi = 0.12;
    overviewCamera();
    card.classList.add('hide');
    $('[data-controls]').hidden = true;
    $('[data-back]').hidden = true;
    $('[data-auto-wrap]').hidden = true;
    $('[data-hint]').style.opacity = 1;
    $('[data-intro]').classList.remove('away');
    document.title = "Shelf · Kevin's Collection";
    setWash(null);
    flipClass();
    invalidate();
  }

  function setCubby(loc, recId) {
    const list = byCubby.get(loc) || [];
    if (!list.length) {
      toast(`Cubby ${loc} is empty.`);
      if (view.mode !== 'overview') setOverview();
      history.replaceState(null, '', '#/');
      return;
    }
    const idx = recId ? list.findIndex((it) => it.rec.id === recId) : -1;
    view.mode = 'flip';
    view.cubby = loc;
    view.index = idx >= 0 ? idx : Math.min(view.index, list.length - 1) || 0;
    if (idx < 0 && !recId) view.index = 0;
    orbit.theta = 0;
    $('[data-hint]').style.opacity = 0;
    $('[data-intro]').classList.add('away');
    $('[data-back]').hidden = false;
    $('[data-auto-wrap]').hidden = false;
    $('[data-controls]').hidden = false;
    flipClass();
    const scrub = $('[data-scrub]');
    scrub.max = list.length;
    select(view.index, true);
  }

  function select(i, fromUser = true) {
    const list = byCubby.get(view.cubby);
    if (!list) return;
    i = Math.max(0, Math.min(list.length - 1, i));
    view.index = i;
    const it = list[i];
    // preload the covers either side so flipping feels instant
    for (let k = Math.max(0, i - 2); k <= Math.min(list.length - 1, i + 2); k++) recCover(list[k].rec);
    const scrub = $('[data-scrub]');
    scrub.value = i + 1;
    scrub.style.setProperty('--pct', `${list.length > 1 ? (i / (list.length - 1)) * 100 : 100}%`);
    $('[data-count]').textContent = `${String(i + 1).padStart(2, '0')} / ${String(list.length).padStart(2, '0')}`;
    renderCard(it.rec, i, list.length);
    flipCamera();
    invalidate();
    // Browsers throttle rapid history changes, so the address catches up once flipping pauses.
    clearTimeout(urlTimer);
    setWash(it.rec);
    urlTimer = setTimeout(() => {
      if (visible && view.mode === 'flip') history.replaceState(null, '', `#/shelf/${view.cubby}/${it.rec.id}`);
      setAmbient(it.rec); // the rest of the site picks up the colour too, once flipping pauses
    }, 250);
    document.title = `${it.rec.album} · Shelf`;
    if (fromUser) autoPlay(it.rec);
  }

  function renderCard(rec, i, n) {
    const fam = FAMILY[rec.family];
    const artist = model.artistByName.get(rec.artist);
    const moving = /^\d$/.test(rec.location);
    const meta = [rec.year, rec.tags[0] || (rec.tags.length ? fam.name : ''), fmtDuration(rec.durationSec)].filter(Boolean);
    cardBody.innerHTML = `
      <div class="fc-pos"><span>Cubby ${esc(view.cubby)} · <b>${i + 1}</b> of ${n}</span></div>
      <h2><a href="#/record/${rec.id}">${esc(rec.album)}</a></h2>
      <div class="fc-by"><a class="fc-artist" href="#/artist/${artist.id}">${esc(rec.artist)}</a><span class="fc-inline">${meta.map((x) => ` · ${esc(x)}`).join('')}</span></div>
      <div class="fc-meta">${meta.map((x) => `<span>${esc(x)}</span>`).join('')}</div>
      <div class="fc-actions">
        ${playButton(rec)}
        <a class="btn" href="#/record/${rec.id}">Details${icon('chevron-right', 16)}</a>
      </div>
      ${moving ? `<div class="fc-move">Move to another cubby
        <div class="cubbies">${['1', '2', '3', '4', '5', '6', '7', '8'].map((c) => `<button data-move="${c}" class="${c === rec.location ? 'here' : ''}" ${c === rec.location ? 'aria-current="true"' : ''} aria-label="Cubby ${c}">${c}</button>`).join('')}</div></div>` : ''}`;
    card.setAttribute('style', tintStyle(rec));
    card.classList.remove('hide');
    card.dataset.rec = rec.id;
    syncNow();
  }

  // What's playing, inside the card (shown on phones instead of the page's bar)
  const nowEl = $('[data-now]');
  const nowBar = nowEl.querySelector('.fc-progress span');
  let nowTrack = null;
  function syncNow(s = audioState()) {
    nowEl.hidden = !s.rec;
    if (!s.rec) { nowTrack = null; return; }
    if (s.track !== nowTrack) { nowTrack = s.track; nowBar.style.transform = 'scaleX(0)'; }
    $('[data-now-title]').textContent = s.track?.t || s.rec.album;
    $('[data-now-sub]').textContent = s.rec.id === card.dataset.rec ? '' : ` · ${s.rec.album}`;
    nowEl.classList.toggle('playing', s.playing);
    nowEl.classList.toggle('loading', s.loading);
  }
  const offNow = onAudio(syncNow);
  const offNowProgress = onProgress((pct) => { nowBar.style.transform = `scaleX(${pct})`; });
  $('[data-now-stop]').onclick = () => stop();
  $('[data-now-open]').onclick = () => { const r = audioState().rec; if (r) app.go(`#/record/${r.id}`); };

  ui.addEventListener('change', (e) => {
    if (e.target.matches('[data-auto]')) {
      autoplay = e.target.checked;
      localStorage.setItem('rc.autoplay', autoplay ? '1' : '0');
      const rec = model.byId.get(card.dataset.rec);
      if (autoplay) autoPlay(rec);
    }
  });
  card.addEventListener('click', (e) => {
    const b = e.target.closest('[data-move]');
    if (!b || b.classList.contains('here')) return;
    const rec = model.byId.get(card.dataset.rec);
    pushOp({ t: 'move', key: rec.key, copy: rec.copy, to: b.dataset.move });
    toast(`Moved ${rec.album} to cubby ${b.dataset.move}.${hasToken() && autoSaveOn() ? '' : " Save when you're done."}`);
  });

  $('[data-prev]').onclick = () => select(view.index - 1);
  $('[data-next]').onclick = () => select(view.index + 1);
  // dragging the slider flips silently; the record it stops on plays when you let go
  $('[data-scrub]').oninput = (e) => select(+e.target.value - 1, false);
  $('[data-scrub]').onchange = () => autoPlay(byCubby.get(view.cubby)?.[view.index]?.rec);

  // ------------------------------------------------------------ input
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  let drag = null;
  let lastMove = null, hoverQueued = false;
  let wheelAcc = 0;

  function pick(ev) {
    const r = canvas.getBoundingClientRect();
    ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const targets = [recInst, ...(wallItem ? wallItem.group.children : []), ...hitBoxes];
    const hit = ray.intersectObjects(targets, false)[0];
    if (!hit) return null;
    if (hit.object === recInst) return { item: items[hit.instanceId] };
    if (hit.object.userData.wall) return { wall: hit.object.userData.wall };
    return { cubby: hit.object.userData.cubby };
  }

  canvas.addEventListener('pointerdown', (e) => {
    drag = { x: e.clientX, y: e.clientY, moved: 0, theta: orbit.theta, phi: orbit.phi, index: view.index, id: e.pointerId };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (drag) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      drag.moved = Math.max(drag.moved, Math.hypot(dx, dy));
      if (view.mode === 'overview') {
        orbit.theta = THREE.MathUtils.clamp(drag.theta - dx * 0.004, -0.75, 0.75);
        orbit.phi = THREE.MathUtils.clamp(drag.phi + dy * 0.003, -0.05, 0.6);
        overviewCamera();
        invalidate();
      } else if (e.pointerType === 'mouse' && e.buttons) {
        // dragging with a mouse thumbs through: every 40px is one record
        // (a swipe on a touch screen moves one record, when the finger lifts)
        const step = Math.round(-dx / 40);
        if (drag.moved > 8 && step !== 0 && drag.index + step !== view.index) select(drag.index + step);
      }
      return;
    }
    if (e.pointerType !== 'mouse') return;
    // one hover test per frame, however fast the mouse moves
    lastMove = e;
    if (!hoverQueued) { hoverQueued = true; requestAnimationFrame(() => { hoverQueued = false; if (lastMove) setHover(pick(lastMove), lastMove); }); }
  });
  canvas.addEventListener('pointerup', (e) => {
    const d = drag;
    drag = null;
    if (d && view.mode === 'flip' && e.pointerType !== 'mouse') {
      const dx = e.clientX - d.x, dy = e.clientY - d.y;
      if (Math.abs(dx) > 30 && Math.abs(dx) > Math.abs(dy) * 1.2) { select(view.index + (dx < 0 ? 1 : -1)); return; }
    }
    if (!d || d.moved > 6) return;
    const p = pick(e);
    if (!p) { if (view.mode === 'flip') app.go('#/'); return; }
    if (p.wall) { app.go(`#/record/${p.wall.id}`); return; }
    if (p.item) {
      const it = p.item;
      if (view.mode === 'flip' && it.cubby === view.cubby) {
        if (it.index === view.index) app.go(`#/record/${it.rec.id}`);
        else select(it.index);
      } else { autoPlay(it.rec); app.go(`#/shelf/${it.cubby}/${it.rec.id}`); }
      return;
    }
    if (p.cubby) { autoPlay(byCubby.get(p.cubby)?.[0]?.rec); app.go(`#/shelf/${p.cubby}`); }
  });
  canvas.addEventListener('pointercancel', () => { drag = null; });
  canvas.addEventListener('pointerleave', () => { lastMove = null; setHover(null); });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (view.mode === 'flip') {
      wheelAcc += Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      const step = Math.trunc(wheelAcc / 60);
      if (step) { wheelAcc -= step * 60; select(view.index + step); }
    } else {
      orbit.radius = THREE.MathUtils.clamp(orbit.radius * (1 + e.deltaY * 0.001), 150, 380);
      overviewCamera();
      invalidate();
    }
  }, { passive: false });

  const hoverEl = $('[data-hover]');
  function setHover(p, e) {
    const it = p?.item && view.mode === 'overview' ? p.item : null;
    if (view.hover !== it) {
      if (view.hover) view.hover.hovered = false;
      view.hover = it;
      if (it) it.hovered = true;
      invalidate();
    }
    canvas.style.cursor = p ? 'pointer' : 'grab';
    if ((it || p?.wall) && e) {
      const rec = it?.rec || p.wall;
      hoverEl.textContent = `${rec.artist} · ${rec.album}`;
      hoverEl.style.left = `${e.clientX}px`;
      hoverEl.style.top = `${e.clientY - 26}px`;
      hoverEl.classList.add('show');
    } else hoverEl.classList.remove('show');
  }

  const onKey = (e) => {
    if (!visible || document.body.classList.contains('drawer-open')) return;
    if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) && document.activeElement.type !== 'range' && document.activeElement.type !== 'checkbox') return;
    if (view.mode !== 'flip') return;
    const list = byCubby.get(view.cubby);
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); select(view.index + 1); }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); select(view.index - 1); }
    else if (e.key === 'Home') select(0);
    else if (e.key === 'End') select(list.length - 1);
    else if (e.key === 'Enter') app.go(`#/record/${list[view.index].rec.id}`);
    else if (e.key === ' ') { e.preventDefault(); play(list[view.index].rec); }
    else if (e.key === 'Escape') app.go('#/');
  };
  document.addEventListener('keydown', onKey);

  // ------------------------------------------------------------ animation
  const clock = { last: performance.now(), elapsedTime: 0, getDelta() { const n = performance.now(); const d = (n - this.last) / 1000; this.last = n; this.elapsedTime += d; return d; } };
  const tmp = new THREE.Vector3();
  let idleFrames = 0, renderedLast = false;

  /** Ask for a frame. The loop sleeps when nothing moves and wakes here. */
  function invalidate() {
    needsRender = true;
    if (visible && !raf) { clock.getDelta(); renderedLast = false; raf = requestAnimationFrame(animate); }
  }

  let lastW = 0, lastH = 0;
  function resize() {
    const w = root.clientWidth || innerWidth, h = root.clientHeight || innerHeight;
    if (w !== lastW || h !== lastH) {
      lastW = w; lastH = h;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.fov = w < 760 ? 48 : 38;
      camera.updateProjectionMatrix();
      shift.applied = NaN;
    }
    if (view.mode === 'overview') overviewCamera(); else flipCamera();
    invalidate();
  }
  addEventListener('resize', resize);

  // Drop the resolution a step if frames keep taking longer than ~24ms (under ~40fps).
  let slowFrames = 0, lastDprChange = performance.now();
  function adaptResolution(ms) {
    slowFrames = ms > 24 ? slowFrames + 1 : Math.max(0, slowFrames - 0.5);
    if (slowFrames < 24 || dpr <= 0.75 || performance.now() - lastDprChange < 1500) return;
    dpr = Math.max(0.75, dpr - 0.25);
    renderer.setPixelRatio(dpr);
    renderer.setSize(lastW, lastH, false);
    lastDprChange = performance.now();
    slowFrames = 0;
    app.shelfDpr = dpr;
  }

  const labelEls = Object.fromEntries(['1', '2', '3', '4', '5', '6', '7', '8'].map((n) => [n, ui.querySelector(`[data-label="${n}"]`)]));
  const EPS = 0.002;

  function animate() {
    raf = requestAnimationFrame(animate);
    const rawDt = clock.getDelta();
    const dt = Math.min(rawDt, 0.05);
    const now = clock.elapsedTime;
    let moving = false, sceneMoved = false;

    const flipList = view.mode === 'flip' ? byCubby.get(view.cubby) : null;
    const active = flipList?.[view.index] || null;
    for (const it of items) {
      const a = it.a;
      let pullT = 0, dxT = 0, dyT = 0, rotT = 0, tiltT = 0, discT = 0;
      if (flipList && it.cubby === view.cubby) {
        const d = it.index - view.index;
        if (d === 0) {
          const p = poppedPosition(it.cubby);
          pullT = p.z - it.base.z;
          dxT = a.pull > pullT * 0.75 ? p.x - it.base.x : 0;
          dyT = a.pull > pullT * 0.75 ? p.y - it.base.y : 0;
          rotT = a.pull > pullT * 0.85 ? -Math.PI / 2 : 0;
          discT = a.rotY < -1.4 ? 1 : 0;
        } else {
          const fall = Math.max(0, 1 - (Math.abs(d) - 1) / 4);
          tiltT = -Math.sign(d) * 0.13 * fall;
          dxT = Math.sign(d) * 0.9 * fall;
        }
      } else if (it.hovered) pullT = 4;
      // put things back in the right order: un-turn, then slide back in
      if (rotT === 0 && Math.abs(a.rotY) > 0.15) { pullT = Math.max(pullT, a.pull); dxT = a.dx; dyT = a.dy; }
      if (pullT < a.pull - 0.5 && (Math.abs(a.dx) > 1.5 || Math.abs(a.dy) > 1)) { pullT = a.pull; dxT = 0; dyT = 0; }
      if (Math.abs(a.pull - pullT) + Math.abs(a.dx - dxT) + Math.abs(a.dy - dyT) + Math.abs(a.rotY - rotT) + Math.abs(a.tilt - tiltT) + Math.abs(a.disc - discT) < EPS) {
        if (!it.dirty) continue;
        Object.assign(a, { pull: pullT, dx: dxT, dy: dyT, rotY: rotT, tilt: tiltT, disc: discT });
      } else {
        a.pull = damp(a.pull, pullT, 9, dt);
        a.dx = damp(a.dx, dxT, 9, dt);
        a.dy = damp(a.dy, dyT, 9, dt);
        a.rotY = damp(a.rotY, rotT, 8, dt);
        a.tilt = damp(a.tilt, tiltT, 10, dt);
        a.disc = damp(a.disc, discT, 4, dt);
        moving = true;
      }
      it.dirty = false;
      sceneMoved = true;
      writeMatrix(it);
      recInst.instanceMatrix.needsUpdate = true;
    }

    // covers: one for the record that's out, one for the record going back in
    if (overlays[0].item !== active) {
      const prev = overlays[0].item;
      if (prev && Math.abs(prev.a.rotY) > 0.05) { attachOverlay(overlays[1], prev); }
      attachOverlay(overlays[0], active);
      sceneMoved = true;
    }
    if (overlays[1].item && (overlays[1].item === active || Math.abs(overlays[1].item.a.rotY) < 0.05)) { attachOverlay(overlays[1], null); sceneMoved = true; }
    for (const o of overlays) {
      if (!o.item) continue;
      itemMatrix(o.item, o.g.matrix);
      o.g.matrix.decompose(o.g.position, o.g.quaternion, o.g.scale);
      const show = o.item.a.disc > 0.01;
      o.disc.visible = show;
      if (show) {
        // slides out of the sleeve's open side (toward the right once turned)
        o.disc.position.z = -o.item.a.disc * o.item.size * 0.42;
        o.disc.rotation.x = now * 0.4;
        moving = true;
      }
    }

    // turntable spins with the preview
    if (audioState().playing) { turntable.platter.rotation.y -= dt * 3.49; moving = true; } // 33⅓ rpm

    // wall glow fades toward the current record's colour
    const wc = glow.emissive;
    if (Math.abs(wc.r - washTarget.r) + Math.abs(wc.g - washTarget.g) + Math.abs(wc.b - washTarget.b) > 0.004) {
      wc.lerp(washTarget, 1 - Math.exp(-3 * dt));
      moving = true;
    }

    const camDelta = cam.pos.distanceTo(want.pos) + cam.target.distanceTo(want.target);
    if (camDelta > 0.01) {
      cam.pos.x = damp(cam.pos.x, want.pos.x, 5, dt);
      cam.pos.y = damp(cam.pos.y, want.pos.y, 5, dt);
      cam.pos.z = damp(cam.pos.z, want.pos.z, 5, dt);
      cam.target.x = damp(cam.target.x, want.target.x, 5, dt);
      cam.target.y = damp(cam.target.y, want.target.y, 5, dt);
      cam.target.z = damp(cam.target.z, want.target.z, 5, dt);
      moving = true;
    }
    if (shift.cur !== shift.want) {
      shift.cur = Math.abs(shift.cur - shift.want) < 0.5 ? shift.want : damp(shift.cur, shift.want, 5, dt);
      moving = true;
    }
    if (!moving && !needsRender) {
      renderedLast = false;
      if (++idleFrames > 30) { cancelAnimationFrame(raf); raf = 0; idleFrames = 0; }
      return;
    }
    idleFrames = 0;
    if (renderedLast) adaptResolution(rawDt * 1000);
    renderedLast = true;
    needsRender = false;
    camera.position.copy(cam.pos);
    camera.lookAt(cam.target);
    if (shift.applied !== shift.cur) {
      if (shift.cur) camera.setViewOffset(lastW, lastH, 0, shift.cur, lastW, lastH);
      else camera.clearViewOffset();
      shift.applied = shift.cur;
    }

    // cubby labels in the overview
    const showLabels = view.mode === 'overview';
    const w = lastW, h = lastH;
    for (const n in labelEls) {
      const el = labelEls[n];
      if (el.classList.contains('show') !== showLabels) el.classList.toggle('show', showLabels);
      if (!showLabels) continue;
      const c = cubbyOf(n);
      tmp.set(c.cx, c.y0 + CUBE + 2.5, FRONT + 1).project(camera);
      el.style.transform = `translate(${((tmp.x * 0.5 + 0.5) * w).toFixed(1)}px, ${((-tmp.y * 0.5 + 0.5) * h).toFixed(1)}px) translate(-50%, -50%)`;
    }
    if (sceneMoved || shadowsDirty) { renderer.shadowMap.needsUpdate = true; shadowsDirty = false; }
    renderer.render(scene, camera);
    app.shelfFrames = (app.shelfFrames || 0) + 1;
  }

  function updateLabels() {
    for (const n of ['1', '2', '3', '4', '5', '6', '7', '8']) {
      const k = byCubby.get(n)?.length || 0;
      labelEls[n].innerHTML = `<b>${n}</b> · ${k || 'empty'}`;
    }
  }
  updateLabels();
  let turntableRec;
  function turntableLabel(s = audioState()) {
    if (s.playing) invalidate(); // keep the platter turning
    if (s.rec === turntableRec) return;
    turntableRec = s.rec;
    const m = turntable.label.material;
    if (s.rec) { m.map = recSmall(s.rec); m.color.set('#fff'); }
    else { m.map = null; m.color.set('#b8432f'); }
    m.needsUpdate = true;
    turntable.record.visible = !!s.rec;
    shadowsDirty = true;
    invalidate();
  }
  turntableLabel();
  const offTurntable = onAudio(turntableLabel);

  resize();
  overviewCamera();
  cam.pos.copy(want.pos).add(new THREE.Vector3(0, 30, 120));
  cam.target.copy(want.target);
  // Compile every shader before the first frame, in parallel where the browser can,
  // so the shelf doesn't freeze for a moment when it first appears.
  try { await renderer.compileAsync(scene, camera); } catch { /* older three.js or no parallel compile */ }

  return {
    show(parts) {
      visible = true;
      root.hidden = false;
      resize();
      const [loc, id] = parts;
      if (loc && /^[1-8]$/.test(loc)) {
        if (view.mode !== 'flip' || view.cubby !== loc || (id && byCubby.get(loc)?.[view.index]?.rec.id !== id)) setCubby(loc, id);
      } else if (view.mode !== 'overview') setOverview();
      else overviewCamera();
      flipClass();
      invalidate();
    },
    hide() {
      visible = false;
      flipClass();
      clearTimeout(urlTimer);
      cancelAnimationFrame(raf);
      raf = 0;
    },
    setModel(m) {
      const keepId = view.mode === 'flip' ? byCubby.get(view.cubby)?.[view.index]?.rec.id : null;
      const keepIndex = view.index;
      model = m;
      buildRecords();
      updateLabels();
      if (view.mode === 'flip') {
        const list = byCubby.get(view.cubby) || [];
        const still = list.findIndex((it) => it.rec.id === keepId);
        if (!list.length) setOverview();
        else { view.index = still >= 0 ? still : Math.min(keepIndex, list.length - 1); select(view.index, false); }
      }
    },
  };
}

// ====================================================================== builders
function canvasTexture(w, h, draw, aniso, repeat) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const tx = new THREE.CanvasTexture(c);
  tx.colorSpace = THREE.SRGBColorSpace;
  tx.anisotropy = aniso || 1;
  if (repeat) { tx.wrapS = tx.wrapT = THREE.RepeatWrapping; tx.repeat.set(...repeat); }
  return tx;
}

function rand(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

function woodTexture(aniso, base = '#d8c4a6', dark = '#b89f7c', seed = 7) {
  return canvasTexture(512, 512, (g, w, h) => {
    const r = rand(seed);
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 140; i++) {
      const y = r() * h, amp = 2 + r() * 6, f = 0.004 + r() * 0.01;
      g.strokeStyle = dark; g.globalAlpha = 0.05 + r() * 0.14; g.lineWidth = 0.6 + r() * 1.8;
      g.beginPath();
      for (let x = 0; x <= w; x += 8) g.lineTo(x, y + Math.sin(x * f + i) * amp);
      g.stroke();
    }
    g.globalAlpha = 1;
  }, aniso);
}

function buildRoom(scene, aniso) {
  // floor: light oak planks
  const floorTex = canvasTexture(1024, 1024, (g, w, h) => {
    const r = rand(3);
    const rows = 8;
    for (let i = 0; i < rows; i++) {
      let x = -r() * 400;
      while (x < w) {
        const len = 300 + r() * 400;
        const l = 11 + r() * 4;
        g.fillStyle = `hsl(205 20% ${l}%)`;
        g.fillRect(x, (i * h) / rows, len, h / rows);
        for (let k = 0; k < 12; k++) {
          g.strokeStyle = `rgba(160,190,210,${0.03 + r() * 0.05})`;
          g.lineWidth = 1;
          const yy = (i * h) / rows + r() * (h / rows);
          g.beginPath(); g.moveTo(x, yy); g.bezierCurveTo(x + len / 3, yy + r() * 6 - 3, x + (2 * len) / 3, yy + r() * 6 - 3, x + len, yy); g.stroke();
        }
        g.fillStyle = 'rgba(0,0,0,0.45)';
        g.fillRect(x, (i * h) / rows, 2, h / rows);
        x += len;
      }
      g.fillStyle = 'rgba(0,0,0,0.5)';
      g.fillRect(0, (i * h) / rows, w, 2);
    }
  }, aniso, [3, 3]);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(900, 600), new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.48, metalness: 0.05 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.z = 200;
  floor.receiveShadow = true;
  scene.add(floor);

  // rug in front of the shelf
  const rugTex = canvasTexture(256, 256, (g, w, h) => {
    g.fillStyle = '#26343e'; g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 4) for (let x = 0; x < w; x += 4) {
      g.fillStyle = (x + y) % 8 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.06)';
      g.fillRect(x, y, 3, 3);
    }
  }, aniso, [6, 4]);
  const rug = new THREE.Mesh(new THREE.PlaneGeometry(220, 140), new THREE.MeshStandardMaterial({ map: rugTex, roughness: 1 }));
  rug.rotation.x = -Math.PI / 2;
  rug.position.set(-10, 0.2, 110);
  rug.receiveShadow = true;
  scene.add(rug);

  // wall
  const wallTex = canvasTexture(256, 256, (g, w, h) => {
    const r = rand(11);
    g.fillStyle = '#0f1a22'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 3000; i++) { g.fillStyle = `rgba(0,0,0,${r() * 0.06})`; g.fillRect(r() * w, r() * h, 2, 2); }
  }, aniso, [8, 4]);
  // a soft round glow behind the shelf, tinted at run time through the emissive colour
  const glowTex = canvasTexture(256, 256, (g, w, h) => {
    g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
    const grd = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    grd.addColorStop(0, '#fff');
    grd.addColorStop(0.35, 'rgb(170,170,170)');
    grd.addColorStop(1, '#000');
    g.fillStyle = grd; g.fillRect(0, 0, w, h);
  });
  // place it over a 520 x 330 area centred just above the middle of the shelf (the wall is 900 x 400)
  const gw = 520, gh = 330, gy = LEGS + H * 0.62;
  glowTex.repeat.set(900 / gw, 400 / gh);
  glowTex.offset.set(-((450 - gw / 2) / 900) * (900 / gw), -((gy - gh / 2) / 400) * (400 / gh));
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(900, 400), new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.95, emissiveMap: glowTex, emissive: '#000000' }));
  wall.position.set(0, 200, WALL_Z);
  wall.receiveShadow = true;
  scene.add(wall);
  const skirting = new THREE.Mesh(new THREE.BoxGeometry(900, 8, 1.2), new THREE.MeshStandardMaterial({ color: '#22323d', roughness: 0.6 }));
  skirting.position.set(0, 4, WALL_Z + 0.6);
  skirting.receiveShadow = true;
  scene.add(skirting);
  return wall;
}

function buildKallax(aniso) {
  const g = new THREE.Group();
  const grain = woodTexture(aniso);
  const grainV = grain.clone(); grainV.rotation = Math.PI / 2; grainV.center.set(0.5, 0.5);
  const wood = new THREE.MeshStandardMaterial({ map: grain, roughness: 0.68, color: '#ffffff' });
  const woodV = new THREE.MeshStandardMaterial({ map: grainV, roughness: 0.68 });
  const inside = new THREE.MeshStandardMaterial({ map: grain, roughness: 0.75, color: '#efe6da' });
  const add = (w, h, d, x, y, z, m = wood) => {
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    b.position.set(x, y, z);
    b.castShadow = true; b.receiveShadow = true;
    g.add(b);
    return b;
  };
  const yb = LEGS;
  add(W, T, D, 0, yb + H - T / 2, 0);              // top
  add(W, T, D, 0, yb + T / 2, 0);                  // bottom
  add(T, H - 2 * T, D, -W / 2 + T / 2, yb + H / 2, 0, woodV); // sides
  add(T, H - 2 * T, D, W / 2 - T / 2, yb + H / 2, 0, woodV);
  add(W - 2 * T, t, D, 0, yb + T + CUBE + t / 2, 0, inside); // middle shelf
  for (let c = 1; c < 4; c++) add(t, H - 2 * T, D, -W / 2 + T + c * CUBE + (c - 0.5) * t, yb + H / 2, 0, woodV);
  // underframe: white metal legs and rails
  const metal = new THREE.MeshStandardMaterial({ color: '#f1efea', roughness: 0.35, metalness: 0.25 });
  const s = 2.4;
  for (const x of [-W / 2 + 3, W / 2 - 3]) {
    for (const z of [-D / 2 + 3, D / 2 - 3]) add(s, LEGS, s, x, LEGS / 2, z, metal);
    add(s, s, D - 4, x, LEGS - s / 2, 0, metal);
  }
  for (const z of [-D / 2 + 3, D / 2 - 3]) add(W - 6, s, s, 0, LEGS - s / 2, z, metal);
  // cubby numbers, small, on the front edge under each cubby
  for (let n = 1; n <= 8; n++) {
    const c = cubbyOf(n);
    const tx = canvasTexture(64, 64, (ctx) => {
      ctx.fillStyle = 'rgba(70,50,30,0.55)';
      ctx.font = '700 40px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(n), 32, 34);
    });
    const p = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 2.2), new THREE.MeshBasicMaterial({ map: tx, transparent: true }));
    p.position.set(c.cx, c.y0 - (n <= 4 ? t / 2 : T / 2), FRONT + 0.05);
    g.add(p);
  }
  return g;
}

function buildLamp(scene) {
  // mushroom table lamp on top of the shelf, like the one in the photo
  const g = new THREE.Group();
  const shadeMat = new THREE.MeshStandardMaterial({ color: '#fff6ea', emissive: '#ffd9a8', emissiveIntensity: 0.55, roughness: 0.9 });
  const shade = new THREE.Mesh(new THREE.SphereGeometry(13, 40, 20, 0, Math.PI * 2, 0, Math.PI / 2), shadeMat);
  shade.scale.y = 0.62;
  const under = new THREE.Mesh(new THREE.CircleGeometry(13, 40), new THREE.MeshBasicMaterial({ color: '#ffe8c4' }));
  under.rotation.x = Math.PI / 2;
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(4.6, 5.6, 17, 32), new THREE.MeshStandardMaterial({ color: '#f3ede4', roughness: 0.8 }));
  stem.position.y = -8.5;
  g.add(shade, under, stem);
  g.position.set(50, LEGS + H + 17, -4);
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  scene.add(g);
  const light = new THREE.PointLight('#ffc98a', 260, 260, 1.6);
  light.position.set(50, LEGS + H + 12, -4);
  scene.add(light);
  return light;
}

function buildTurntable(scene) {
  const g = new THREE.Group();
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(45, 9, 36), new THREE.MeshStandardMaterial({ color: '#2a2522', roughness: 0.4, metalness: 0.1 }));
  plinth.position.y = 4.5;
  const platter = new THREE.Group();
  const plate = new THREE.Mesh(new THREE.CylinderGeometry(15, 15, 1.6, 64), new THREE.MeshStandardMaterial({ color: '#bfbfbf', metalness: 0.8, roughness: 0.3 }));
  const record = new THREE.Mesh(new THREE.CylinderGeometry(15, 15, 0.2, 64), new THREE.MeshStandardMaterial({ color: '#0d0d0d', roughness: 0.3, map: grooveTexture() }));
  record.position.y = 0.9;
  const label = new THREE.Mesh(new THREE.CircleGeometry(5, 40), new THREE.MeshStandardMaterial({ color: '#b8432f', roughness: 0.6 }));
  label.rotation.x = -Math.PI / 2;
  label.position.y = 1.05;
  const spindle = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 2, 12), new THREE.MeshStandardMaterial({ color: '#ddd', metalness: 0.9, roughness: 0.2 }));
  spindle.position.y = 1.4;
  platter.add(plate, record, label, spindle);
  platter.position.set(-4, 9.8, 0);
  const armMat = new THREE.MeshStandardMaterial({ color: '#d9d9d9', metalness: 0.9, roughness: 0.25 });
  const pivot = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, 3, 20), armMat);
  pivot.position.set(16, 10.5, -11);
  const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 22, 10), armMat);
  arm.rotation.z = Math.PI / 2; arm.rotation.y = -0.6;
  arm.position.set(10.5, 12, -3);
  g.add(plinth, platter, pivot, arm);
  g.position.set(-40, LEGS + H, -2);
  g.rotation.y = 0.12;
  g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  scene.add(g);
  return { platter, label, record };
}

function grooveTexture() {
  return canvasTexture(256, 256, (g, w, h) => {
    g.fillStyle = '#0c0c0c'; g.fillRect(0, 0, w, h);
    for (let r = 20; r < 128; r += 1.5) {
      g.strokeStyle = `rgba(255,255,255,${0.025 + (r % 7 === 0 ? 0.04 : 0)})`;
      g.beginPath(); g.arc(w / 2, h / 2, r, 0, Math.PI * 2); g.stroke();
    }
  });
}

/** Draws every spine into one texture: artist and album in the cover's main colour. */
function makeSpineAtlas(records) {
  const SW = 32, SH = 512, perRow = 64;
  const rows = Math.max(1, Math.ceil(records.length / perRow));
  const c = document.createElement('canvas');
  c.width = SW * perRow; c.height = SH * rows;
  const g = c.getContext('2d');
  const slots = new Map();
  records.forEach((rec, i) => {
    const col = i % perRow, row = Math.floor(i / perRow);
    const x = col * SW, y = row * SH;
    const bg = rec.colors?.palette?.[0]?.[0] || rec.colors?.average || '#444';
    g.fillStyle = bg;
    g.fillRect(x, y, SW, SH);
    // a second band in the accent colour, like printed spines often have
    g.fillStyle = rec.colors?.accent || bg;
    g.globalAlpha = 0.85;
    g.fillRect(x, y + SH - 46, SW, 46);
    g.globalAlpha = 1;
    const lum = luminance(bg);
    g.fillStyle = lum > 0.45 ? '#081016' : '#ffffff';
    g.save();
    g.translate(x + SW / 2, y + 10);
    g.rotate(Math.PI / 2);
    g.textBaseline = 'middle';
    g.font = '700 17px "Plus Jakarta Sans", sans-serif';
    const artist = rec.artist.toUpperCase();
    g.fillText(artist, 0, 0, 200);
    const aw = Math.min(200, g.measureText(artist).width);
    g.font = '500 16px "Plus Jakarta Sans", sans-serif';
    g.fillText(rec.album, aw + 12, 0, SH - aw - 80);
    g.restore();
    slots.set(rec.id, {
      u0: x / c.width, u1: (x + SW) / c.width,
      v0: 1 - (y + SH) / c.height, v1: 1 - y / c.height,
    });
  });
  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return { texture, uv: (id) => slots.get(id) };
}

function luminance(hex) {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}
