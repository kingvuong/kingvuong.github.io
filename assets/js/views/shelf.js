// The 3D shelf: an IKEA KALLAX 4x2 on its underframe, with every record standing
// spine-out in its cubby. Pick a cubby to flip through it; the current record
// slides out and turns to face you. It stands in a seamless studio, white or
// dark with the theme, whose background is exactly the page's colour.
import * as THREE from 'three';
import { RoomEnvironment } from 'three';
import { SEVEN_INCH_CUBBIES, FAMILY, fmtDuration, artURL } from '../data.js';
import { esc, playButton, wirePlayButtons, toast, icon, plural, darkTheme } from '../ui.js';
import { play, stop, onAudio, onProgress, state as audioState } from '../audio.js';
import { pushOp, hasToken, autoSaveOn } from '../github.js';
import { spinning } from '../spinning.js';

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
// The studio's colours. bg must match --bg in app.css, so the shelf has no edges.
const STUDIO = {
  light: { bg: '#f5f5f5', lacquer: '#ffffff', frame: '#d9dadd', metal: '#26282b', digit: '#8d9299', shadow: 0.42, ambient: 1.95, key: 1.75 },
  dark: { bg: '#17191a', lacquer: '#4a4f55', frame: '#5a5f65', metal: '#0c0d0e', digit: '#9aa0a7', shadow: 0.9, ambient: 1.5, key: 2.2 },
};
const BLUE = { light: '#3457dc', dark: '#93a8ff' };
// A long lens, like a product photograph. Distances are in units of a 38° lens.
const FOV = 16, FOV_PHONE = 20;
const LENS = Math.tan((38 / 2) * Math.PI / 180) / Math.tan((FOV / 2) * Math.PI / 180);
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
    return { show() {}, hide() {}, cover() {}, setModel() {} };
  }
  // spines are drawn with the site's typeface, so make sure it has arrived (but don't wait long)
  await Promise.race([document.fonts?.load('600 19px Figtree'), new Promise((r) => setTimeout(r, 1500))]).catch(() => {});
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
  renderer.toneMapping = THREE.NoToneMapping; // colours land on screen as chosen
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  // Shadows are only redrawn when something in the scene moves, not when the camera does.
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color();
  // Reflections, only for the things that shine (vinyl and metal).
  const pmrem = new THREE.PMREMGenerator(renderer);
  const shine = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

  const camera = new THREE.PerspectiveCamera(FOV, 1, 20, 3000);
  const maxAniso = renderer.capabilities.getMaxAnisotropy();

  // ------------------------------------------------------------ studio
  const mats = {
    lacquer: new THREE.MeshStandardMaterial({ roughness: 0.45 }),
    frame: new THREE.MeshStandardMaterial({ roughness: 0.4 }),
    metal: new THREE.MeshStandardMaterial({ roughness: 0.35, envMap: shine, envMapIntensity: 0.3 }),
    digit: new THREE.MeshBasicMaterial({ transparent: true, map: digitTexture(maxAniso) }),
    floor: new THREE.MeshBasicMaterial({ map: floorShadow(), transparent: true, depthWrite: false }),
    mark: new THREE.MeshBasicMaterial(),
  };
  // The floor is only the shadow that falls on it.
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(FLOOR.w, FLOOR.d), mats.floor);
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(FLOOR.x, 0, FLOOR.z);
  scene.add(floor);
  scene.add(buildKallax(mats));
  const turntable = buildTurntable(scene, mats, shine);
  const mark = buildMark(mats.mark);
  scene.add(mark);

  // One big soft light, made of a few small ones so shadows have a soft edge.
  const ambient = new THREE.AmbientLight('#ffffff');
  scene.add(ambient);
  const SPOTS = { light: [[-250, 40], [-40, -160], [40, 150], [190, 0]], dark: [[-190, -40], [70, 60], [-60, 200]] };
  const keys = SPOTS.light.map(() => {
    const l = new THREE.DirectionalLight('#ffffff');
    l.castShadow = true;
    l.shadow.mapSize.set(2048, 2048);
    l.shadow.radius = 5;
    Object.assign(l.shadow.camera, { left: -150, right: 150, top: 150, bottom: -120, near: 100, far: 900 });
    l.shadow.bias = -0.0005;
    l.shadow.normalBias = 0.5;
    scene.add(l);
    return l;
  });
  function paintStudio() {
    const c = STUDIO[darkTheme.matches ? 'dark' : 'light'];
    scene.background.set(c.bg);
    mats.lacquer.color.set(c.lacquer);
    mats.frame.color.set(c.frame);
    mats.metal.color.set(c.metal);
    mats.digit.color.set(c.digit);
    mats.floor.opacity = c.shadow;
    mats.mark.color.set(BLUE[darkTheme.matches ? 'dark' : 'light']);
    ambient.intensity = c.ambient;
    const spots = SPOTS[darkTheme.matches ? 'dark' : 'light'];
    keys.forEach((l, i) => {
      l.visible = i < spots.length;
      if (!l.visible) return;
      l.position.set(-90 + spots[i][0], 360, 330 + spots[i][1]);
      l.intensity = c.key / spots.length;
    });
  }
  paintStudio();
  darkTheme.addEventListener('change', () => { paintStudio(); shadowsDirty = true; resize(); });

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
  let covered = false; // an open record hides the shelf completely
  let coverTimer = 0;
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
  const discMat = new THREE.MeshStandardMaterial({ roughness: 0.3, map: grooveTexture(), envMap: shine, envMapIntensity: 0.15 });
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
    // Its own soft shadow on a wall that isn't drawn.
    const shade = new THREE.Mesh(new THREE.PlaneGeometry(r * 3, r * 3), new THREE.MeshBasicMaterial({ map: softDisc(), transparent: true, depthWrite: false }));
    shade.position.set(1.5, -4, -1);
    g.add(shade);
    g.position.set(48, LEGS + H + 24, WALL_Z + 0.6);
    g.traverse((o) => { if (o.isMesh) o.userData.wall = rec; });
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
  ui.innerHTML = `
    <div class="shelf-home" data-home>
      <div class="sh-title"><h1>The shelf</h1><p>Pick a cubby to flip through it</p></div>
      <section class="sh-cubby" aria-live="polite">
        <p data-cub-name></p><p class="n" data-cub-n></p><p data-cub-who></p>
        <a class="btn primary" data-cub-go>Flip through</a>
        <a class="btn" href="#/random">Surprise me</a>
      </section>
      <dl class="sh-stats" data-stats></dl>
      <div class="sh-phone" data-phone>
        <nav class="sh-acts" aria-label="Shortcuts" data-acts></nav>
        <nav class="sh-rows" aria-label="The collection" data-rows></nav>
      </div>
    </div>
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
    <div class="hover-tip" data-hover></div>`;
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
  const view = { mode: 'overview', cubby: null, index: 0, hover: null, marked: null };
  const cam = { pos: new THREE.Vector3(0, 95, 300), target: new THREE.Vector3(0, 55, 0) };
  const want = { pos: cam.pos.clone(), target: cam.target.clone() };
  const REST = { theta: 0.1, phi: 0.14 };
  const orbit = { ...REST, zoom: 1 };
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

  // Fit the shelf and what's on top of it into the space between the panels.
  function overviewCamera() {
    const w = lastW || innerWidth, h = lastH || innerHeight, narrow = w < 760;
    const free = (sel, side) => { const b = $(sel).getBoundingClientRect(); return b.height ? b[side] : null; };
    const top = free('.sh-title', 'bottom') ?? 60;
    // The cubby panel is beside the shelf, or under it where the window is narrow and tall.
    const panel = $('.sh-cubby').getBoundingClientRect(), under = !narrow && panel.width > w / 2;
    const bottom = narrow ? free('[data-phone]', 'top') ?? h - 160 : under ? panel.top - 24 : h - (document.body.classList.contains('has-player') ? 84 : 0) - 24;
    const freeW = narrow ? w - 34 : under ? w - 80 : w - 2 * (panel.right + 22);
    const tall = LEGS + H + 40, perUnit = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const r = orbit.zoom * Math.max(((W + 14) * h) / (perUnit * freeW), (tall * 1.06 * h) / (perUnit * Math.max(160, bottom - top))) + FRONT;
    want.target.set(0, tall / 2 - 2, 0);
    shift.want = h / 2 - (top + bottom) / 2;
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
    let dist = (1.8 * size + 44) * LENS, right = size * 0.42;
    const w = lastW || innerWidth, h = lastH || innerHeight, clear = w - 394; // what the card leaves free
    if (w < 1200) {
      // Centre the sleeve and its vinyl (1.36 sleeves wide) in the space beside the card.
      const perUnit = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
      dist = Math.max(dist, (1.36 * size * h) / (perUnit * (clear - 40)));
      right = size * 0.18 + ((394 / 2) * perUnit * dist) / h;
    }
    if (h <= 500) {
      // A phone held sideways: stay between the top bar and the slider.
      const box = canvas.getBoundingClientRect(), perUnit = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
      const top = $('[data-back]').getBoundingClientRect().bottom - box.top + 8, bottom = $('[data-controls]').getBoundingClientRect().top - box.top - 8;
      dist = Math.max((1.36 * size * h) / (perUnit * (clear - 40)), (1.06 * size * h) / (perUnit * Math.max(90, bottom - top)));
      right = size * 0.18 + ((394 / 2) * perUnit * dist) / h;
      shift.want = h / 2 - (top + bottom) / 2;
    }
    want.target.set(p.x + right, p.y + size / 2, p.z - 8);
    want.pos.set(want.target.x - 12 * LENS, want.target.y + 14 * LENS, want.target.z + dist);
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
    want.pos.set(want.target.x - 0.08 * dist, want.target.y + 0.1 * dist, want.target.z + dist);
    shift.want = H / 2 - (top + bottom) / 2;
  }

  // Lets the page hide its own now-playing bar on phones while a record is out;
  // the record card shows what's playing instead.
  const flipClass = () => document.body.classList.toggle('shelf-flip', visible && view.mode === 'flip');

  function setOverview() {
    const last = view.cubby;
    view.mode = 'overview';
    view.cubby = null;
    Object.assign(orbit, REST);
    card.classList.add('hide');
    $('[data-controls]').hidden = true;
    $('[data-back]').hidden = true;
    $('[data-auto-wrap]').hidden = true;
    $('[data-home]').classList.remove('away');
    if (last) markCubby(last);
    overviewCamera();
    document.title = "Shelf · Kevin's Collection";
    flipClass();
    invalidate();
  }

  function setCubby(loc, recId) {
    const list = byCubby.get(loc) || [];
    if (!list.length) {
      toast(`Cubby ${loc} is empty.`);
      if (view.mode !== 'overview') setOverview();
      history.replaceState(history.state, '', '#/');
      return;
    }
    const idx = recId ? list.findIndex((it) => it.rec.id === recId) : -1;
    view.mode = 'flip';
    view.cubby = loc;
    view.index = idx >= 0 ? idx : Math.min(view.index, list.length - 1) || 0;
    if (idx < 0 && !recId) view.index = 0;
    $('[data-home]').classList.add('away');
    mark.visible = false;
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
    urlTimer = setTimeout(() => {
      if (visible && view.mode === 'flip' && /^#\/shelf/.test(location.hash)) history.replaceState(history.state, '', `#/shelf/${view.cubby}/${it.rec.id}`);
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
    if (!e.isPrimary) { drag = null; return; } // a second finger: a pinch, not a tap or a swipe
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
      orbit.zoom = THREE.MathUtils.clamp(orbit.zoom * (1 + e.deltaY * 0.001), 0.55, 1.4);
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
    const over = it?.cubby || p?.cubby;
    if (over && view.mode === 'overview') markCubby(over);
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
    if (!visible || document.querySelector('.drawer.open, .modal, .scanner, .search-overlay:not([hidden])')) return;
    if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) && document.activeElement.type !== 'range' && document.activeElement.type !== 'checkbox') return;
    if (view.mode !== 'flip') {
      // the arrows move the marked cubby around the shelf
      const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -4, ArrowDown: 4 }[e.key];
      const to = step && +view.marked + step;
      if (to >= 1 && to <= 8) { e.preventDefault(); markCubby(String(to)); }
      else if (e.key === 'Enter' && document.activeElement === document.body && byCubby.get(view.marked)?.length) app.go(`#/shelf/${view.marked}`);
      return;
    }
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
    if (visible && !covered && !raf) { clock.getDelta(); renderedLast = false; raf = requestAnimationFrame(animate); }
  }

  let lastW = 0, lastH = 0;
  function resize() {
    const w = root.clientWidth || innerWidth, h = root.clientHeight || innerHeight;
    if (w !== lastW || h !== lastH) {
      lastW = w; lastH = h;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.fov = w < 760 ? FOV_PHONE : FOV;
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

    if (sceneMoved || shadowsDirty) { renderer.shadowMap.needsUpdate = true; shadowsDirty = false; }
    renderer.render(scene, camera);
    app.shelfFrames = (app.shelfFrames || 0) + 1;
  }

  // The marked cubby: outlined on the shelf, described in the panel beside it.
  function markCubby(n) {
    if (view.mode === 'overview') mark.visible = innerWidth >= 760; // phones have no panel to go with it
    if (view.marked === n) return;
    view.marked = n;
    const c = cubbyOf(n), list = byCubby.get(n) || [];
    mark.position.set(c.cx, c.cy, FRONT + 0.3);
    $('[data-cub-name]').textContent = `Cubby ${n}`;
    $('[data-cub-n]').textContent = list.length ? plural(list.length, 'record') : 'Empty';
    const first = list[0]?.rec.artist, end = list.at(-1)?.rec.artist;
    $('[data-cub-who]').textContent = !list.length ? 'Room for about 50 records' : SEVEN_INCH_CUBBIES.has(n) ? '7-inch singles' : first === end ? first : `${first} to ${end}`;
    const go = $('[data-cub-go]');
    go.hidden = !list.length;
    go.href = `#/shelf/${n}`;
    invalidate();
  }
  function describe() {
    const R = model.records, hours = Math.round(R.reduce((t, r) => t + (r.durationSec || 0), 0) / 3600);
    const years = R.map((r) => r.year).filter(Boolean);
    const full = [...byCubby].filter(([, l]) => l.length).map(([n]) => n);
    const stat = (n, label, to) => `<div><dt>${label}</dt><dd><a href="${to}">${n}</a></dd></div>`;
    $('[data-stats]').innerHTML = stat(R.length, 'records', '#/records') + stat(model.artists.length, 'artists', '#/artists') + (hours ? stat(`${hours} hr`, 'of music', '#/stats') : '');
    const act = (to, ic, label) => `<a href="${to}">${icon(ic, 28)}${label}</a>`;
    $('[data-acts]').innerHTML = act(`#/shelf/${full[0] || 1}`, 'library-big', 'Flip through') + act('#/random', 'shuffle', 'Surprise me') + act('#/connections', 'waypoints', 'Connections')
      + (hasToken() ? act('#/add', 'plus', 'Add') : act('#/genres', 'tags', 'Genres'));
    const row = (to, ic, title, sub) => `<a href="${to}">${icon(ic, 24)}<span><b>${title}</b>${sub}</span>${icon('chevron-right', 18)}</a>`;
    $('[data-rows]').innerHTML = row('#/records', 'disc-3', 'Records', `${R.length} in the collection`) + row('#/artists', 'mic-vocal', 'Artists', plural(model.artists.length, 'artist'))
      + row('#/stats', 'chart-column', 'Stats', `${years.length ? `${Math.min(...years)} to ${Math.max(...years)}` : ''}${hours ? `, ${hours} hours of music` : ''}`);
    const keep = byCubby.has(view.marked) ? view.marked : full[0] || '1';
    view.marked = null;
    markCubby(keep);
  }
  describe();
  let turntableRec;
  function turntableLabel(s = audioState()) {
    if (s.playing) invalidate(); // keep the platter turning
    // Between soundbites, the platter holds whatever is on the real turntable.
    const on = s.rec || model.byId.get(spinning()?.id) || null;
    if (on === turntableRec) return;
    turntableRec = on;
    const m = turntable.label.material;
    if (on) { m.map = recSmall(on); m.color.set('#fff'); }
    else { m.map = null; m.color.set('#52b7d5'); }
    m.needsUpdate = true;
    turntable.record.visible = !!on;
    shadowsDirty = true;
    invalidate();
  }
  turntableLabel();
  const offTurntable = onAudio(turntableLabel);

  resize();
  overviewCamera();
  cam.pos.copy(want.pos).add(new THREE.Vector3(0, 40, 160));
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
      turntableLabel();
      invalidate();
    },
    hide() {
      visible = false;
      flipClass();
      clearTimeout(urlTimer);
      cancelAnimationFrame(raf);
      raf = 0;
    },
    /** A record page is open on top (or closed again): stop drawing once it has slid in. */
    cover(on) {
      clearTimeout(coverTimer);
      if (on) coverTimer = setTimeout(() => { covered = true; cancelAnimationFrame(raf); raf = 0; }, 700);
      else { covered = false; invalidate(); }
    },
    setModel(m) {
      const keepId = view.mode === 'flip' ? byCubby.get(view.cubby)?.[view.index]?.rec.id : null;
      const keepIndex = view.index;
      model = m;
      buildRecords();
      describe();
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
function canvasTexture(w, h, draw, aniso) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const tx = new THREE.CanvasTexture(c);
  tx.colorSpace = THREE.SRGBColorSpace;
  tx.anisotropy = aniso || 1;
  return tx;
}

/** White shelf on a pale frame, with a back panel. Sizes are the real ones. */
function buildKallax(mats) {
  const g = new THREE.Group();
  const add = (w, h, d, x, y, z, m = mats.lacquer) => {
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    b.position.set(x, y, z);
    b.castShadow = true; b.receiveShadow = true;
    g.add(b);
    return b;
  };
  const yb = LEGS;
  add(W, T, D, 0, yb + H - T / 2, 0); // top
  add(W, T, D, 0, yb + T / 2, 0); // bottom
  add(T, H - 2 * T, D, -W / 2 + T / 2, yb + H / 2, 0); // sides
  add(T, H - 2 * T, D, W / 2 - T / 2, yb + H / 2, 0);
  add(W - 2 * T, t, D, 0, yb + T + CUBE + t / 2, 0); // middle shelf
  for (let c = 1; c < 4; c++) add(t, H - 2 * T, D, -W / 2 + T + c * CUBE + (c - 0.5) * t, yb + H / 2, 0);
  add(W - 2 * T, H - 2 * T, 0.4, 0, yb + H / 2, -D / 2 + 0.3);
  // underframe
  const s = 2;
  for (const x of [-W / 2 + 6, W / 2 - 6]) for (const z of [-D / 2 + 4, D / 2 - 4]) add(s, LEGS, s, x, LEGS / 2, z, mats.frame);
  for (const z of [-D / 2 + 4, D / 2 - 4]) add(W - 12, s, s, 0, LEGS - s / 2, z, mats.frame);
  // cubby numbers, small, on the edge under each cubby
  for (let n = 1; n <= 8; n++) {
    const c = cubbyOf(n), geo = new THREE.PlaneGeometry(2, 2);
    const uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setX(i, (uv.getX(i) + n - 1) / 8);
    const p = new THREE.Mesh(geo, mats.digit);
    p.position.set(c.cx, c.y0 - (n <= 4 ? t / 2 : T / 2), FRONT + 0.05);
    g.add(p);
  }
  return g;
}

// The patch of floor the shelf's shadow falls on.
const FLOOR = { w: 480, d: 300, x: 60, z: -60 };
/**
 * The shelf never moves, so its floor shadow is worked out once: the outline it
 * throws from each of many points across a large lamp, laid over each other.
 */
function floorShadow() {
  const px = 0.75, N = 51; // small on purpose: scaling it up smooths it
  return canvasTexture(FLOOR.w * px, FLOOR.d * px, (g) => {
    const at = (x, z) => [(x - FLOOR.x + FLOOR.w / 2) * px, (z - FLOOR.z + FLOOR.d / 2) * px];
    // where a box's shadow lands: the hull of its corners, pushed away from the light
    const cast = (x0, x1, y0, y1, z0, z1, L) => {
      const pts = [];
      for (const x of [x0, x1]) for (const y of [y0, y1]) for (const z of [z0, z1]) {
        const k = y / (L[1] - y);
        pts.push(at(x + (x - L[0]) * k, z + (z - L[2]) * k));
      }
      pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      const half = (list) => list.reduce((h, p) => {
        while (h.length > 1 && (h.at(-1)[0] - h.at(-2)[0]) * (p[1] - h.at(-2)[1]) - (h.at(-1)[1] - h.at(-2)[1]) * (p[0] - h.at(-2)[0]) <= 0) h.pop();
        return h.push(p), h;
      }, []);
      const hull = [...half(pts).slice(0, -1), ...half(pts.reverse()).slice(0, -1)];
      hull.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.closePath();
    };
    g.globalCompositeOperation = 'lighter'; // adds the layers up
    g.fillStyle = `rgba(0,0,0,${5 / 255})`;
    for (let i = 0; i < N; i++) {
      const a = i * 2.39996, r = Math.sqrt((i + 0.5) / N) * 340;
      const L = [-90 + Math.cos(a) * r, 520, 260 + Math.sin(a) * r];
      g.beginPath();
      cast(-W / 2, W / 2, LEGS, LEGS + H, -D / 2, D / 2, L);
      for (const x of [-W / 2 + 6, W / 2 - 6]) for (const z of [-D / 2 + 4, D / 2 - 4]) cast(x - 1, x + 1, 0, LEGS, z - 1, z + 1, L);
      g.fill();
    }
  });
}

/** The digits 1 to 8 in a row, white, to be coloured by the material. */
function digitTexture(aniso) {
  return canvasTexture(512, 64, (g) => {
    g.fillStyle = '#fff';
    g.font = '600 44px Figtree, sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    for (let n = 1; n <= 8; n++) g.fillText(String(n), n * 64 - 32, 34);
  }, aniso);
}

/** The outline around the marked cubby. */
function buildMark(material) {
  const g = new THREE.Group(), s = CUBE + 0.6, w = 0.6;
  for (const [bw, bh, x, y] of [[s + w, w, 0, s / 2], [s + w, w, 0, -s / 2], [w, s + w, s / 2, 0], [w, s + w, -s / 2, 0]]) {
    const b = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, 0.3), material);
    b.position.set(x, y, 0);
    g.add(b);
  }
  return g;
}

function buildTurntable(scene, mats, shine) {
  const g = new THREE.Group();
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(44, 7.5, 34), mats.lacquer);
  plinth.position.y = 5.2;
  g.add(plinth);
  for (const x of [-18, 18]) for (const z of [-12, 12]) {
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(2, 2, 1.5, 32), mats.metal);
    foot.position.set(x, 0.75, z);
    g.add(foot);
  }
  const platter = new THREE.Group();
  const plate = new THREE.Mesh(new THREE.CylinderGeometry(15.3, 15.3, 1.4, 96), mats.metal);
  const record = new THREE.Mesh(new THREE.CylinderGeometry(15, 15, 0.2, 96), new THREE.MeshStandardMaterial({ roughness: 0.3, map: grooveTexture(), envMap: shine, envMapIntensity: 0.15 }));
  record.position.y = 0.8;
  const label = new THREE.Mesh(new THREE.CircleGeometry(5, 48), new THREE.MeshStandardMaterial({ color: '#52b7d5', roughness: 0.6 }));
  label.rotation.x = -Math.PI / 2;
  label.position.y = 0.95;
  const spindle = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 2, 12), mats.frame);
  spindle.position.y = 1.2;
  platter.add(plate, record, label, spindle);
  platter.position.set(-3, 9.7, 0);
  const pivot = new THREE.Mesh(new THREE.CylinderGeometry(2, 2, 4, 32), mats.frame);
  pivot.position.set(17, 11, -11);
  const arm = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.7, 23.5), mats.frame);
  arm.position.set(12, 12.2, -0.4);
  arm.rotation.y = 0.444;
  const head = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.2, 3), mats.metal);
  head.position.set(7.2, 11.7, 9.8);
  head.rotation.y = 0.444;
  g.add(platter, pivot, arm, head);
  g.position.set(-44, LEGS + H, 0);
  g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  scene.add(g);
  return { platter, label, record };
}

/** A blurred dark disc, the shadow behind the record on the wall. */
function softDisc() {
  return canvasTexture(128, 128, (g) => {
    const f = g.createRadialGradient(64, 64, 26, 64, 64, 62);
    f.addColorStop(0, 'rgba(0,0,0,0.22)'); f.addColorStop(0.45, 'rgba(0,0,0,0.08)'); f.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = f; g.fillRect(0, 0, 128, 128);
  });
}

function grooveTexture() {
  return canvasTexture(256, 256, (g, w, h) => {
    g.fillStyle = '#17191c'; g.fillRect(0, 0, w, h);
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
    g.fillStyle = lum > 0.45 ? '#111111' : '#ffffff';
    g.save();
    g.translate(x + SW / 2, y + 10);
    g.rotate(Math.PI / 2);
    g.textBaseline = 'middle';
    g.font = '600 17px Figtree, sans-serif';
    const artist = rec.artist.toUpperCase();
    g.fillText(artist, 0, 0, 200);
    const aw = Math.min(200, g.measureText(artist).width);
    g.font = '500 17px Figtree, sans-serif';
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
