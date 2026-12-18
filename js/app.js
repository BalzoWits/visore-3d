// Visore 3D: apre un modello 3D e lo mostra, con i colori dei 3MF e tutti i piatti.
// Clic su un oggetto: i suoi dati; trascinando l'oggetto selezionato lo si sposta.
import * as THREE from 'three';
import { loadModel, DEFAULT_COLOR } from './loaders.js?v=mxt17wiu';
import { openEdges } from './mesh.js?v=mxt17wiu';
import { View } from './view.js?v=mxt17wiu';

const $ = id => document.getElementById(id);
const fmt = (n, d = 1) => n.toLocaleString('it-IT', { minimumFractionDigits: d, maximumFractionDigits: d });
const int = n => n.toLocaleString('it-IT');
const esc = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const PAL = ['#f2f2ee', '#e5484d', '#3b82f6', '#f2c230', '#4fb477', '#9b59d0', '#f2853a', '#333338'];

const view = new View($('c'));
const st = { name: null, buffer: null, objs: [], edgesOn: false, moved: false };

// ---------- tema ----------
function setTheme(t) {
  document.documentElement.dataset.theme = t;
  view.setTheme(t);
  $('theme').textContent = t === 'dark' ? '☀' : '☾';
  $('theme').title = t === 'dark' ? 'Tema chiaro' : 'Tema scuro';
  localStorage.setItem('visore3d-tema', t);
}
setTheme(localStorage.getItem('visore3d-tema') || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'));
$('theme').addEventListener('click', () => setTheme(view.theme === 'dark' ? 'light' : 'dark'));

view.setGrid(200, 200);
view.frame([-100, -100, 0], [100, 100, 60]);

function setStatus(t, err) {
  $('status').textContent = t;
  $('status').classList.toggle('err', !!err);
}

// ---------- apertura ----------
async function openFile(name, buffer, plate = null) {
  setStatus('Apro ' + name + '…');
  $('empty').hidden = true;
  await new Promise(r => setTimeout(r, 30));
  let res;
  try {
    res = await loadModel(name, buffer, { plate });
  } catch (e) {
    console.error(e);
    setStatus(e.message || 'File non leggibile', true);
    if (!st.name) $('empty').hidden = false;
    return;
  }
  st.name = name; st.buffer = buffer;
  document.title = name + ' – Visore 3D';

  // piatti del 3MF: di base tutti, come in Bambu Studio
  $('plate').hidden = res.plates.length < 2;
  if (res.plates.length > 1) {
    $('plate').innerHTML = '';
    $('plate').add(new Option(`Tutti i piatti (${res.plates.length})`, ''));
    res.plates.forEach(p => $('plate').add(new Option(p.name, p.id)));
    $('plate').value = res.plate || '';
  }

  // colori: quelli del 3MF/GLB; STL e simili grigi; piu' filamenti senza colori salvati -> una tavolozza
  const multi = ['3mf', 'glb', 'gltf'].includes(res.kind);
  let colors = res.slots.map(s => multi ? s.color : DEFAULT_COLOR);
  if (multi && colors.length > 1 && new Set(colors).size === 1 && !/^Parte/.test(res.slots[0].name)) colors = colors.map((c, i) => PAL[i % PAL.length]);
  const rgb = colors.map(c => new THREE.Color(c));

  // oggetti: quelli del 3MF; per gli altri formati il file e' un oggetto solo
  const byObj = res.kind === '3mf' && res.objects && res.objects.length > 0;
  const nObj = byObj ? res.objects.length : 1;
  const counts = new Int32Array(nObj);
  for (const s of res.slots) { if (byObj) for (const k of s.obj) counts[k]++; else counts[0] += s.pos.length / 9; }
  const objs = [];
  for (let k = 0; k < nObj; k++) objs.push({ name: byObj ? res.objects[k].name : name.replace(/\.[^.]+$/, ''), pos: new Float32Array(counts[k] * 9), slot: new Uint16Array(counts[k]), n: 0 });
  res.slots.forEach((s, si) => {
    const nt = s.pos.length / 9;
    for (let t = 0; t < nt; t++) {
      const o = objs[byObj ? s.obj[t] : 0], d = o.n * 9, src = t * 9;
      for (let j = 0; j < 9; j++) o.pos[d + j] = s.pos[src + j];
      o.slot[o.n++] = si;
    }
  });
  st.objs = objs.filter(o => o.n);

  // tutto centrato sulla griglia e appoggiato a z = 0
  const all = new THREE.Box3();
  for (const o of st.objs) all.union(new THREE.Box3().setFromArray(o.pos));
  const cx = (all.min.x + all.max.x) / 2, cy = (all.min.y + all.max.y) / 2, cz = all.min.z;
  for (const o of st.objs) {
    for (let i = 0; i < o.pos.length; i += 3) { o.pos[i] -= cx; o.pos[i + 1] -= cy; o.pos[i + 2] -= cz; }
    o.size = new THREE.Box3().setFromArray(o.pos).getSize(new THREE.Vector3());
    o.rgb = new Uint8Array(o.n * 3);
    for (let t = 0; t < o.n; t++) { const c = rgb[o.slot[t]]; o.rgb[t * 3] = c.r * 255; o.rgb[t * 3 + 1] = c.g * 255; o.rgb[t * 3 + 2] = c.b * 255; }
    o.colors = [...new Set(Array.from(new Set(o.slot), i => colors[i]))];
    const m = openEdges(o.pos, o.slot);
    o.open = m.open; o.openSeg = m.seg;
  }
  st.colorsAll = [...new Set(colors)];
  st.multiColor = multi;
  const size = all.getSize(new THREE.Vector3());
  view.setGrid(size.x * 1.3 + 20, size.y * 1.3 + 20);
  view.setObjects(st.objs.map(o => ({ pos: o.pos, rgb: o.rgb, openSeg: o.openSeg })));
  st.edgesOn = false; st.moved = false;
  frameView('iso');
  renderInfo();
  setStatus('');
}

// ---------- riga di informazioni ----------
function swatches(cols) {
  if (!st.multiColor || cols.length < 2) return '';
  return `<span class="sw" title="${cols.length} colori">${cols.slice(0, 12).map(c => `<i style="background:${c}"></i>`).join('')}</span>`;
}
function meshPart(open) {
  return open
    ? `<button type="button" class="mesh open" id="meshBtn" title="Mostra o nasconde i bordi aperti">mesh aperta · ${int(open)} bordi</button>`
    : '<span class="mesh">mesh chiusa</span>';
}
function renderInfo() {
  const sel = view.selected;
  let html;
  if (sel >= 0) {
    const o = st.objs[sel];
    html = `<b class="name" title="${esc(o.name)}">${esc(o.name)}</b>`
      + `<span>${fmt(o.size.x)} × ${fmt(o.size.y)} × ${fmt(o.size.z)} mm</span>`
      + `<span>${int(o.n)} triangoli</span>` + swatches(o.colors) + meshPart(o.open)
      + `<button type="button" class="x" id="deselect" title="Chiudi (Esc)">✕</button>`;
  } else {
    const b = view.bounds(), s = b.getSize(new THREE.Vector3());
    const tri = st.objs.reduce((a, o) => a + o.n, 0), open = st.objs.reduce((a, o) => a + o.open, 0);
    html = (st.objs.length > 1 ? `<b>${st.objs.length} oggetti</b><span>${fmt(s.x)} × ${fmt(s.y)} × ${fmt(s.z)} mm</span>` : `<b>${fmt(s.x)} × ${fmt(s.y)} × ${fmt(s.z)} mm</b>`)
      + `<span>${int(tri)} triangoli</span>` + swatches(st.colorsAll) + meshPart(open)
      + (st.objs.length > 1 ? '<span class="hint">clic su un oggetto per i suoi dati, poi trascinalo per spostarlo</span>' : '');
  }
  if (st.moved) html += '<button type="button" class="reset" id="resetPos">Rimetti a posto</button>';
  $('info').innerHTML = html;
  $('info').hidden = false;
  if ($('meshBtn')) $('meshBtn').addEventListener('click', () => { st.edgesOn = !st.edgesOn; view.showEdges(st.edgesOn, view.selected); });
  if ($('deselect')) $('deselect').addEventListener('click', () => select(-1));
  if ($('resetPos')) $('resetPos').addEventListener('click', () => { st.objs.forEach((o, i) => view.moveTo(i, 0, 0)); st.moved = false; renderInfo(); });
}

function select(i) {
  view.select(i);
  view.showEdges(st.edgesOn, i);
  renderInfo();
}

function frameView(v) {
  if (!st.objs.length) return;
  const b = view.bounds();
  const dirs = { iso: [0.55, -0.9, 0.65], top: [0, -0.001, 1], front: [0, -1, 0.12], bottom: [0.001, -0.2, -1] };
  view.frame(b.min.toArray(), b.max.toArray(), dirs[v]);
}

// ---------- selezione e spostamento ----------
// pointerdown in cattura: parte prima di OrbitControls, che cosi' si puo' spegnere mentre si trascina un oggetto
const canvas = $('c');
let down = null, drag = null;
canvas.addEventListener('pointerdown', e => {
  if (e.button !== 0 || !st.objs.length) return;
  down = { x: e.clientX, y: e.clientY };
  if (view.selected < 0) return;
  const h = view.pick(e.clientX, e.clientY, view.selected);
  if (!h) return;
  const p0 = view.planePoint(e.clientX, e.clientY, h.point.z);
  if (!p0) return;
  const g = view.objects[view.selected].group.position;
  view.controls.enabled = false;
  drag = { i: view.selected, z: h.point.z, dx: g.x - p0.x, dy: g.y - p0.y };
  canvas.setPointerCapture(e.pointerId);
  canvas.classList.add('dragging');
}, { capture: true });
canvas.addEventListener('pointermove', e => {
  if (!drag) return;
  const p = view.planePoint(e.clientX, e.clientY, drag.z);
  if (p) view.moveTo(drag.i, p.x + drag.dx, p.y + drag.dy);
});
canvas.addEventListener('pointerup', e => {
  const moved = down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4;
  if (drag) {
    view.controls.enabled = true;
    canvas.classList.remove('dragging');
    drag = null;
    if (moved) { st.moved = true; renderInfo(); down = null; return; }
  }
  if (down && !moved) {
    const h = view.pick(e.clientX, e.clientY);
    select(h ? h.index : -1);
  }
  down = null;
});
window.addEventListener('keydown', e => { if (e.key === 'Escape' && view.selected >= 0) select(-1); });

// ---------- altri eventi ----------
async function readFile(f) { openFile(f.name, await f.arrayBuffer()); }
$('file').addEventListener('change', e => { const f = e.target.files[0]; if (f) readFile(f); e.target.value = ''; });
$('open').addEventListener('click', () => $('file').click());
$('open2').addEventListener('click', () => $('file').click());
// iPhone/iPad: Safari non conosce .stl/.3mf e col filtro li mostra in grigio, non selezionabili: niente filtro
if (/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) $('file').removeAttribute('accept');
$('plate').addEventListener('change', () => openFile(st.name, st.buffer, $('plate').value || null));
document.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => frameView(b.dataset.view)));
const stage = document.querySelector('.stage');
document.body.addEventListener('dragover', e => { e.preventDefault(); stage.classList.add('over'); });
document.body.addEventListener('dragleave', e => { if (!e.relatedTarget) stage.classList.remove('over'); });
document.body.addEventListener('drop', e => {
  e.preventDefault();
  stage.classList.remove('over');
  const f = e.dataTransfer.files[0];
  if (f) readFile(f);
});
window.visore = { st, view, openFile, select };
