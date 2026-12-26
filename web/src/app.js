/* app.js: loads a project, lays it out in 3D and shows the code. Structure comes from analyze.js. */
const $ = id => document.getElementById(id), esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const calm = matchMedia('(prefers-reduced-motion:reduce)').matches, phone = () => innerWidth <= 700;
const LAYER = { presentation: ['Presentation', '#ff8364'], domain: ['Domain', '#e9c46a'], data: ['Data', '#5cc8b5'], app: ['App and shared', '#9db4d6'], other: ['Build and config', '#8f9098'], test: ['Tests', '#74757e'] };
const ROLE = { Screen: '#ff8364', Composable: '#8fb8e8', View: '#f0a0c2', State: '#e9c46a', Events: '#6fcfb9' }, roleCol = (role, f) => role?.startsWith('Screen') ? ROLE.Screen : role === 'View model' ? '#bda6f5' : role?.startsWith('Composable') ? ROLE.Composable : role?.startsWith('View') ? ROLE.View : ROLE[role] || LAYER[f.layer][1];
const INK = { '': '#d4d6db', c: '#7f848c', k: '#e0986a', s: '#85bd84', n: '#62b8cd', a: '#cdb957', t: '#92c5e8', f: '#74aff5', C: '#5ccbb0', p: '#cda1dc', i: '#b3b6bd' };
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem('codemap.' + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('codemap.' + k, JSON.stringify(v)); } catch { } } };
/* Set only when the page is served by the Android Studio plugin: { token, name } */
const IDE = window.IDE || null;
const api = (path, body) => fetch(path, { method: body ? 'POST' : 'GET', headers: { 'X-Code-Map': IDE.token }, body: body && JSON.stringify(body) });
const S = { pics: store.get('pics', true), two: false, follow: store.get('follow', false), code: !window.IDE || store.get('code', true), needBuild: false, model: null, name: '', view: store.get('view', 'screens'), layer: 'all', tests: false, extra: false, shared: true, links: false, open: new Set(), sel: null, hist: [], areas: [], raw: new Map(), images: [], handle: null, demo: false };

/* ---------- reading files ---------- */
const bytes = async id => { const b = atob($(id).textContent.trim()), a = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return new Uint8Array(await new Response(new Blob([a]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()); };
let parser, kotlin, swiftL;
async function initParsers() {
  await TS.Parser.init({ wasmBinary: await bytes('w-core') }); $('bar').value = .3;
  kotlin = await TS.Language.load(await bytes('w-kotlin')); $('bar').value = .6;
  swiftL = await TS.Language.load(await bytes('w-swift')); parser = new TS.Parser();
}
const TEXT = /\.(kt|kts|swift|java|toml|json|md|properties|yml|yaml|gradle|pro)$|AndroidManifest\.xml$|Info\.plist$/i;
const SKIP = /^(\..+|node_modules|Pods|DerivedData|xcuserdata|.*\.xcodeproj|.*\.xcworkspace|.*\.xcassets)$/;
const NOISE = /(^|\/)(package-lock|yarn\.lock|.*\.lock|Package\.resolved|gradle-daemon.*)/;
function ignoreRules(text) { // the parts of .gitignore syntax people use
  return text.split('\n').map(l => l.replace(/\s+$/, '')).filter(l => l && l[0] !== '#').map(l => {
    const no = l[0] === '!'; if (no) l = l.slice(1); const dir = l.endsWith('/'); if (dir) l = l.slice(0, -1);
    const root = l.includes('/'); l = l.replace(/^\//, '');
    const re = l.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*\*\/?/g, '\u0001').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]').replace(/\u0001/g, '(?:.*/)?');
    return { no, dir, re: new RegExp((root ? '^' : '(?:^|/)') + re + '$') };
  });
}
function ignored(rules, path, isDir) { let r = false; for (const x of rules) if ((!x.dir || isDir) && x.re.test(path)) r = !x.no; return r; }
function parseOne(path, text) {
  const ext = path.split('.').pop(); let tree = null;
  if (text.length < 600000 && /^(kt|kts|swift)$/.test(ext)) { parser.setLanguage(ext === 'swift' ? swiftL : kotlin); try { tree = parser.parse(ext === 'kt' ? Analyze.prep(text) : text); } catch { tree = null; } }
  const f = Analyze.parseFile(path, text, tree); tree?.delete(); return f;
}
const tick = () => new Promise(r => setTimeout(r));
async function loadProject(name, texts, imgs, keep) { // texts: Map path -> {text, stamp}
  const old = S.raw, raw = new Map(), changed = []; let n = 0, t = performance.now();
  for (const [p, v] of texts) {
    const o = old.get(p);
    if (keep && o && o.stamp === v.stamp) raw.set(p, o);
    else { raw.set(p, { stamp: v.stamp, file: parseOne(p, v.text ?? await v.read()) }); changed.push(p); }
    if (++n % 20 === 0 && performance.now() - t > 60) { if (!keep) { $('bar').value = n / texts.size; $('msgt').textContent = `Reading ${n} of ${texts.size} files`; } await tick(); t = performance.now(); }
  }
  S.raw = raw; S.name = name;
  for (const { file: f } of raw.values()) { for (const d of f.decls) { d.kids = null; d.view = false; } for (const k of f.toks) k.d = null; f.actuals = f.expects = null; }
  S.model = Analyze.buildModel([...raw.values()].map(x => x.file)); const sees = swift => S.model.files.some(f => (f.ext === 'swift') === swift && f.decls.some(d => d.view)); S.two = sees(true) && sees(false); S.images = imgs || []; Analyze.attachImages(S.model, S.images);
  $('title').textContent = name; $('msg').hidden = true;
  if (!keep) { S.areas = []; S.open.clear(); S.sel = null; S.hist = []; showPanel(null); }
  else if (S.sel) reselect();
  tools(); rebuild(!keep); return changed;
}
async function readPreviews(list) { // list: Map path -> async () => File ; made by "compose-preview render"
  const out = [];
  for (const [p, get] of list) if (p.endsWith('compose-previews/previews.json')) try {
    const dir = p.slice(0, -'previews.json'.length), j = JSON.parse(await (await get()).text());
    for (const v of j.previews || []) for (const c of (v.captures || []).slice(0, 1)) {
      const png = c.renderOutput && (list.get(dir + c.renderOutput) || list.get([...list.keys()].find(k => k.startsWith(dir) && k.endsWith('/' + c.renderOutput.split('/').pop()))));
      if (!png) continue; const file = await png(); if (!/\.(png|gif|webp)$/i.test(file.name)) continue;
      out.push({ fn: v.functionName, file: (v.sourceFile || '').split('/').pop(), label: v.params?.name || v.functionName, url: URL.createObjectURL(file) });
    }
  } catch (e) { console.warn('preview manifest', p, e); }
  return out;
}
const wantPrev = p => /(^|\/)build\/compose-previews\//.test(p);
async function scanHandle(root) {
  const files = new Map(), prev = new Map(), rules = [];
  for (const n of ['.gitignore', '.cbmignore', '.codemapignore']) try { rules.push(...ignoreRules(await (await (await root.getFileHandle(n)).getFile()).text())); } catch { }
  const go = async (dir, base, inBuild) => {
    const jobs = [];
    for await (const [n, h] of dir.entries()) {
      const p = base + n;
      if (h.kind === 'directory') { if (SKIP.test(n)) continue; if (n === 'build' && !inBuild) { jobs.push(dir.getDirectoryHandle(n).then(b => b.getDirectoryHandle('compose-previews')).then(c => go(c, p + '/compose-previews/', true)).catch(() => { })); continue; } if (inBuild || !ignored(rules, p, true)) jobs.push(go(h, p + '/', inBuild)); }
      else if (inBuild) { if (/previews\.json$|\.(png|gif)$/.test(n)) prev.set(p, () => h.getFile()); }
      else if (TEXT.test(n) && !NOISE.test(p) && !ignored(rules, p, false)) jobs.push(h.getFile().then(f => { if (f.size < 1e6) files.set(p, { stamp: f.lastModified + ':' + f.size, read: () => f.text() }); }).catch(() => { }));
    }
    await Promise.all(jobs);
  };
  await go(root, '', false);
  return { files: new Map([...files].sort((a, b) => a[0] < b[0] ? -1 : 1)), prev };
}
async function stampPrev(prev) { let s = ''; for (const [p, g] of prev) if (p.endsWith('previews.json')) s += p + (await g()).lastModified; return s; }
async function openHandle(h) {
  busy('Looking through ' + h.name); const r = await scanHandle(h);
  if (!r.files.size) return fail('No Kotlin or Swift files found in that folder.');
  S.handle = h; S.demo = false; S.prevStamp = await stampPrev(r.prev);
  await loadProject(h.name, r.files, await readPreviews(r.prev)); $('live').textContent = 'Live: updates when you save'; remember(h); note(); watch();
}
let watching = 0;
async function watch() {
  const id = ++watching;
  while (id === watching && S.handle) {
    await new Promise(r => setTimeout(r, 2500)); if (id !== watching || document.hidden) continue;
    try {
      const r = await scanHandle(S.handle), ps = await stampPrev(r.prev);
      const diff = r.files.size !== S.raw.size || [...r.files].some(([p, v]) => S.raw.get(p)?.stamp !== v.stamp);
      if (id !== watching || !diff && ps === S.prevStamp) continue;
      const imgs = ps !== S.prevStamp ? await readPreviews(r.prev) : S.images; const np = ps !== S.prevStamp; S.prevStamp = ps;
      const ch = await loadProject(S.name, r.files, imgs, true);
      toast(np ? 'Screen images updated' : ch.length === 1 ? 'Updated ' + ch[0].split('/').pop() : ch.length ? `Updated ${ch.length} files` : 'Project updated');
    } catch (e) { console.warn(e); $('live').textContent = 'Lost access to the folder. Open it again.'; S.handle = null; }
  }
}
async function openList(list) { // from the plain folder picker
  const all = [...list]; if (!all.length) return; const top = all[0].webkitRelativePath.split('/')[0]; busy('Reading ' + top);
  const rel = f => f.webkitRelativePath.slice(top.length + 1), rules = [];
  for (const f of all) if (/^\.(git|cbm|codemap)ignore$/.test(rel(f))) rules.push(...ignoreRules(await f.text()));
  const files = new Map(), prev = new Map();
  for (const f of all) {
    const p = rel(f), seg = p.split('/'), dirs = seg.slice(0, -1);
    if (wantPrev(p)) { prev.set(p, async () => f); continue; }
    if (!TEXT.test(p) || NOISE.test(p) || f.size > 1e6 || dirs.some(d => SKIP.test(d) || d === 'build')) continue;
    if (ignored(rules, p, false) || dirs.some((_, i) => ignored(rules, seg.slice(0, i + 1).join('/'), true))) continue;
    files.set(p, { stamp: f.lastModified + ':' + f.size, read: () => f.text() });
  }
  if (!files.size) return fail('No Kotlin or Swift files found in that folder.');
  watching++; S.handle = null; S.demo = false; await loadProject(top, new Map([...files].sort((a, b) => a[0] < b[0] ? -1 : 1)), await readPreviews(prev)); $('live').textContent = ''; note();
}
const idb = f => new Promise((ok, no) => { const r = indexedDB.open('codemap', 1); r.onupgradeneeded = () => r.result.createObjectStore('h'); r.onerror = no; r.onsuccess = () => { const q = f(r.result.transaction('h', 'readwrite').objectStore('h')); q.onsuccess = () => ok(q.result); q.onerror = no; }; });
const remember = h => idb(s => s.put(h, 'last')).catch(() => { });
async function pick() {
  if (window.showDirectoryPicker) try { return await openHandle(await showDirectoryPicker({ id: 'codemap' })); } catch (e) { if (e.name === 'AbortError') { $('msg').hidden = !!S.model; return; } if (e.name !== 'SecurityError') { console.error(e); return fail('Could not read that folder: ' + e.message); } }
  $('dir').click();
}
function busy(t) { $('msg').hidden = false; $('msgt').textContent = t; $('bar').hidden = false; $('bar').value = 0; }
function fail(t) { if (S.model) { $('msg').hidden = true; toast(t); } else { $('msg').hidden = false; $('bar').hidden = true; $('msgt').textContent = t; } }
let toastT; function toast(t, act, fn) { const el = $('toast'); el.textContent = t; if (act) { const b = document.createElement('button'); b.textContent = act; b.onclick = () => { el.hidden = true; fn(); }; el.append(b); } el.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => el.hidden = true, act ? 9000 : 3200); }
function note() { $('note').innerHTML = (store.get('hint', 0) || S.areas.length ? '' : `Zoom in over ${S.view === 'screens' ? 'a screen' : 'a folder'} to go inside it, zoom out to come back.<br>`) + (S.demo ? 'Sample: part of the <a href="https://github.com/JetBrains/kotlinconf-app">KotlinConf app</a> by JetBrains, Apache 2.0 licence' : ''); $('note').hidden = !$('note').innerHTML; }

/* ---------- 3D scene ---------- */
const T3 = THREE, V3 = T3.Vector3, stage = $('stage');
let R; try { R = new T3.WebGLRenderer({ canvas: $('c'), antialias: true }); } catch (e) {
  $('bar').hidden = true; $('msgt').textContent = IDE ? 'This panel has no 3D graphics. The map works in your web browser instead.' : 'This browser has no 3D graphics (WebGL), so the map cannot be drawn.';
  if (IDE) { const b = document.createElement('button'); b.className = 'btn main'; b.textContent = 'Open in web browser'; b.onclick = () => api('/api/browser', {}); $('msg').append(b); } throw e;
} R.setPixelRatio(Math.min(devicePixelRatio, 2));
const scene = new T3.Scene(); scene.background = new T3.Color('#17181b');
const cam = new T3.PerspectiveCamera(38, 1, .5, 3000); cam.position.set(0, 40, 40);
const ctl = new T3.OrbitControls(cam, R.domElement); Object.assign(ctl, { enableDamping: !calm, dampingFactor: .14, maxPolarAngle: 1.42, minDistance: 2.5, maxDistance: 900, zoomToCursor: true, screenSpacePanning: false });
ctl.mouseButtons = { LEFT: 2, MIDDLE: 1, RIGHT: 0 }; ctl.touches = { ONE: 1, TWO: 2 }; // drag moves the map, right-drag or two fingers turn it
scene.add(new T3.AmbientLight('#fff', 1.7)); const sun = new T3.DirectionalLight('#fff', 1.6); sun.position.set(-30, 60, 25); scene.add(sun);
const world = new T3.Group(), wires = new T3.Group(); scene.add(world, wires);
const items = new Map(), box = new T3.BoxGeometry(1, 1, 1), plane = new T3.PlaneGeometry(1, 1), CW = 4, CH = 5, TILT = -.86, ROW = 5.9, GAP = 3.8;
const FLOOR = ['#2c2f36', '#3a3e47', '#484d58', '#565c69', '#646b7a', '#727a8a'];
let dirty = 3, moving = false; const draw = () => { dirty = Math.max(dirty, 2); }; ctl.addEventListener('change', draw);
const shape = () => innerWidth > innerHeight * .95; S.wide = shape(); addEventListener('resize', () => { if (S.wide !== shape()) { S.wide = shape(); rebuild(true); if (S.areas.length) fitTo(areaId(areaNow())); } });
const size = () => { const w = stage.clientWidth, h = stage.clientHeight; if (!w || !h) return; R.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); draw(); };
const ro = new ResizeObserver(size); ro.observe(stage);

/* code card textures: small ones for all, sharp ones for the cards near you */
const cvs = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
const HEAD = 248, halves = s => { let best = null; for (const m of s.matchAll(/[a-z0-9_](?=[A-Z])|[A-Z](?=[A-Z][a-z])/g)) { const i = m.index + 1, d = Math.abs(i - s.length / 2); if (!best || d < best[0]) best = [d, i]; } return best && [s.slice(0, best[1]), s.slice(best[1])]; };
function drawCard(it, px) {
  const c = cvs(px, px * 1.25), g = c.getContext('2d'), k = px / 1024, f = it.file; g.scale(k, k);
  g.fillStyle = '#1b1c20'; g.fillRect(0, 0, 1024, 1280);
  g.fillStyle = roleCol(it.role, f); g.fillRect(0, 0, 1024, HEAD);
  g.textBaseline = 'middle'; g.fillStyle = '#1b1c20c8'; g.font = '44px "Hanken Grotesk",sans-serif'; g.fillText(it.role || LAYER[f.layer][0], 34, 46);
  g.fillStyle = '#121316'; const nm = it.title || f.name, wide = (s, px) => { g.font = `600 ${px}px "Hanken Grotesk",sans-serif`; return g.measureText(s).width; }, fit = (list, px) => { while (px > 30 && Math.max(...list.map(s => wide(s, px))) > 960) px -= 2; return px; };
  let rows = [nm], fs = fit(rows, 124); if (fs < 88) { const two = halves(nm), s = two && fit(two, 84); if (s > fs) { rows = two; fs = s; } } // a long name takes two lines, split where a word starts
  wide('', fs); rows.forEach((s, n) => g.fillText(s, 32, rows.length > 1 ? 118 + n * 82 : 156));
  const FS = 21, LH = 28.5, cw = FS * .6, a = Math.max(0, it.line || 0), b = Math.min(f.lines, a + 36), t = f.text;
  g.font = `${FS}px "JetBrains Mono",Menlo,monospace`; const sp = f.spans; let i = 0; const p0 = f.lineStart[a]; while (i < sp.length && sp[i + 1] <= p0) i += 3;
  const mini = px < 400; let ded = 99; for (let l = a; l < b; l++) { const s = lineText(f, l); if (s.trim()) ded = Math.min(ded, s.match(/^ */)[0].length); } if (ded === 99) ded = 0;
  for (let l = a; l < b; l++) {
    const y = HEAD + 30 + (l - a) * LH, ls = f.lineStart[l], le = l + 1 < f.lines ? f.lineStart[l + 1] - 1 : t.length;
    if (!mini) { g.fillStyle = '#565962'; g.textAlign = 'right'; g.fillText(l + 1, 62, y); g.textAlign = 'left'; }
    const put = (s, e, kind) => { s = Math.max(s, ls); e = Math.min(e, le); if (e <= s) return; const x = 82 + (s - ls - ded) * cw; if (x > 1024) return; const str = t.slice(s, e); if (!str.trim()) return; g.fillStyle = INK[kind] || INK['']; g.fillText(str, x, y); };
    let q = ls; while (i > 0 && sp[i - 3 + 1] > ls) i -= 3;
    for (let j = i; j < sp.length && sp[j] < le; j += 3) { if (sp[j + 1] <= ls) { i = j; continue; } if (sp[j] > q) put(q, sp[j], ''); put(sp[j], sp[j + 1], sp[j + 2]); q = Math.max(q, sp[j + 1]); }
    if (q < le) put(q, le, '');
  }
  return c;
}
const lineText = (f, l) => f.text.slice(f.lineStart[l], l + 1 < f.lines ? f.lineStart[l + 1] - 1 : f.text.length);
const PLAIN = /^(src|main|java|kotlin|swift|sources|com|org|net|\w+Main)$/i; // folder names that say little on their own
function drawBlock(n) { // the telling part of the path large, the whole path small above it
  const c = cvs(512, 420), g = c.getContext('2d'), seg = n.label.split('/'), last = n.big; if (seg.length === 1 || last === seg[seg.length - 1]) seg.pop(); g.fillStyle = '#4b505b'; g.fillRect(0, 0, 512, 420);
  g.textBaseline = 'alphabetic'; g.fillStyle = '#b9bac0'; g.font = '30px "Hanken Grotesk",sans-serif';
  let up = seg.join('/'); if (up) { if (n.label !== up) up += '/'; else up += ' '; const rows = []; let cur = ''; for (const s of up.match(/[^/]+\/?/g)) { if (g.measureText(cur + s).width > 456 && cur) { rows.push(cur); cur = ''; } cur += s; } rows.push(cur); const show = rows.length > 3 ? [rows[0], '…', rows[rows.length - 1]] : rows; show.forEach((r, i) => g.fillText(r, 28, 48 + i * 36)); }
  g.fillStyle = '#fff'; let fs = 66; do g.font = `600 ${fs}px "Hanken Grotesk",sans-serif`; while (g.measureText(last).width > 456 && (fs -= 2) > 24); g.fillText(last, 28, 236);
  g.fillStyle = '#d5d6da'; g.font = '34px "Hanken Grotesk",sans-serif'; g.fillText(n.count + (n.count === 1 ? ' file' : ' files'), 28, 292);
  let x = 28; for (const l in LAYER) if (n.layers[l]) { const w = 456 * n.layers[l] / n.count; g.fillStyle = LAYER[l][1]; g.fillRect(x, 336, Math.max(3, w - 3), 34); x += w; } return c;
}
const tex = c => { const t = new T3.CanvasTexture(c); t.colorSpace = T3.SRGBColorSpace; t.anisotropy = 8; t.minFilter = T3.LinearMipmapLinearFilter; return t; };
const bare = c => new T3.MeshBasicMaterial({ color: c, side: T3.DoubleSide });
function mk(id, type, data) {
  const g = new T3.Group(), it = { id, type, g, ...data, to: new V3(), sz: new V3(1, 1, 1), born: performance.now() };
  if (type === 'card') { it.mat = bare('#1a1b1e'); it.m = new T3.Mesh(plane, it.mat); it.m.scale.set(CW, CH, 1); it.m.rotation.x = TILT; it.m.position.set(0, CH / 2 * Math.cos(TILT) + .06, -CH / 2 * Math.sin(-TILT)); g.add(it.m); it.want = 256; }
  else if (type === 'shot') { it.mat = bare('#fff'); it.m = new T3.Mesh(plane, it.mat); it.m.rotation.x = TILT; g.add(it.m); fillShot(it); }
  else if (type === 'block') { const side = new T3.MeshLambertMaterial({ color: '#5a606d' }), top = bare('#fff'); top.map = tex(drawBlock(it.node)); it.mats = [side, top]; it.m = new T3.Mesh(box, [side, side, top, side, side, side]); g.add(it.m); }
  else { it.mat = new T3.MeshLambertMaterial({ color: it.color }); it.m = new T3.Mesh(box, it.mat); g.add(it.m); }
  it.m.userData.it = it; world.add(g); items.set(id, it); return it;
}
function banner(pic, name = 'Android', color = GREEN) { // the platform's name above the picture, large enough to read from afar
  const w = Math.max(pic.width, pic.height * .42), h = Math.round(w * .2), c = cvs(w, pic.height + h), g = c.getContext('2d'); g.fillStyle = '#2a2c31'; g.fillRect(0, 0, w, c.height); g.fillStyle = color; g.fillRect(0, 0, w, h); g.fillStyle = '#121316'; g.font = `600 ${h * .66}px "Hanken Grotesk",sans-serif`; g.textBaseline = 'middle'; g.textAlign = 'center'; g.fillText(name, w / 2, h * .53); g.drawImage(pic, (w - pic.width) / 2, h); return c;
}
function fillShot(it) { // the picture, or a grey phone with a few words until there is one
  const im = it.im; it.shown = im.url || words(im); const show = pic => { const c = S.two ? banner(pic) : pic; it.mat.map?.dispose(); it.mat.map = tex(c); it.mat.needsUpdate = true; const k = Math.min(CW / c.width, CH / c.height), w = c.width * k, h = c.height * k; it.m.scale.set(w, h, 1); it.m.position.set(0, h / 2 * Math.cos(TILT) + .06, -h / 2 * Math.sin(-TILT)); draw(); };
  if (!im.url) { const c = cvs(400, 800), g = c.getContext('2d'); g.fillStyle = '#6a7180'; g.fillRect(0, 0, 400, 800); g.fillStyle = '#fff'; g.font = '34px "Hanken Grotesk",sans-serif'; let y = 90, line = ''; for (const w of words(im).split(' ')) { if (g.measureText(line + w).width > 330) { g.fillText(line, 36, y); y += 44; line = ''; } line += w + ' '; } g.fillText(line, 36, y); return show(c); }
  const i = new Image(), u = im.url; i.onload = () => { if (it.im.url !== u) return; const s = Math.min(1, 1400 / i.height), c = cvs(i.width * s, i.height * s), x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(i, 0, 0, c.width, c.height); show(c); }; i.src = u;
}
function kill(it) { world.remove(it.g); for (const m of it.mats || [it.mat]) { m.map?.dispose(); m.dispose(); } it.hi?.dispose(); items.delete(it.id); }
let seen; function place(id, type, data, x, y, z, w, h, d) {
  let it = items.get(id); if (it && (it.type !== type || type === 'block' && it.node.count !== data.node.count)) { kill(it); it = null; }
  const fresh = !it; if (it) { const f = it.file; Object.assign(it, data); if (data.color) it.mat.color.set(data.color); if (type === 'card' && (f !== it.file)) { it.has = 0; } if (type === 'shot' && it.shown !== (it.im.url || words(it.im))) fillShot(it); } else it = mk(id, type, data);
  it.to.set(x, y, z); it.sz.set(w, h, d); if (fresh) { it.g.position.copy(it.to); if (type === 'floor' || type === 'block') it.m.scale.copy(it.sz); it.g.scale.setScalar(calm ? 1 : .6); } seen.add(id); return it;
}

/* ---------- folders ---------- */
const visible = f => (S.layer === 'all' ? f.layer !== 'test' : f.layer === S.layer) || (S.tests && f.layer === 'test');
function tree() {
  const root = { name: '', path: '', dirs: new Map(), files: [] };
  for (const f of S.model.files) if (visible(f)) { let n = root, p = ''; const seg = f.path.split('/'); seg.pop(); for (const s of seg) { p += (p ? '/' : '') + s; let c = n.dirs.get(s); if (!c) n.dirs.set(s, c = { name: s, path: p, dirs: new Map(), files: [] }); n = c; } n.files.push(f); }
  // folders that hold nothing but one folder are joined into one step
  const squash = n => { let label = n.name; while (!n.files.length && n.dirs.size === 1) { n = [...n.dirs.values()][0]; label += (label ? '/' : '') + n.name; } const kids = [...n.dirs.values()].map(squash), o = { id: n.path, label, kids, files: n.files, count: n.files.length, layers: {} }; for (const f of n.files) o.layers[f.layer] = (o.layers[f.layer] || 0) + 1; o.big = [...label.split('/')].reverse().find(s => !PLAIN.test(s)) || label.split('/').pop(); for (const k of kids) if (kids.some(x => x !== k && x.big === k.big)) k.alt = 1; for (const k of kids) if (k.alt) { const s = k.label.split('/'); k.big = s.find((x, i) => kids.every(o => o === k || o.label.split('/')[i] !== x)) || k.big; }
    for (const k of kids) { o.count += k.count; for (const l in k.layers) o.layers[l] = (o.layers[l] || 0) + k.layers[l]; } return o; };
  const r = squash(root); r.root = true; if (!r.label) r.label = S.name; return r;
}
const isOpen = n => n.root || S.open.has(n.id) || [...S.open].some(p => p.startsWith(n.id + '/'));
function shelf(list, gap, wide, room) { const W = Math.max(...list.map(i => i.w), room); let x = 0, z = 0, row = 0, mx = 0; for (const i of list) { if (x > 0 && x + i.w > W + .01) { x = 0; z += row + gap; row = 0; } i.x = x; i.z = z; x += i.w + gap; row = Math.max(row, i.d); mx = Math.max(mx, x - gap); } return [mx, z + row]; }
function measure(n, depth) {
  if (!isOpen(n)) return { n, w: 4.6, d: 4, h: .5 + Math.log2(n.count + 1) * .28 };
  const kids = n.kids.map(k => measure(k, depth + 1)).sort((a, b) => !!b.list - !!a.list || b.n.count - a.n.count), card = f => ({ f, w: CW, d: ROW - .75 });
  const wide = S.wide ? 1.45 : .95, sp = Analyze.splitFolder(n.files, S.mainFiles), parts = sp ? [sp.main.map(card), sp.rest.map(card), kids] : [kids, n.files.map(card)], out = [], trays = []; let w = 0, z = 0;
  const all = parts.flat(), room = Math.sqrt(all.reduce((t, i) => t + (i.w + .75) * (i.d + .75), 0)) * wide; // same width for every group
  parts.forEach((list, k) => { if (!list.length) return; const [pw, pd] = shelf(list, .75, 0, room); for (const i of list) i.z += z; if (sp && k < 2) trays.push({ k, z, d: pd }); out.push(...list); w = Math.max(w, pw); const next = parts.slice(k + 1).find(l => l.length); z += pd + (!next ? 0 : next === kids ? 1.6 : sp ? GAP : 1.9); }); return { n, list: out, trays, w: w + 1.6, d: z + 2.5, depth };
}
function layoutFolders() {
  S.roles = new Map(); for (const f of S.model.files) if (f.layer === 'presentation') { const d = f.decls.find(d => d.view && f.name.startsWith(d.name)) || f.decls.find(d => d.view); if (d) S.roles.set(f, kind(d)); }
  for (const b of S.model.bundles) for (const [k, l] of [['Events', b.events], ['State', b.states], ['View model', b.vms], ['Screen', b.screens]]) for (const d of l) S.roles.set(d.file, k);
  S.mainFiles = new Set(S.model.bundles.flatMap(b => [...b.screens, ...b.vms, ...b.states, ...b.events]).map(d => d.file)); const t = S.tree = tree(), m = measure(t, 0); if (!t.count) return;
  const go = (m, x, z, y) => { // x,z = back-left corner
    const n = m.n; if (!m.list) { place('d:' + n.id, 'block', { node: n }, x + m.w / 2, y + m.h / 2, z + m.d / 2, m.w, m.h, m.d); return; }
    place('p:' + n.id, 'floor', { node: n, color: FLOOR[Math.min(m.depth, 5)], label: areaNow()?.folder === n.id ? '' : n.label, depth: m.depth }, x + m.w / 2, y + .15, z + m.d / 2, m.w, .3, m.d);
    for (const t of m.trays) { const c = FLOOR[Math.min(m.depth + (t.k ? 1 : 2), 5)]; place((t.k ? 'h:' : 'm:') + n.id, 'floor', { node: n, tray: c, color: c, label: areaNow()?.folder === n.id || areaNow() == null && n.root ? (t.k ? 'Helpers' : 'Main files') : '' }, x + m.w / 2, y + .22, z + .8 + t.z + t.d / 2 - .1, m.w - .7, .3, t.d + .9); }
    for (const k of m.list) { const kx = x + .8 + k.x, kz = z + .8 + k.z; if (k.f) place('f:' + k.f.path, 'card', { file: k.f, line: startLine(k.f), role: S.roles.get(k.f) || '', title: '' }, kx + CW / 2, y + .38, kz + k.d - .15, CW, CH, k.d); else go(k, kx, kz, y + .3); }
  };
  go(m, -m.w / 2, -m.d / 2, 0);
}
function startLine(f) { const d = f.decls.filter(d => !d.parent && !Analyze.isPreview(d)); if (!d.length) return 0; const main = d.find(x => f.name.startsWith(x.name)) || d.find(x => !x.mods.includes('private')) || d[0]; return main.line; }
function openFolder(id) { S.open.add(id); rebuild(); fitTo('p:' + id); }
function closeFolder(id) { for (const p of [...S.open]) if (p === id || p.startsWith(id + '/')) S.open.delete(p); rebuild(); draw(); }
function reveal(f) { let n = S.tree = tree(), up = ''; for (;;) { const k = n.kids.find(k => f.path.startsWith(k.id + '/')); if (!k) break; up = k.id; n = k; } if (up) S.open.add(up); }

/* ---------- screens ---------- */
const kind = d => d.file.ext === 'swift' ? 'View' : 'Composable'; // SwiftUI component or Compose component
function cardsOf(b) {
  const out = [], put = (d, role) => { if (!out.some(c => c.d.file === d.file && Math.abs(c.d.line - d.line) < 3)) out.push({ d, role, file: d.file }); };
  const both = b.screens.some(s => s.file.ext === 'swift') && b.screens.some(s => s.file.ext !== 'swift');
  for (const s of b.screens) put(s, both ? (s.file.ext === 'swift' ? 'Screen, iOS' : /\/commonMain\//.test(s.file.path) ? 'Screen, shared' : 'Screen, Android') : 'Screen');
  for (const s of b.vms) put(s, 'View model'); for (const s of b.states) put(s, 'State'); for (const s of b.events) put(s, 'Events');
  const parts = b.parts.map(d => ({ d, role: kind(d), file: d.file })), data = S.extra ? b.data.map(d => ({ d, role: LAYER[d.file.layer][0], file: d.file })) : [];
  const groups = [parts.filter(c => c.role === 'Composable'), parts.filter(c => c.role === 'View'), data].filter(g => g.length);
  return { main: out, groups, parts: groups.flat() };
}
/* inside a screen, the screens it leads to and comes from stand beside it as doors */
function doors(e, x0, z0) {
  const inn = [...e.b.from.keys()], out = [...e.b.to.keys()], W = 5.6, D = 1.9;
  const put = (list, way, f) => list.forEach((b, j) => { const [x, z] = f(j, list.length); place('d' + way + ':' + b.id, 'floor', { bundle: b, door: way, tray: '#33363e', color: '#33363e', label: b.name }, x, .15, z, W, .3, D); });
  if (S.wide) { const col = side => (j, n) => { const per = Math.max(3, Math.min(7, Math.ceil(n / 2))), rows = Math.min(per, n); return [side < 0 ? x0 - 2.6 - W / 2 - Math.floor(j / per) * (W + .6) : x0 + e.w + 2.6 + W / 2 + Math.floor(j / per) * (W + .6), z0 + e.d / 2 + (j % per - (rows - 1) / 2) * (D + .9)]; }; put(inn, 'i', col(-1)); put(out, 'o', col(1)); }
  else { const per = Math.max(2, Math.floor((e.w + 2) / (W + .5))), row = z => j => [x0 + W / 2 + (j % per) * (W + .5), z(Math.floor(j / per))]; put(inn, 'i', row(k => z0 - 5.8 - k * (D + .6))); put(out, 'o', row(k => e.below + 3 + k * (D + .6))); }
}
/* inside a screen, the shared components it uses stand on a base of their own below it */
const nearOf = b => S.shared ? S.model.shared.filter(s => s.users.has(b)) : [];
function nearShared(e, x0, z0) {
  const list = nearOf(e.b); if (!list.length) return null;
  const groups = ['Composable', 'View'].map(k => list.filter(s => kind(s.d) === k)).filter(g => g.length), per = Math.max(e.per, Math.min(Math.max(...groups.map(g => g.length)), S.wide ? 8 : 4));
  const w = Math.max(e.w, per * (CW + .5) + .9), rows = groups.reduce((n, g) => n + Math.ceil(g.length / per), 0), d = rows * ROW + 1.1, z = z0 + e.d + 3.2, cx = x0 + e.w / 2, used = Math.max(...groups.map(g => Math.min(per, g.length))) * (CW + .5) - .5; let r = 0;
  place('n:' + e.b.id, 'floor', { near: true, color: '#33363e', label: 'Shared components used by ' + e.b.name }, cx, .15, z + d / 2, w, .3, d);
  for (const g of groups) { g.forEach((s, j) => sharedCard(s, true, cx - used / 2 + CW / 2 + (j % per) * (CW + .5), z + 4.4 + (r + Math.floor(j / per)) * ROW)); r += Math.ceil(g.length / per); }
  return { w, end: z + d };
}
const sharedCard = (s, near, x, z) => place('v:' + s.d.file.path, 'card', { file: s.d.file, line: s.d.line, role: kind(s.d) + ' in ' + s.users.size + ' screens', title: s.d.name, d: s.d, users: s.users, near }, x, .3, z, CW, CH, 3);
function layoutScreens() {
  const B = S.model.bundles, depth = new Map(); if (!B.length) return;
  let start = B.filter(b => b.start); if (!start.length) start = B.filter(b => !b.from.size && b.to.size); if (!start.length) start = [B.reduce((a, b) => b.to.size > a.to.size ? b : a)];
  let q = [...start]; q.forEach(b => depth.set(b, 0)); while (q.length) { const b = q.shift(); for (const c of b.to.keys()) if (!depth.has(c)) { depth.set(c, depth.get(b) + 1); q.push(c); } }
  const boxes = B.map(b => {
    const c = cardsOf(b), im = b.images.slice(0, 4), row = im.length + c.main.length, w = Math.max(row, Math.min(Math.max(0, ...c.groups.map(g => g.length)), Math.max(4, row + 1)), 1), rows = c.groups.reduce((n, g) => n + Math.ceil(g.length / w), 0);
    return { b, c, im, per: w, rows, w: w * (CW + .5) + 1.1, d: 5.9 + (rows ? rows * ROW + GAP : 0), col: depth.has(b) ? depth.get(b) : -1 };
  });
  const cols = new Map(); for (const x of boxes) (cols.get(x.col) || cols.set(x.col, []).get(x.col)).push(x);
  const order = [...cols.keys()].filter(k => k >= 0).sort((a, b) => a - b); if (cols.has(-1)) order.push(-1);
  const wide = S.wide, area = boxes.reduce((s, b) => s + (b.w + 3) * (b.d + 3), 0); let X = 0, zEnd = 0;
  if (wide) { // one column per step away from the start, wrapped when a column gets long
    const pack = (target, gz) => {
      let x = 0; const runs = []; let prev = new Map();
      for (const k of order) {
        const list = cols.get(k).sort((a, b) => avg(a.b, prev) - avg(b.b, prev)); let z = 0, wmax = 0, run = []; runs.push(run);
        for (const e of list) { if (z > 0 && z + e.d > target) { x += wmax + 3; z = 0; wmax = 0; runs.push(run = []); } e.x = x; e.z = z; run.push(e); z += e.d + gz; wmax = Math.max(wmax, e.w); }
        x += wmax + 5; for (const e of list) prev.set(e.b, e.z);
      }
      const H = r => r[r.length - 1].z + r[r.length - 1].d, h = Math.max(...runs.map(H)); for (const r of runs) { const o = (h - H(r)) / 2; for (const e of r) e.z += o; } return [x - 5, h];
    };
    let best = null; const want = Math.max(.9, cam.aspect) * .8;
    for (let t = 16; t < Math.sqrt(area) * 2.4 + 20; t += 4) for (const gz of [3, 5, 7.5]) { const [w, h] = pack(t, gz), sc = Math.abs(Math.log(w / (h + 8) / want)) + gz * .012; if (!best || sc < best[0]) best = [sc, t, gz]; }
    [X, zEnd] = pack(best[1], best[2]);
  } else { // one band per step, reading down
    const W = Math.max(...boxes.map(b => b.w), Math.sqrt(area * .62)); let z = 0;
    for (const k of order) { let x = 0, row = 0; for (const e of cols.get(k)) { if (x > 0 && x + e.w > W) { x = 0; z += row + 3; row = 0; } e.x = x; e.z = z; x += e.w + 3; row = Math.max(row, e.d); X = Math.max(X, x - 3); } z += row + 6; }
    zEnd = z - 6;
  }
  const ox = -X / 2, oz = -zEnd / 2;
  const here = areaNow();
  for (const e of boxes) {
    const x0 = ox + e.x, z0 = oz + e.z, inside = here?.bundle === e.b, floor = { bundle: e.b, color: '#3b3f48' }; place('b:' + e.b.id, 'floor', { ...floor, label: inside ? '' : e.b.name }, x0 + e.w / 2, .15, z0 + e.d / 2, e.w, .3, e.d);
    if (e.rows) { place('m:' + e.b.id, 'floor', { ...floor, tray: '#575d69', color: '#575d69', label: inside ? 'Main files' : '' }, x0 + e.w / 2, .24, z0 + 2.95, e.w - .5, .3, 5.4); place('h:' + e.b.id, 'floor', { ...floor, tray: '#454a54', color: '#454a54', label: inside ? 'Helpers' : '' }, x0 + e.w / 2, .2, z0 + 7.4 + (e.d - 7.65) / 2, e.w - .5, .3, e.d - 7.65); }
    let i = 0, r = 0; const at = (r, i) => [x0 + .8 + CW / 2 + i * (CW + .5), .4, z0 + 4.7 + (r ? GAP + r * ROW : 0)];
    const card = (c, pos) => place('c:' + e.b.id + ':' + c.file.path + '#' + c.d.name, 'card', { file: c.file, line: c.d.line, role: c.role, title: c.d.name, bundle: e.b, d: c.d }, ...pos, CW, CH, 3);
    e.im.forEach((im, n) => place('s:' + e.b.id + ':' + n, 'shot', { im, bundle: e.b, tipT: (S.two ? 'Android: ' : '') + im.label }, ...at(0, i++), CW, CH, 3));
    for (const c of e.c.main) card(c, at(0, i++));
    for (const g of e.c.groups) { g.forEach((c, j) => card(c, at(r + 1 + Math.floor(j / e.per), j % e.per))); r += Math.ceil(g.length / e.per); }
    if (inside) { const t = nearShared(e, x0, z0), w = Math.max(e.w, t ? t.w : 0); doors({ ...e, w: S.wide ? w : e.w, below: t ? t.end : z0 + e.d }, S.wide ? x0 - (w - e.w) / 2 : x0, z0); }
  }
  const sh = S.shared ? S.model.shared : []; if (sh.length) {
    const per = Math.max(4, Math.floor((X - 1) / (CW + .5))), n = Math.min(per, sh.length), w = n * (CW + .5) + .9, rows = Math.ceil(sh.length / per), d = rows * ROW - .4, z0 = zEnd / 2 + 5;
    place('b:shared', 'floor', { shared: true, color: '#303339', label: here?.shared ? '' : 'Components used by several screens' }, 0, .15, z0 + d / 2, w, .3, d);
    const near = new Set(here?.bundle ? nearOf(here.bundle) : []); sh.forEach((s, j) => near.has(s) || sharedCard(s, false, -w / 2 + .7 + CW / 2 + (j % per) * (CW + .5), z0 + 4.4 + Math.floor(j / per) * ROW));
  }
}
const avg = (b, z) => { const f = [...b.from.keys()].filter(x => z.has(x)); return f.length ? f.reduce((s, x) => s + z.get(x), 0) / f.length : 1e6; };

function rebuild(fit) {
  if (!S.model) return; seen = new Set(); while (S.areas.length && !areaNow()) S.areas.pop(); S.view === 'folders' ? layoutFolders() : layoutScreens();
  for (const it of [...items.values()]) if (!seen.has(it.id)) kill(it);
  const A = areaNow(); for (const it of items.values()) { it.goal = inArea(it, A) ? 1 : 0; if (it.goal) it.g.visible = true; } crumbs();
  const none = S.view === 'screens' && !S.model.bundles.length; if (none) toast('No screens found, so here are the folders.'); if (none) return setView('folders');
  if (S.view === 'folders' && !S.tree.count) toast('No files in this layer.');
  moving = !calm; if (calm) for (const it of items.values()) snap(it); labels(); wire(); if (fit) fitTo(null, true); draw();
}
const snap = it => { it.g.position.copy(it.to); it.g.scale.setScalar(it.goal || .001); it.g.visible = !!it.goal; if (it.type === 'floor' || it.type === 'block') it.m.scale.copy(it.sz); };

/* ---------- arrows ---------- */
function anchor(id) { const it = items.get(id); if (!it) return null; const p = it.to.clone(); if (it.type === 'card') { p.y += 2.6; p.z -= 2.8; } else p.y += it.sz.y / 2; return p; }
function arrow(a, b, col, op, r, lift) {
  const d = a.distanceTo(b); if (d < .1) return; const mid = a.clone().add(b).multiplyScalar(.5); mid.y += lift != null ? .5 + d * lift : Math.min(16, 2.5 + d * .28);
  const cv = new T3.QuadraticBezierCurve3(a, mid, b), m = new T3.MeshBasicMaterial({ color: col, transparent: op < 1, opacity: op, depthWrite: op === 1 });
  wires.add(new T3.Mesh(new T3.TubeGeometry(cv, 28, r, 6), m)); const cone = new T3.Mesh(new T3.ConeGeometry(r * 3.4, r * 9, 10), m); cone.position.copy(cv.getPoint(.97)); cone.quaternion.setFromUnitVectors(new V3(0, 1, 0), cv.getTangent(.97).normalize()); wires.add(cone);
}
function folderNode(f) { const c = 'f:' + f.path; if (items.has(c)) return items.get(c).goal ? c : null; let best = null; for (const it of items.values()) if (it.goal && it.type === 'block' && (f.path.startsWith(it.node.id + '/')) && (!best || it.node.id.length > best.node.id.length)) best = it; return best && best.id; }
let wireR = .08; const thick = () => Math.max(.025, Math.min(.3, cam.position.distanceTo(ctl.target) * .0011)); // arrows keep their width on screen
/* arrows between files: down from the foot of a card to the head of one in front, or over the top to a neighbour */
function join(a, b, col, op, r) {
  const A = items.get(a), B = items.get(b); if (!A || !B || !A.goal || !B.goal) return; const p = A.to.clone(), q = B.to.clone(), head = (it, v, dx) => { if (it.type === 'card') { v.y += 3.3; v.z -= 3.8; } else v.y += it.sz.y / 2; v.x += dx; };
  const side = Math.sign(q.x - p.x) || 1;
  if (q.z - p.z > 3) { if (A.type === 'card') { p.y += .1; p.z += .05; } p.x += side * Math.min(1.4, Math.abs(q.x - p.x) * .12); head(B, q, -side * Math.min(1, Math.abs(q.x - p.x) * .06)); arrow(p, q, col, op, r, .05); }
  else if (p.z - q.z > 3) { head(A, p, side * .9); q.y += .1; q.x -= side * .7; arrow(p, q, col, op, r, .05); }
  else { head(A, p, side * .9); head(B, q, -side * .9); arrow(p, q, col, op, r, .22); }
}
function wire() {
  wireR = thick(); const R1 = wireR, R2 = wireR * 1.6;
  for (const m of [...wires.children]) { m.geometry.dispose(); m.material.dispose(); wires.remove(m); }
  const lit = new Set(), sel = S.sel; let any = false;
  const A = areaNow();
  if (A?.bundle) { // inside one screen: how its files use each other, and its doors
    const cards = [...items.values()].filter(i => i.type === 'card' && i.goal), me = sel?.file && cards.find(c => c.file === sel.file && (!sel.d || c.d === sel.d)), base = items.get('b:' + A.bundle.id); if (me) { any = true; lit.add(me.id); }
    for (const [a, c] of Analyze.cardLinks(cards)) { const out = a === me?.id, inn = c === me?.id; if (!out && !inn && (items.get(a).near || items.get(c).near)) continue; if (out) lit.add(c); if (inn) lit.add(a); join(a, c, out ? '#ff8364' : inn ? '#7fb4e8' : '#c9ccd6', me && !out && !inn ? .18 : 1, out || inn ? R2 : R1); }
    for (const it of items.values()) if (it.door) { const o = it.door === 'o', tall = !S.wide, p = base.to.clone(), q = it.to.clone(); p.y = q.y = .4; if (tall) { const n = o && items.get('n:' + A.bundle.id); if (n) p.z = n.to.z + n.sz.z / 2; else p.z += (o ? 1 : -1) * base.sz.z / 2; p.x = q.x; q.z += (o ? -1 : 1) * it.sz.z / 2; } else { p.x += (o ? 1 : -1) * base.sz.x / 2; p.z += (q.z - p.z) * .5; q.x += (o ? -1 : 1) * it.sz.x / 2; } o ? arrow(p, q, '#ff8364', 1, R1, .06) : arrow(q, p, '#7fb4e8', 1, R1, .06); }
    for (const it of items.values()) if (it.type === 'shot') lit.add(it.id);
  } else if (S.view === 'screens') {
    const b = sel?.bundle, sv = sel?.file && S.model.shared.find(s => s.d.file === sel.file); if (b) { any = true; lit.add('b:' + b.id); }
    const pos = (x, o) => { const it = items.get('b:' + x.id); const dx = Math.sign(o.to.x - it.to.x) || 1; return new V3(it.to.x + dx * it.sz.x * .46, .4, it.to.z + it.sz.z * .12); };
    for (const a of S.model.bundles) for (const c of a.to.keys()) {
      const ia = items.get('b:' + a.id), ic = items.get('b:' + c.id); if (!ia?.goal || !ic?.goal) continue; const out = b === a, inn = b === c;
      if (out) lit.add('b:' + c.id); if (inn) lit.add('b:' + a.id);
      if (b && !out && !inn) continue; arrow(pos(a, ic), pos(c, ia), out ? '#ff8364' : inn ? '#7fb4e8' : '#a5a8b3', b ? 1 : .8, b ? R2 : R1);
    }
    if (!b && sv) { any = true; const id = 'v:' + sv.d.file.path; lit.add(id); for (const u of A ? [] : sv.users) { const t = items.get('b:' + u.id); if (t) { lit.add('b:' + u.id); arrow(pos(u, items.get(id)), anchor(id), '#7fb4e8', 1, R1); } } }
    for (const it of items.values()) if (it.bundle && lit.has('b:' + it.bundle.id)) lit.add(it.id);
  } else {
    const f = sel?.file, me = f && folderNode(f);
    if (me) {
      any = true; lit.add(me); const done = new Set();
      const go = (set, col, out) => { for (const o of set) { const id = folderNode(o); if (!id || id === me || done.has(id + out)) continue; done.add(id + out); lit.add(id); out ? join(me, id, col, 1, R2) : join(id, me, col, 1, R2); } };
      go(f.out.keys(), '#ff8364', true); go(f.in.keys(), '#7fb4e8', false); go(f.actuals || [], '#cdb957', true); go(f.expects || [], '#cdb957', false);
    } else if (S.links || A) {
      const agg = new Map(); for (const a of S.model.files) { const ia = visible(a) && folderNode(a); if (!ia) continue; for (const [c, n] of a.out) { const ic = visible(c) && folderNode(c); if (!ic || ic === ia) continue; const k = ia + '\n' + ic; agg.set(k, (agg.get(k) || 0) + 1); } }
      const lead = k => k.split('\n').some(i => S.mainFiles.has(items.get(i).file)) ? 1 : 0;
      for (const [k, n] of [...agg].sort((a, b) => lead(b[0]) - lead(a[0]) || b[1] - a[1]).slice(0, A ? 90 : 220)) { const [a, c] = k.split('\n'); join(a, c, '#c9ccd6', A ? .85 : .6, R1 * (.7 + Math.min(2, Math.log2(n) * .4))); }
    }
  }
  for (const it of items.values()) { it.dim = any && !lit.has(it.id) && it.type !== 'floor'; const c = it.dim ? '#77777c' : '#ffffff'; if (it.type === 'card' || it.type === 'shot') { if (it.mat.map) it.mat.color.set(c); } else if (it.type === 'block') it.mats[1].color.set(it.dim ? '#77777c' : '#fff'); it.on = lit.has(it.id); if (it.tray) it.mat.color.set(it.tray); else if (it.bundle && it.type === 'floor') it.mat.color.set(!A && sel?.bundle === it.bundle ? '#7a4a3b' : '#3b3f48'); }
  for (const l of L) if (!l.it.tray) { l.el.classList.toggle('sel', !!l.it.bundle && sel?.bundle === l.it.bundle); l.el.classList.toggle('off', any && !!l.it.bundle && !lit.has(l.it.id)); }
  draw();
}

/* ---------- name labels ---------- */
let L = [];
function labels() {
  $('labels').textContent = ''; L = [];
  for (const it of items.values()) if (it.type === 'floor' && it.label && it.goal) {
    const el = document.createElement('button'), n = it.node; el.textContent = it.label; el.classList.toggle('fold', !!n || !!it.tray);
    if (it.door) { el.onclick = () => enter({ bundle: it.bundle }); el.title = 'Go to ' + it.label; }
    else if (it.tray) el.style.pointerEvents = 'none';
    else if (n && !n.root) { const s = document.createElement('small'); s.textContent = 'close'; el.append(s); el.title = 'Close this folder'; el.onclick = () => closeFolder(n.id); }
    else if (it.bundle) { el.onclick = () => choose({ bundle: it.bundle }); el.ondblclick = () => enter({ bundle: it.bundle }); } else el.style.pointerEvents = 'none';
    const at = !it.door && targetOf(it); if (at?.path) { el.dataset.path = at.path; if (at.dir) el.dataset.dir = ''; }
    $('labels').append(el); L.push({ it, el, w: 0 });
  }
  for (const l of L) { l.w = l.el.offsetWidth; l.h = l.el.offsetHeight; }
}
const pv = new V3();
function placeLabels() {
  const W = stage.clientWidth, H = stage.clientHeight, used = [];
  const list = L.map(l => { const p = l.it.g.position, s = l.it.m.scale; pv.set(p.x - s.x / 2 + .3, p.y + .2, p.z + s.z / 2 - .3).project(cam); let x = (pv.x + 1) / 2 * W, y = (1 - pv.y) / 2 * H; if (l.it.tray && !l.it.door) { pv.set(p.x - s.x / 2, p.y, p.z).project(cam); x = Math.max(4, (pv.x + 1) / 2 * W - l.w - 10); y = (1 - pv.y) / 2 * H + l.h / 2; } pv.set(p.x + s.x / 2, p.y, p.z + s.z / 2).project(cam); return { l, x, y: y - l.h + 4, z: pv.z, wide: (pv.x + 1) / 2 * W - x }; }).sort((a, b) => (b.l.it === S.selIt) - (a.l.it === S.selIt) || b.wide - a.wide);
  for (const o of list) {
    const { l, x, y } = o, off = o.z > 1 || x > W || y > H || x + l.w < 0 || y + l.h < 0 || o.wide < 26 || used.some(u => x < u[0] + u[2] && x + l.w > u[0] && y < u[1] + u[3] && y + l.h > u[1]);
    l.el.style.visibility = off ? 'hidden' : ''; if (!off) { used.push([x, y, l.w, l.h]); l.el.style.transform = `translate(${x | 0}px,${y | 0}px)`; }
  }
}

/* ---------- camera ---------- */
let fly = null;
function fitTo(id, now) {
  const b = new T3.Box3(), list = id ? [items.get(id), ...(areaNow()?.bundle && id === areaId(areaNow()) ? [...items.values()].filter(i => i.near && i.type === 'floor' || i.door && $('panel').hidden) : [])] : [...items.values()].filter(i => i.type === 'floor' && i.goal); if (!list[0]) return;
  for (const i of list) { b.expandByPoint(new V3(i.to.x - i.sz.x / 2, 0, i.to.z - i.sz.z / 2 - .5)); b.expandByPoint(new V3(i.to.x + i.sz.x / 2, 4, i.to.z + i.sz.z / 2 + .5)); }
  const t = b.getCenter(new V3()), dir = new V3(0, 1.22, 1).normalize(), probe = cam.clone(); t.y = 0; let dist = b.getSize(pv).length() * 1.2 + 6;
  for (let n = 0; n < 9; n++) { // look through a test camera, then centre and scale until the content fills the view
    probe.position.copy(t).addScaledVector(dir, dist); probe.lookAt(t); probe.updateMatrixWorld(); let x0 = 9, x1 = -9, y0 = 9, y1 = -9;
    for (const x of [b.min.x, b.max.x]) for (const y of [0, b.max.y]) for (const z of [b.min.z, b.max.z]) { pv.set(x, y, z).project(probe); x0 = Math.min(x0, pv.x); x1 = Math.max(x1, pv.x); y0 = Math.min(y0, pv.y); y1 = Math.max(y1, pv.y); }
    const tan = Math.tan(cam.fov * Math.PI / 360); t.z -= (y0 + y1) / 2 * dist * tan / .77 * .8; t.x += (x0 + x1) / 2 * dist * tan * cam.aspect; dist = Math.max(8, dist * Math.max((x1 - x0) / 1.88, (y1 - y0) / (stage.clientHeight < 300 ? 1.5 : 1.78)));
  }
  S.fitD = dist; go(t, t.clone().addScaledVector(dir, dist), now);
}
function go(t, p, now) { if (now || calm) { ctl.target.copy(t); cam.position.copy(p); ctl.update(); fly = null; draw(); } else fly = { t0: performance.now(), a: ctl.target.clone(), b: t, c: cam.position.clone(), d: p }; }
function faceCard(it) { const c = it.to.clone(); c.y += CH / 2 * Math.cos(TILT); c.z -= CH / 2 * Math.sin(-TILT); const n = new V3(0, -Math.sin(TILT), Math.cos(TILT)); go(c, c.clone().addScaledVector(n, Math.max(8.2, 6.6 / Math.min(1, cam.aspect)))); }

const fr = new V3();
function textures() { // draw a few cards per frame; sharp ones only close to the camera
  let budget = 5, near = []; const H = stage.clientHeight * R.getPixelRatio(), k = H / (2 * Math.tan(cam.fov * Math.PI / 360));
  for (const it of items.values()) if (it.type === 'card' && it.goal) { fr.copy(it.g.position); fr.y += 2; const dist = fr.distanceTo(cam.position); fr.project(cam); it.px = Math.abs(fr.x) < 1.25 && Math.abs(fr.y) < 1.35 && fr.z < 1 ? CW * k / dist : 0; near.push(it); }
  near.sort((a, b) => b.px - a.px); let sharp = 0, more = false;
  for (const it of near) {
    const want = it.px > 330 && sharp < 9 ? (sharp++, it.px > 620 ? 1536 : 1024) : it.px > 120 && sharp < 60 ? (sharp++, 512) : 256;
    if (!it.has || want > it.has || want < it.has / 2) { if (it.has && want < it.has && !it.px) { } if (budget <= 0) { more = true; continue; } budget -= want > 600 ? 3 : 1; const old = it.mat.map; it.mat.map = tex(drawCard(it, want)); it.mat.color.set(it.dim ? '#77777c' : '#fff'); if (!old) it.mat.needsUpdate = true; old?.dispose(); it.has = want; dirty = 2; }
  }
  return more;
}
let lastT = 0, more = false;
function frame(now) {
  requestAnimationFrame(frame); const dt = Math.min(.05, (now - lastT) / 1000 || .016); lastT = now;
  if (fly) { const k = Math.min(1, (now - fly.t0) / 650), e = 1 - (1 - k) ** 3; ctl.target.lerpVectors(fly.a, fly.b, e); cam.position.lerpVectors(fly.c, fly.d, e); if (k === 1) fly = null; dirty = 2; }
  if (moving) { moving = false; const a = 1 - Math.exp(-dt * 11); for (const it of items.values()) { if (it.g.position.distanceToSquared(it.to) > 1e-4 || Math.abs(it.g.scale.x - it.goal) > .002 && it.g.visible || (it.type !== 'card' && it.type !== 'shot' && it.m.scale.distanceToSquared(it.sz) > 1e-4)) { it.g.position.lerp(it.to, a); it.g.scale.setScalar(Math.max(.001, it.g.scale.x + (it.goal - it.g.scale.x) * a)); if (it.type === 'floor' || it.type === 'block') it.m.scale.lerp(it.sz, a); moving = true; } else snap(it); } dirty = 2; }
  ctl.update(); if (!dirty && !more) return; if (S.model && !fly) { const k = thick() / wireR; if (k > 1.35 || k < .74) wire(); } if (dirty) dirty--; more = textures(); R.render(scene, cam); placeLabels();
}

/* ---------- going inside an area: zoom in over it, zoom out to come back ---------- */
function areaNow() { // the innermost area, looked up again because a save can rebuild the project
  const a = S.areas[S.areas.length - 1]; if (!a || !S.model) return null; if (a.shared) return a;
  if (a.key) { const b = S.model.bundles.find(b => b.id === a.key) || S.model.bundles.find(b => b.base === a.key.split('@')[0]); return b ? { bundle: b } : null; }
  return S.model.files.some(f => f.path.startsWith(a.folder + '/') && visible(f)) ? a : null;
}
function inArea(it, a) {
  if (!a) return true; if (a.bundle) return it.door || it.near || it.bundle === a.bundle; if (a.shared) return it.shared || !!it.users;
  const p = it.file ? it.file.path : it.node ? it.node.id : ''; return p === a.folder || p.startsWith(a.folder + '/');
}
const areaId = a => a.bundle ? 'b:' + a.bundle.id : a.shared ? 'b:shared' : 'p:' + a.folder;
function areaAt(e) { // the next area down under the pointer
  const it = hit(e), now = areaNow(); if (!it) return null;
  if (S.view === 'screens') { if (now?.bundle) return it.door ? { bundle: it.bundle } : null; if (now) return null; return it.bundle ? { bundle: it.bundle } : it.shared || it.users ? { shared: true } : null; }
  const p = it.file ? it.file.path : it.node.id + '/'; let n = S.tree;
  for (;;) { const k = n.kids.find(k => p.startsWith(k.id + '/')); if (!k) return null; if (!now || k.id.startsWith(now.folder + '/')) return { folder: k.id, label: k.label }; n = k; }
}
function enter(a) {
  const e = a.bundle ? { key: a.bundle.id, label: a.bundle.name } : a.shared ? { shared: true, label: 'Shared components' } : { folder: a.folder, label: a.label };
  const last = S.areas[S.areas.length - 2]; if (last && e.key && last.key === e.key) S.areas.pop(); else { if (e.folder && !S.open.has(e.folder)) { e.opened = true; S.open.add(e.folder); } S.areas.push(e); }
  if (S.sel) { S.sel = null; S.hist = []; showPanel(null); } store.set('hint', 1); $('tip').hidden = true; setHover(null); rebuild(); fitTo(areaId(areaNow())); note();
}
function leave(to = S.areas.length - 1) {
  while (S.areas.length > to) { const a = S.areas.pop(); if (a.opened) S.open.delete(a.folder); } setHover(null); if (S.sel) { S.sel = null; S.hist = []; showPanel(null); } rebuild(); const a = areaNow(); fitTo(a && areaId(a)); note();
}
function crumbs() {
  const el = $('crumbs'); el.hidden = !S.areas.length; if (el.hidden) return;
  el.innerHTML = [S.view === 'screens' ? 'All screens' : 'All folders', ...S.areas.map(a => a.label)].map((t, i, all) => i === all.length - 1 ? `<b>${esc(t)}</b>` : `<button data-i="${i}">${esc(t)}</button>`).join('<span>/</span>');
  el.onclick = e => { const b = e.target.closest('[data-i]'); if (b) leave(+b.dataset.i); }; el.scrollLeft = 1e5;
}
const hov = { it: null }; function setHover(a) { // light up the floor you would go into
  const id = a && areaId(a), it = id && (items.get(a.bundle && areaNow()?.bundle ? [...items.values()].find(i => i.door && i.bundle === a.bundle)?.id : id) || items.get('d:' + a.folder)); if (hov.it === it) return;
  const old = hov.it; if (old && items.get(old.id) === old) { const m = old.mat || old.mats[0]; m.emissive.set('#000'); } hov.it = it || null; if (it) (it.mat || it.mats[0]).emissive.set('#23262e'); draw();
}
const Z = { lock: 0, last: 0, key: '', sum: 0 }, dist = () => cam.position.distanceTo(ctl.target);
stage.addEventListener('wheel', e => {
  if (!S.model || !e.isTrusted || e.target.closest?.('#msg')) return; const now = performance.now(), gap = now - Z.last; Z.last = now; const stop = () => { e.preventDefault(); e.stopPropagation(); };
  if (Z.lock) { if (gap > 170 || now - Z.lock > 1100) Z.lock = 0; else return stop(); } // let the wheel's momentum run out after a jump
  if (e.deltaY < 0) { const a = areaAt(e); if (a) { const k = areaId(a); if (k !== Z.key || gap > 1500) { Z.key = k; Z.sum = 0; } Z.sum -= e.deltaY * (e.deltaMode ? 30 : 1) * (e.ctrlKey ? 6 : 1); if (Z.sum > 230) { stop(); Z.lock = now; Z.sum = 0; return enter(a); } } }
  else { Z.sum = 0; if (S.areas.length && dist() > S.fitD * 1.03) { stop(); Z.lock = now; return leave(); } }
  if (e.target !== R.domElement) { stop(); R.domElement.dispatchEvent(new WheelEvent('wheel', e)); }
}, { capture: true, passive: false });
const fingers = new Map(); let pinch = 0; // the same with two fingers
const spread = () => { const [a, b] = [...fingers.values()]; return { d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), clientX: (a.clientX + b.clientX) / 2, clientY: (a.clientY + b.clientY) / 2 }; };
stage.addEventListener('pointerdown', e => { if (e.pointerType === 'touch') { fingers.set(e.pointerId, e); if (fingers.size === 2) pinch = spread().d; } });
stage.addEventListener('pointermove', e => { if (!fingers.has(e.pointerId)) return; fingers.set(e.pointerId, e); if (fingers.size !== 2 || !pinch) return; const s = spread(); if (s.d / pinch > 1.35) { const a = areaAt(s); pinch = a ? 0 : s.d; if (a) { ctl.enabled = false; enter(a); } } else if (s.d / pinch < .75) { if (S.areas.length && dist() > S.fitD * 1.05) { pinch = 0; ctl.enabled = false; leave(); } else pinch = s.d; } });
for (const n of ['pointerup', 'pointercancel']) addEventListener(n, e => { fingers.delete(e.pointerId); if (!fingers.size) { ctl.enabled = true; pinch = 0; } });

/* ---------- choosing things ---------- */
const ray = new T3.Raycaster(), pt = new T3.Vector2();
function hit(e) { const r = R.domElement.getBoundingClientRect(); pt.set((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2); ray.setFromCamera(pt, cam); for (const h of ray.intersectObjects(world.children, true)) if (h.object.userData.it.goal) return h.object.userData.it; return null; }
let down = null;
R.domElement.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY, performance.now()]; fly = null; $('hits').hidden = true; });
// the second tap of a double tap belongs to the file of the first, even if the panel has opened under the pointer
R.domElement.addEventListener('pointerup', e => { if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 7) return; const it = hit(e); if (e.button === 2 || e.ctrlKey && e.button === 0) return showMenu(targetOf(it), e); if (e.button) return; if (IDE && taps.f && performance.now() - taps.t < 450 && Math.hypot(e.clientX - taps.x, e.clientY - taps.y) < 8) return; taps.x = e.clientX; taps.y = e.clientY; if (!it) return choose(null); tap(it); });
R.domElement.addEventListener('dblclick', e => { if (IDE && taps.f && performance.now() - taps.t < 600) return; const it = hit(e); if (it?.type === 'card') IDE || faceCard(it); else if (it?.type === 'shot') return; else { const a = areaAt(e); if (a) enter(a); } });
R.domElement.addEventListener('pointermove', e => { if (e.pointerType === 'touch' || e.buttons) { $('tip').hidden = true; return; } const it = hit(e), t = $('tip'); setHover(areaAt(e)); R.domElement.style.cursor = it && it.type !== 'floor' || it?.bundle ? 'pointer' : 'grab'; const s = it && (it.type === 'card' ? it.file.name : it.type === 'block' ? 'Open ' + it.node.label : it.type === 'shot' ? it.tipT : ''); t.hidden = !s; if (s) { t.textContent = s; const r = stage.getBoundingClientRect(); t.style.left = Math.min(e.clientX - r.left + 14, r.width - 340) + 'px'; t.style.top = e.clientY - r.top + 16 + 'px'; } });
R.domElement.addEventListener('pointerleave', () => { $('tip').hidden = true; setHover(null); });
/* ---------- right click: leave a file or folder out of the map ---------- */
function targetOf(it) { // the file or folder that something on the map stands for
  if (!it) return null; if (it.type === 'shot') return { path: it.im.path }; if (it.file) return { path: it.file.path };
  if (it.node) return it.node.root ? null : { path: it.node.id, dir: true }; if (it.bundle) return { path: cardsOf(it.bundle).main[0]?.file.path }; return null;
}
function showMenu(t, e) {
  const m = $('menu'); m.hidden = true; if (!IDE || !t?.path) return; $('tip').hidden = true;
  $('menut').textContent = t.path.split('/').pop() + (t.dir ? '/' : ''); $('menui').innerHTML = `Add to ignore file<small>${esc(S.ignoreFile || '')}</small>`; $('menui').onclick = () => { m.hidden = true; setIgnored(t.path, true); };
  m.hidden = false; m.style.left = Math.max(6, Math.min(e.clientX, innerWidth - m.offsetWidth - 6)) + 'px'; m.style.top = Math.max(6, Math.min(e.clientY, innerHeight - m.offsetHeight - 6)) + 'px'; $('menui').focus({ preventScroll: true });
}
async function setIgnored(path, on) {
  try {
    const r = await api('/api/ignore', { path, on }), d = await r.json(); if (!r.ok) return toast(d.message || 'Could not change the ignore file.'); await readIde(true);
    on ? toast(d.changed ? `Added ${d.rule} to ${d.file}` : `${d.rule} is already in ${d.file}`, d.changed && 'Undo', () => setIgnored(path, false)) : toast(`Removed ${d.rule} from ${d.file}`);
  } catch (x) { console.warn(x); toast('Could not reach Android Studio.'); }
}
if (IDE) {
  addEventListener('dblclick', e => { if (!$('code').contains(e.target)) again2(); });
  addEventListener('contextmenu', e => { const el = e.target.closest?.('[data-path]'); if (el || stage.contains(e.target) || $('menu').contains(e.target)) e.preventDefault(); if (el) showMenu({ path: el.dataset.path, dir: 'dir' in el.dataset }, e); });
  addEventListener('pointerdown', e => { if (!$('menu').contains(e.target)) $('menu').hidden = true; }, true); addEventListener('blur', () => $('menu').hidden = true); stage.addEventListener('wheel', () => $('menu').hidden = true, true);
}
function tap(it) {
  if (it.door) return enter({ bundle: it.bundle });
  if (it.type === 'block') return openFolder(it.node.id);
  if (it.type === 'card') { inEditor(it.file, it.line); if (IDE && $('panel').hidden) { $('panel').style.pointerEvents = 'none'; setTimeout(() => $('panel').style.pointerEvents = '', 450); } return choose({ file: it.file, bundle: it.bundle, d: it.d, line: it.line }); }
  if (it.type === 'shot') { if (S.sel?.bundle !== it.bundle || !S.sel.top) choose({ bundle: it.bundle }); return it.im.url ? showBig(it.im, it.bundle.images) : undefined; }
  if (it.bundle) return choose({ bundle: it.bundle });
  choose(null);
}
function choose(s, keepHist) { // {file, bundle, d, line}
  if (s && S.sel && !keepHist && (s.file !== S.sel.file || s.bundle !== S.sel.bundle)) S.hist.push({ ...S.sel, view: S.view }); if (!s) S.hist = [];
  if (s?.bundle && !s.file) { const c = cardsOf(s.bundle).main[0]; s.file = c.file; s.d = c.d; s.line = c.d.line; s.top = true; }
  S.sel = s; S.selIt = s?.bundle ? items.get('b:' + s.bundle.id) : null; showPanel(s); wire();
}
function visit(b) { if (S.areas.length) enter({ bundle: b }); choose({ bundle: b }); fitTo('b:' + b.id); }
function reselect() { const s = S.sel, f = S.model.byPath.get(s.file?.path); if (!f) { S.sel = null; return showPanel(null); } const b = s.bundle && S.model.bundles.find(b => b.base === s.bundle.base); S.sel = { file: f, bundle: b, line: s.line, d: null }; refresh(); }
function refresh() { const c = $('code'), y = c.scrollTop, m = $('more').scrollTop, x = $('shots').scrollLeft; showPanel(S.sel, true); c.scrollTop = y; $('more').scrollTop = m; $('shots').scrollLeft = x; }
function goFile(f, line, d) { // from a link: stay in the view if the file has a card there
  const at = line ?? startLine(f), rate = b => { const c = cardsOf(b), all = [...c.main, ...c.parts].filter(x => x.file === f); return all.length ? (all.some(x => d ? x.d === d : at >= x.d.line - 2 && at <= x.d.endLine) ? 2 : 1) + (all.some(x => c.main.includes(x)) ? .5 : 0) : 0; };
  const b = S.view === 'screens' ? S.model.bundles.map(b => [rate(b), b]).filter(x => x[0]).sort((a, b) => b[0] - a[0])[0]?.[1] : null; if (b && !d) d = [...cardsOf(b).main, ...cardsOf(b).parts].find(x => x.file === f && at >= x.d.line - 2 && at <= x.d.endLine)?.d;
  const A = areaNow(); if (A && !(A.folder ? f.path.startsWith(A.folder + '/') : b && A.bundle === b)) { if (A.bundle && b) enter({ bundle: b }); else { S.areas = []; rebuild(); } }
  if (S.view === 'folders') { if (!visible(f)) { S.layer = 'all'; if (f.layer === 'test') S.tests = true; tools(); } reveal(f); rebuild(); }
  choose({ file: f, bundle: b, line: line ?? startLine(f), d }); const it = S.view === 'folders' ? items.get('f:' + f.path) : b ? items.get('b:' + b.id) : items.get('v:' + f.path);
  if (it?.goal) it.type === 'card' ? faceCard2(it) : fitTo(it.id);
}
function faceCard2(it) { const c = it.to.clone(); c.y += 1.5; const d = cam.position.clone().sub(ctl.target).normalize(); go(c, c.clone().addScaledVector(d, 30)); }

/* ---------- code panel ---------- */
const LAST = /dark|night|landscape|tablet/i, viewOf = d => S.model.viewBundle.get(d);
const GREEN = '#a6dc78', tag = () => S.two ? `<span class="tag" style="--c:${GREEN}">Android</span>` : ''; // only Compose previews can be drawn; in a project with iOS views too, each picture says so
function previewsOf(b) { // the previews that show this screen, or else those written in its file
  const all = S.model.previews, own = all.filter(p => [...p.shows].some(d => viewOf(d) === b)), near = own.length ? own : all.filter(p => b.screens.some(s => s.file === p.d.file) && ![...p.shows].some(viewOf) && p.shows.size);
  return near.sort((a, c) => LAST.test(a.d.name) - LAST.test(c.d.name));
}
function previewsFor(s) { // what the panel shows: a component's own previews, or the screen's for its other files; none for a Swift file, so an Android picture is never taken for the iOS view
  const b = s.bundle; if (s.file.ext === 'swift' && !s.top) return []; if (b && (s.top || b.screens.some(d => d.file === s.file))) return previewsOf(b);
  const own = ownPreviews(s); return own.length || !b ? own : previewsOf(b);
}
function ownPreviews({ file, d }) { // previews in the component's file, or else those in a file of previews only; one that many of them use is a wrapper such as a theme
  const all = S.model.previews, here = all.filter(p => p.d.file === file), exact = here.filter(p => d && p.shows.has(d)), away = all.filter(p => { const v = [...p.shows]; return v.some(v => d ? v === d : v.file === file) && !v.some(v => v.file === p.d.file); });
  return (exact.length ? exact : here.length ? here : away.length <= 8 ? away : []).sort((a, c) => LAST.test(a.d.name) - LAST.test(c.d.name));
}
const picsOf = (i, p) => p.d.name === i.fn && (!i.file || i.file === p.d.file.name || !S.model.previews.some(q => q.d.name === i.fn && q.d.file.name === i.file));
const imagesFor = list => IDE ? S.pics ? list.map(picture) : [] : list.flatMap(p => S.images.filter(i => picsOf(i, p)));
function without(all, im, chip, what, f) { // names the previews that have no picture here, and says why
  const left = all.filter(p => !im.some(i => i.fn === p.d.name)); if (!all.length) return !what ? '' : f.ext === 'swift' ? '<div class="say">iOS previews aren’t available in Code Map</div>' : `<div class="say">No @Preview found for this ${what}.</div>`; if (!left.length) return '';
  if (IDE) return '<div class="say">Previews are switched off. You can turn them on at the top.</div>';
  return `<div class="pv"><b>Previews</b><ul>${left.map(p => `<li>${tag()}${chip(p.d.name, () => goFile(p.d.file, p.d.line, p.d))}<span class="say">Not available in the web view</span></li>`).join('')}</ul></div>`;
}
const words = im => im.note || 'Drawing the preview';
function strip(im) { // the pictures in the panel
  if (!im.length) return ''; const fig = i => `<figure>${i.url ? `<button data-p="${im.indexOf(i)}" aria-label="Enlarge ${esc(i.label)}"><img src="${esc(i.url)}" alt=""></button>` : `<div class="wait">${esc(words(i))}</div>`}<figcaption>${esc(i.label)}</figcaption></figure>`;
  return `<section${S.two ? ` class="os" style="--c:${GREEN}"` : ''}>${S.two ? `<div class="oh">${tag()}</div>` : ''}<div class="row">${im.map(fig).join('')}</div></section>`;
}
const big = { im: null, list: [] };
function showBig(im = big.im, list = big.list) { // one preview, as large as the window allows
  big.im = im; big.list = list = list.filter(i => i.url); if (!im?.url) return; const n = list.indexOf(im); $('bigi').src = im.url; $('bigi').alt = im.label; $('bigt').innerHTML = tag() + esc(im.label); $('bign').textContent = list.length > 1 ? `${n + 1} of ${list.length}` : ''; $('prev').hidden = $('next').hidden = list.length < 2; if (!$('big').open) $('big').showModal();
}
const turn = k => { const l = big.list, n = l.length; if (n) showBig(l[(l.indexOf(big.im) + k + n) % n]); };
$('prev').onclick = () => turn(-1); $('next').onclick = () => turn(1); $('big').onclose = () => { big.im = null; };
$('big').onclick = e => { if (!e.target.closest('button,img')) $('big').close(); }; $('bigx').onclick = () => $('big').close();
$('big').onkeydown = e => { e.stopPropagation(); if (e.key === 'ArrowLeft') turn(-1); else if (e.key === 'ArrowRight') turn(1); };
function showPanel(s, same) {
  const was = $('panel').hidden; $('panel').hidden = !s; if (was !== !s) { size(); const a = areaNow(); if (a) setTimeout(() => areaNow() && fitTo(areaId(areaNow()))); } if (!s) { S.shown = []; return; } const f = s.file, b = s.bundle;
  $('pt').textContent = b ? b.name : f.name; $('pt').dataset.path = $('pp').dataset.path = f.path; $('pp').textContent = f.path + ' · ' + f.lines + ' lines'; $('back').hidden = !S.hist.length; $('edit').hidden = $('hide').hidden = !IDE; $('hide').textContent = S.code ? 'Hide code' : 'Show code'; $('code').hidden = !S.code; $('panel').classList.toggle('nocode', !S.code);
  const tabs = b ? (c => [...c.main, ...c.parts])(cardsOf(b)) : []; $('tabs').hidden = !b;
  $('tabs').innerHTML = tabs.map((c, i) => `<button role="tab" data-i="${i}" data-path="${esc(c.file.path)}" aria-selected="${c.file === f && (s.d ? c.d === s.d : c === tabs.find(x => x.file === f))}" style="--c:${roleCol(c.role, c.file)}">${esc(c.d.name)}<small>${esc(c.role)}</small></button>`).join('');
  $('tabs').onclick = e => { const x = e.target.closest('[data-i]'); if (IDE && e.detail > 1) return; if (x) { const c = tabs[x.dataset.i]; inEditor(c.file, c.d.line); choose({ file: c.file, bundle: b, d: c.d, line: c.d.line }, true); } };
  if (!same) $('tabs').querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  const pvs = previewsFor(s), im = S.shown = imagesFor(pvs), mine = pvs.length && !(b && !s.top && !b.screens.some(d => d.file === f) && !ownPreviews(s).length); if (IDE && im.some(i => i.todo)) setTimeout(drawPictures); $('shots').hidden = !im.length; $('shots').innerHTML = strip(im);
  $('shots').onclick = e => { const x = e.target.closest('[data-p]'); if (x) showBig(im[x.dataset.p], im); };
  const acts = [], chip = (t, fn, path) => `<button data-a="${acts.push(fn) - 1}"${path ? ` data-path="${esc(path)}"` : ''}>${esc(t)}</button>`, row = (t, c, a) => a.length ? `<div><b style="--c:${c}">${t}</b>${a.join('')}</div>` : '';
  const byN = m => [...m].filter(([o]) => o.layer !== 'test').sort((a, b) => b[1] - a[1]).map(([o]) => o), files = (a, max = 14) => { const r = a.slice(0, max).map(o => chip(o.name, () => { inEditor(o, startLine(o)); goFile(o); }, o.path)); if (a.length > max) r.push(`<span style="color:var(--dim)">and ${a.length - max} more</span>`); return r; };
  const nav = m => [...m.keys()].map(o => chip(o.name, () => visit(o)));
  const own = S.view === 'folders' && S.model.bundles.filter(x => [...x.screens, ...x.vms, ...x.states, ...x.events].some(d => d.file === f)).slice(0, 3);
  $('links').innerHTML = (b ? row('Goes to', '#ff8364', nav(b.to)) + row('Opened from', '#7fb4e8', nav(b.from)) : row('Uses', '#ff8364', files(byN(f.out))) + row('Used by', '#7fb4e8', files(byN(f.in))) + row('Platform versions', '#cdb957', files([...(f.actuals || []), ...(f.expects || [])])))
    + row('Show in', 'var(--dim)', [...(S.view === 'screens' ? [chip('Folders', () => { setView('folders'); goFile(f, s.line); })] : []), ...(own || []).map(x => chip('Screens: ' + x.name, () => { setView('screens'); choose({ bundle: x }); fitTo('b:' + x.id); }))])
    + (without(pvs, im, chip, b ? 'screen' : f.decls.some(d => d.view) ? 'component' : '', f));
  $('links').onclick = e => { const x = e.target.closest('[data-a]'); if (IDE && e.detail > 1) return; if (x) acts[x.dataset.a](); };
  const defs = []; let h = '', q = 0; const t = f.text, sp = f.spans, seg = (a, z, k) => { const d = f.defAt.get(a); const cls = k ? ` class="${k}"` : ''; return k || d ? `<i${cls}${d ? ` data-d="${defs.push(d) - 1}"` : ''}>${esc(t.slice(a, z))}</i>` : esc(t.slice(a, z)); };
  const marks = []; for (let i = 0; i < sp.length; i += 3) marks.push([sp[i], sp[i + 1], sp[i + 2]]); const have = new Set(marks.map(m => m[0])); for (const [a, d] of f.defAt) if (!have.has(a)) marks.push([a, a + (t.slice(a).match(/^\w+/)?.[0].length || 1), '']); marks.sort((a, b) => a[0] - b[0]);
  for (const [a, z, k] of marks) { if (a < q) continue; h += esc(t.slice(q, a)) + seg(a, z, k); q = z; } h += esc(t.slice(q));
  $('src').innerHTML = h; $('nums').textContent = Array.from({ length: f.lines }, (_, i) => i + 1).join('\n');
  $('src').onclick = e => { const x = e.target.closest('[data-d]'); if (x && !String(getSelection())) { const d = defs[x.dataset.d]; if (d.file !== f) return goFile(d.file, d.line, d); S.hist.push({ ...S.sel, line: Math.round($('code').scrollTop / parseFloat(getComputedStyle($('code')).lineHeight)) }); $('back').hidden = false; scrollLine(d.line); } };
  if (!same) scrollLine(s.line || 0, s.top || mine);
}
const topLine = () => Math.round($('code').scrollTop / parseFloat(getComputedStyle($('code')).lineHeight));
const edit = (f, line, keep = true) => api('/api/open', { path: f.path, line: line || 0, keep });
if (IDE) {
  $('hide').onclick = () => { S.code = !S.code; store.set('code', S.code); showPanel(S.sel); if (!S.code) toast('Files now open in the editor'); };
  $('edit').onclick = () => edit(S.sel.file, S.sel.line);
  $('code').ondblclick = e => { const r = $('nums').getBoundingClientRect(); edit(S.sel.file, Math.max(0, Math.floor((e.clientY - r.top - 10) / parseFloat(getComputedStyle($('code')).lineHeight)))); };
}
const taps = { f: null, line: 0, t: 0, x: 0, y: 0 }, inEditor = (f, line) => { Object.assign(taps, { f, line, t: performance.now() }); if (IDE && !S.code) edit(f, line, false); }, again2 = () => { if (IDE && taps.f && performance.now() - taps.t < 600) { edit(taps.f, taps.line); taps.f = null; } }; // with the code hidden here, files open in the editor instead
function scrollLine(l, top) { const c = $('code'), m = $('more'); m.scrollTop = top ? 0 : c.offsetTop; const lh = parseFloat(getComputedStyle(c).lineHeight); c.scrollTop = Math.max(0, l * lh - 4); c.scrollLeft = 0; }

/* ---------- toolbar and search ---------- */
function setView(v) { S.areas = []; S.view = v; store.set('view', v); S.sel = null; S.hist = []; showPanel(null); tools(); note(); rebuild(true); }
function tools() {
  $('v-screens').setAttribute('aria-pressed', S.view === 'screens'); $('v-folders').setAttribute('aria-pressed', S.view === 'folders'); if (!S.model) return;
  const n = {}; for (const f of S.model.files) n[f.layer] = (n[f.layer] || 0) + 1; const c = (id, t, on, col) => `<button class="chip" id="t-${id}" aria-pressed="${on}" style="${col ? '--c:' + col : '--dot:none'}">${esc(t)}</button>`;
  $('tools').innerHTML = S.view === 'folders'
    ? c('all', 'All layers', S.layer === 'all') + ['presentation', 'domain', 'data', 'app', 'other'].filter(l => n[l]).map(l => c(l, LAYER[l][0] + ' ' + n[l], S.layer === l, LAYER[l][1])).join('') + '<span class="gap"></span>' + c('tests', 'Include tests', S.tests) + c('links', 'All links', S.links) + '<span class="gap"></span><button class="btn" id="t-openall">Open all</button><button class="btn" id="t-closeall">Close all</button>'
    : c('extra', 'Show repositories and use cases', S.extra) + c('shared', 'Show shared components', S.shared);
  if (IDE) $('tools').innerHTML += '<span class="gap"></span>' + c('pics', 'Show previews', S.pics) + c('follow', 'Follow the editor', S.follow) + (S.needBuild && S.pics ? '<button class="btn" id="t-build">Build for previews</button>' : '');
}
$('tools').onclick = e => {
  const id = e.target.closest('button')?.id.slice(2); if (!id) return;
  if (id === 'follow') { S.follow = !S.follow; store.set('follow', S.follow); return tools(); }
  if (id === 'build') { api('/api/build', {}); toast('Building in Android Studio'); return; }
  if (id === 'pics') { S.pics = !S.pics; store.set('pics', S.pics); askPictures(); tools(); rebuild(true); if (S.sel) refresh(); return; }
  if (id === 'tests' || id === 'links' || id === 'extra' || id === 'shared') { S[id] = !S[id]; tools(); rebuild(id !== 'links' && id !== 'extra'); return; }
  S.areas = [];
  if (id === 'closeall') { S.open.clear(); rebuild(true); return; }
  if (id === 'openall') { const all = n => { for (const k of n.kids) { S.open.add(k.id); all(k); } }; all(tree()); rebuild(true); return; }
  S.layer = id; tools(); choose(null); if (id !== 'all') { const t = tree(); if (t.count <= 60) { const all = n => { for (const k of n.kids) { S.open.add(k.id); all(k); } }; all(t); } } rebuild(true);
};
let found = [], fi = 0;
$('q').oninput = () => {
  const q = $('q').value.trim().toLowerCase(); fi = 0; if (!q || !S.model) { $('hits').hidden = true; return; } const r = [];
  const sc = n => { const l = n.toLowerCase(); return l === q ? 0 : l.startsWith(q) ? 1 : l.includes(q) ? 2 : 9; };
  for (const b of S.model.bundles) { const s = Math.min(sc(b.name), sc(b.base)); if (s < 9) r.push([s - .5, b.name, 'Screen', () => { if (S.view !== 'screens') setView('screens'); visit(b); }]); }
  for (const f of S.model.files) { const s = sc(f.name); if (s < 9) r.push([s + .2 + (f.layer === 'test' ? 3 : 0), f.name, f.path, () => { inEditor(f, startLine(f)); goFile(f); }]); for (const d of f.decls) if (/^[a-zA-Z]/.test(d.name) && d.kind !== 'property_declaration') { const s = sc(d.name); if (s < 9 && !f.name.startsWith(d.name + '.')) r.push([s + .4 + (f.layer === 'test' ? 3 : 0), d.name, f.name + ', line ' + (d.line + 1), () => { inEditor(f, d.line); goFile(f, d.line, d); }]); } }
  found = r.sort((a, b) => a[0] - b[0] || a[1].length - b[1].length).slice(0, 14); hits();
};
function hits() { $('hits').hidden = false; $('hits').innerHTML = found.length ? found.map((x, i) => `<button data-i="${i}" class="${i === fi ? 'on' : ''}">${esc(x[1])}<small>${esc(x[2])}</small></button>`).join('') : '<div style="padding:10px 12px;color:var(--dim)">Nothing with that name</div>'; }
const take = i => { $('hits').hidden = true; $('q').blur(); found[i]?.[3](); };
$('hits').onclick = e => { const b = e.target.closest('[data-i]'); if (b) take(+b.dataset.i); };
$('q').onkeydown = e => { if (e.key === 'ArrowDown') { fi = Math.min(found.length - 1, fi + 1); hits(); e.preventDefault(); } else if (e.key === 'ArrowUp') { fi = Math.max(0, fi - 1); hits(); e.preventDefault(); } else if (e.key === 'Enter') take(fi); else if (e.key === 'Escape') { $('hits').hidden = true; $('q').blur(); } };
$('v-screens').onclick = () => setView('screens'); $('v-folders').onclick = () => setView('folders'); $('open').onclick = pick; $('dir').onchange = e => openList(e.target.files);
$('x').onclick = () => choose(null); $('back').onclick = () => { const h = S.hist.pop(); if (h) { choose({ file: h.file, bundle: h.bundle, d: h.d, line: h.line }, true); const it = h.bundle ? 'b:' + h.bundle.id : null; if (it) fitTo(it); } };
$('fit').onclick = () => { if (S.areas.length) leave(0); else fitTo(null); }; const mid = () => { const r = R.domElement.getBoundingClientRect(); return { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }; };
const zoom = k => { if (k > 1 && S.areas.length && dist() > S.fitD * .95) return leave(); go(ctl.target.clone(), ctl.target.clone().add(cam.position.clone().sub(ctl.target).multiplyScalar(k))); }; $('zin').onclick = () => { const a = areaAt(mid()); a && dist() < (S.areas.length ? S.fitD : 70) ? enter(a) : zoom(.65); }; $('zout').onclick = () => zoom(1.5);
addEventListener('keydown', e => { if (e.key === 'Escape' && !$('menu').hidden) { $('menu').hidden = true; return; } if (/INPUT/.test(e.target.tagName)) return; if (e.key === '/') { $('q').focus(); e.preventDefault(); } else if (e.key === 'Escape') S.sel ? choose(null) : S.areas.length && leave(); else if (e.key === 'f' && !e.metaKey && !e.ctrlKey) fitTo(null); });
$('grip').onpointerdown = e => { $('grip').setPointerCapture(e.pointerId); $('grip').onpointermove = m => { const p = $('panel').style; if (phone()) p.setProperty('--h', Math.max(140, Math.min(innerHeight - 170, innerHeight - m.clientY)) + 'px'); else p.width = Math.max(300, Math.min(innerWidth - 260, innerWidth - m.clientX)) + 'px'; }; $('grip').onpointerup = $('grip').onpointercancel = () => $('grip').onpointermove = null; };
if (!IDE) stage.ondragover = e => { e.preventDefault(); stage.classList.add('drop'); }; stage.ondragleave = () => stage.classList.remove('drop');
stage.ondrop = async e => { e.preventDefault(); stage.classList.remove('drop'); const i = e.dataTransfer.items[0], h = await i?.getAsFileSystemHandle?.().catch(() => null); if (h?.kind === 'directory') openHandle(h).catch(x => fail('Could not read that folder: ' + x.message)); else toast('Drop a project folder, or use Open project.'); };

/* ---------- inside Android Studio ---------- */
let reading = null, again = false;
async function readIde(keep) { // asks the plugin which files changed, then for their text
  if (reading) { again = true; return reading; }
  reading = (async () => { do {
    again = false; const r = await (await api('/api/files')).json(), rules = r.ignore.flatMap(ignoreRules), files = new Map(); S.ignoreFile = r.ignoreFile;
    for (const p of Object.keys(r.files).sort()) { const seg = p.split('/'); if (NOISE.test(p) || ignored(rules, p, false) || seg.slice(0, -1).some((_, i) => ignored(rules, seg.slice(0, i + 1).join('/'), true))) continue; files.set(p, { stamp: r.files[p] }); }
    const need = [...files].filter(([p, v]) => !(keep && S.raw.get(p)?.stamp === v.stamp)).map(([p]) => p); if (keep && !need.length && files.size === S.raw.size) continue;
    for (let i = 0; i < need.length; i += 80) { const t = await (await api('/api/read', { paths: need.slice(i, i + 80) })).json(); for (const p of need.slice(i, i + 80)) p in t ? files.get(p).text = t[p] : files.delete(p); if (!keep) { $('bar').value = i / need.length; $('msgt').textContent = `Reading ${i} of ${need.length} files`; } }
    if (!files.size) { fail('No Kotlin or Swift files found in this project.'); continue; }
    await loadProject(IDE.name, files, S.images, keep); askPictures(); if (S.images.length) rebuild(!keep); keep = true;
  } while (again); })().catch(e => { console.warn(e); if (!S.model) fail('Could not read the project from Android Studio.'); }).finally(() => reading = null); return reading;
}
const pictures = new Map(); let drawing = false; // path and function -> { url, note, todo }
function picture(p) { const k = p.d.file.path + '|' + p.d.name; let im = pictures.get(k); if (!im) pictures.set(k, im = { fn: p.d.name, file: p.d.file.name, path: p.d.file.path, label: p.d.name, todo: true }); return im; }
function askPictures() { // every preview of every screen; places are kept for them so nothing jumps when they arrive
  S.images = []; if (S.pics) for (const b of S.model.bundles) for (const p of previewsOf(b)) { const im = picture(p); if (!S.images.includes(im)) S.images.push(im); }
  for (const b of S.model.bundles) b.images = S.pics ? previewsOf(b).map(picture) : []; drawPictures();
}
const firsts = () => S.model.bundles.map(b => b.images[0]).filter(Boolean); // one picture for each screen before the other states
async function drawPictures() {
  if (drawing) return; drawing = true;
  try { for (;;) {
    const now = areaNow()?.bundle || S.sel?.bundle, due = i => i.todo, im = (S.shown || []).find(due) || (now?.images || []).find(due) || firsts().find(due) || S.images.find(due); if (!im || !S.pics) break; im.todo = false;
    const r = await api('/api/preview', { path: im.path, function: im.fn });
    if (r.ok) await setPicture(im, r);
    else { const p = await r.json().catch(() => ({ message: 'No picture' })); if (p.state === 'indexing') { im.todo = true; await new Promise(ok => setTimeout(ok, 4000)); continue; } im.note = p.message; if (p.state === 'build' && !S.needBuild) { S.needBuild = true; tools(); } }
    showPicture(im);
  } } catch (e) { console.warn(e); } finally { drawing = false; }
}
async function setPicture(im, r) { const old = im.url; im.url = URL.createObjectURL(await r.blob()); im.note = ''; if (old) setTimeout(() => URL.revokeObjectURL(old), 5000); }
function showPicture(im) { for (const it of items.values()) if (it.type === 'shot' && it.im === im) fillShot(it); if (S.sel && S.shown?.includes(im)) refresh(); if (big.im === im) showBig(); }
function showPlace({ path, line }) {
  const f = S.model?.byPath.get(path); if (!f) return toast('That file is not on the map.');
  if (S.view === 'screens' && !S.model.shared.some(x => x.d.file === f) && !S.model.bundles.some(b => { const c = cardsOf(b); return [...c.main, ...c.parts].some(x => x.file === f); })) setView('folders');
  goFile(f, line >= 0 ? line : undefined);
}
async function startIde() {
  document.title = IDE.name + ' map'; $('open').hidden = true; $('msgt').textContent = 'Reading the project'; await readIde(false); $('live').textContent = 'Live'; note();
  const ev = new EventSource('/api/events?t=' + IDE.token), on = (n, f) => ev.addEventListener(n, e => f(JSON.parse(e.data)));
  on('changed', () => readIde(true)); on('show', showPlace); on('current', d => { if (S.follow && S.sel?.file.path !== d.path && S.model?.byPath.has(d.path)) showPlace({ path: d.path, line: -1 }); });
  on('built', () => { S.needBuild = false; tools(); for (const im of pictures.values()) im.todo = true; drawPictures(); });
  setInterval(() => document.hidden || readIde(true), 10000); // edits made outside Android Studio, by an AI agent for example
}

/* ---------- start ---------- */
size(); requestAnimationFrame(frame);
try {
  await Promise.all([document.fonts.load('600 20px "Hanken Grotesk"'), document.fonts.load('14px "JetBrains Mono"')]).catch(() => { });
  await initParsers(); if (IDE) await startIde(); else {
  const demo = JSON.parse(new TextDecoder().decode(await bytes('demo')));
  S.demo = true; await loadProject('KotlinConf sample', new Map(Object.entries(demo).map(([p, t]) => [p, { text: t, stamp: 1 }]))); note();
  const last = window.showDirectoryPicker && await idb(s => s.get('last')).catch(() => null);
  if (last) { const b = document.createElement('button'); b.className = 'btn'; b.textContent = 'Reopen ' + last.name; b.onclick = async () => { if (await last.requestPermission({ mode: 'read' }) === 'granted') { b.remove(); openHandle(last).catch(x => fail('Could not read that folder: ' + x.message)); } }; $('open').after(b); } }
} catch (e) { console.error(e); $('bar').hidden = true; $('msgt').textContent = 'This browser could not start the map: ' + e.message; }
window.codemap = { S, items, cam, ctl, choose, goFile, setView, openFolder, fitTo, faceCard, openHandle, frame, enter, leave };
