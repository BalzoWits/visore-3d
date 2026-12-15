// Visore 3D: apre un modello 3D e lo mostra, con i colori dei 3MF e tutti i piatti.
import * as THREE from 'three';
import { loadModel, DEFAULT_COLOR } from './loaders.js?v=mxohyqvi';
import { openEdges } from './mesh.js?v=mxohyqvi';
import { View } from './view.js?v=mxohyqvi';

const $ = id => document.getElementById(id);
const fmt = (n, d = 1) => n.toLocaleString('it-IT', { minimumFractionDigits: d, maximumFractionDigits: d });
const PAL = ['#f2f2ee', '#e5484d', '#3b82f6', '#f2c230', '#4fb477', '#9b59d0', '#f2853a', '#333338'];

const view = new View($('c'));
const st = { name: null, buffer: null, box: null };
view.setGrid(200, 200);
view.frame([-100, -100, 0], [100, 100, 60]);

function setStatus(t, err) {
  $('status').textContent = t;
  $('status').classList.toggle('err', !!err);
}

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

  // un solo elenco di triangoli, con il colore di ognuno
  let n = 0;
  for (const s of res.slots) n += s.pos.length;
  const pos = new Float32Array(n), triSlot = new Uint16Array(n / 9);
  let o = 0;
  res.slots.forEach((s, i) => { pos.set(s.pos, o); triSlot.fill(i, o / 9, (o + s.pos.length) / 9); o += s.pos.length; });
  // centrato sulla griglia, appoggiato a z = 0
  const box = new THREE.Box3().setFromArray(pos);
  const cx = (box.min.x + box.max.x) / 2, cy = (box.min.y + box.max.y) / 2, cz = box.min.z;
  for (let i = 0; i < pos.length; i += 3) { pos[i] -= cx; pos[i + 1] -= cy; pos[i + 2] -= cz; }
  const size = box.getSize(new THREE.Vector3());
  st.box = [[-size.x / 2, -size.y / 2, 0], [size.x / 2, size.y / 2, size.z]];

  // colori: quelli del 3MF/GLB; STL e simili grigi; piu' filamenti senza colori salvati -> una tavolozza
  const multi = ['3mf', 'glb', 'gltf'].includes(res.kind);
  let colors = res.slots.map(s => multi ? s.color : DEFAULT_COLOR);
  if (multi && colors.length > 1 && new Set(colors).size === 1 && !/^Parte/.test(res.slots[0].name)) colors = colors.map((c, i) => PAL[i % PAL.length]);
  const rgb = colors.map(c => new THREE.Color(c));
  const triRGB = new Uint8Array(triSlot.length * 3);
  for (let t = 0; t < triSlot.length; t++) { const c = rgb[triSlot[t]]; triRGB[t * 3] = c.r * 255; triRGB[t * 3 + 1] = c.g * 255; triRGB[t * 3 + 2] = c.b * 255; }

  const mesh = openEdges(pos, triSlot);
  view.setGrid(size.x * 1.3 + 20, size.y * 1.3 + 20);
  view.setModel(pos, triRGB, mesh.seg);
  frameView('iso');

  // riga di informazioni
  const uniq = [...new Set(colors)];
  const sw = multi && uniq.length > 1 ? `<span class="sw" title="${uniq.length} colori">${uniq.slice(0, 12).map(c => `<i style="background:${c}"></i>`).join('')}</span>` : '';
  $('info').innerHTML = `<b>${fmt(size.x)} × ${fmt(size.y)} × ${fmt(size.z)} mm</b>`
    + `<span>${(n / 9).toLocaleString('it-IT')} triangoli</span>` + sw
    + (mesh.open ? `<button type="button" class="mesh open" id="meshBtn" title="Mostra i bordi aperti">mesh aperta · ${mesh.open.toLocaleString('it-IT')} bordi</button>` : '<span class="mesh">mesh chiusa</span>');
  $('info').hidden = false;
  if (mesh.open) {
    let on = false;
    $('meshBtn').addEventListener('click', () => { on = !on; view.showEdges(on); });
  }
  setStatus('');
}

function frameView(v) {
  if (!st.box) return;
  const dirs = { iso: [0.55, -0.9, 0.65], top: [0, -0.001, 1], front: [0, -1, 0.12], bottom: [0.001, -0.2, -1] };
  view.frame(st.box[0], st.box[1], dirs[v]);
}

// ---------- eventi ----------
async function readFile(f) { openFile(f.name, await f.arrayBuffer()); }
$('file').addEventListener('change', e => { const f = e.target.files[0]; if (f) readFile(f); e.target.value = ''; });
$('open').addEventListener('click', () => $('file').click());
$('open2').addEventListener('click', () => $('file').click());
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
window.visore = { st, view, openFile };
