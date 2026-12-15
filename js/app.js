// Visore 3D: apre un modello, lo mette sul piatto e dice se e' pronto da stampare.
import * as THREE from 'three';
import { loadModel, DEFAULT_COLOR } from './loaders.js?v=mxoh85vn';
import { topology, placement, bestOrientation, thickness } from './analysis.js?v=mxoh85vn';
import { View, COLORS } from './view.js?v=mxoh85vn';

const $ = id => document.getElementById(id);
const PRINTERS = [
  ['Bambu Lab A1 mini', 180, 180, 180],
  ['Bambu Lab A1 / P1S / P2S / X1C', 256, 256, 256],
  ['Bambu Lab H2D (un ugello)', 325, 320, 325],
  ['Bambu Lab H2D (due ugelli)', 300, 320, 325],
  ['Bambu Lab H2C', 305, 320, 325],
  ['Bambu Lab H2S', 340, 320, 340],
  ['Prusa MK4S', 250, 210, 220],
  ['Prusa CORE One', 250, 220, 270],
  ['Prusa MINI+', 180, 180, 180],
  ['Creality Ender-3 V3 / K1', 220, 220, 250],
  ['Creality K2 Plus', 350, 350, 350],
  ['Elegoo Neptune 4', 225, 225, 265],
  ['Personalizzata', 0, 0, 0],
];
const fmt = (n, d = 1) => n.toLocaleString('it-IT', { minimumFractionDigits: d, maximumFractionDigits: d });
const fmt0 = n => Math.round(n).toLocaleString('it-IT');

const view = new View($('c'));
const st = {
  name: null, buffer: null, plate: null,
  pos: null, triSlot: null, slots: [], topo: null,
  q: new THREE.Quaternion(), scale: 1, place: null,
  thick: null, thickRun: null,
  mode: 'colori', picking: false,
};
// impostazioni ricordate
const saved = JSON.parse(localStorage.getItem('visore3d') || '{}');
const save = () => localStorage.setItem('visore3d', JSON.stringify({ printer: $('printer').value, bed: [$('bedW').value, $('bedD').value, $('bedH').value], nozzle: $('nozzle').value, material: $('material').value, limit: $('limit').value }));

PRINTERS.forEach((p, i) => $('printer').add(new Option(p[3] ? `${p[0]} — ${p[1]}×${p[2]}×${p[3]}` : p[0], i)));
$('printer').value = saved.printer ?? 1;
if (saved.bed) [$('bedW').value, $('bedD').value, $('bedH').value] = saved.bed;
if (saved.nozzle) $('nozzle').value = saved.nozzle;
if (saved.material) $('material').value = saved.material;
if (saved.limit) $('limit').value = saved.limit;

function bed() {
  const p = PRINTERS[+$('printer').value];
  $('customBed').hidden = !!p[3];
  return p[3] ? [p[1], p[2], p[3]] : [+$('bedW').value || 200, +$('bedD').value || 200, +$('bedH').value || 200];
}
function setStatus(t, err) { $('status').textContent = t; $('status').classList.toggle('err', !!err); }

// ---------- apertura ----------
async function openFile(name, buffer, plate = null) {
  setStatus('Lettura di ' + name + '…');
  $('fileName').textContent = name;
  await new Promise(r => setTimeout(r, 20));
  let res;
  const tLoad = performance.now();
  try {
    res = await loadModel(name, buffer, { plate });
    console.log('lettura in', Math.round(performance.now() - tLoad), 'ms');
  } catch (e) {
    console.error(e);
    setStatus(e.message || 'File non leggibile', true);
    return;
  }
  st.name = name; st.buffer = buffer; st.plate = res.plate;
  // piatti del 3MF
  $('plateRow').hidden = res.plates.length < 2;
  $('plate').innerHTML = '';
  res.plates.forEach(p => $('plate').add(new Option(p.name, p.id)));
  if (res.plate) $('plate').value = res.plate;

  // un solo elenco di triangoli + colore di ogni triangolo
  let n = 0;
  for (const s of res.slots) n += s.pos.length;
  const pos = new Float32Array(n), triSlot = new Uint16Array(n / 9);
  let o = 0;
  res.slots.forEach((s, i) => { pos.set(s.pos, o); triSlot.fill(i, o / 9, (o + s.pos.length) / 9); o += s.pos.length; });
  // centro dell'ingombro nell'origine: la rotazione gira attorno al modello
  const box = new THREE.Box3().setFromArray(pos);
  const c = box.getCenter(new THREE.Vector3());
  for (let i = 0; i < pos.length; i += 3) { pos[i] -= c.x; pos[i + 1] -= c.y; pos[i + 2] -= c.z; }
  st.pos = pos; st.triSlot = triSlot;
  // STL e simili divisi in pezzi: tutti dello stesso colore (i pezzi si vedono nella modalita' Pezzi)
  const multi = res.kind === '3mf' || res.kind === 'glb' || res.kind === 'gltf';
  st.slots = res.slots.map(s => ({ name: s.name, color: multi ? s.color : DEFAULT_COLOR }));
  // piu' filamenti ma senza colori salvati nel file: una tavolozza, per distinguerli
  if (multi && st.slots.length > 1 && new Set(st.slots.map(s => s.color)).size === 1 && !/^Parte/.test(st.slots[0].name)) {
    const PAL = ['#f2f2ee', '#e5484d', '#3b82f6', '#f2c230', '#4fb477', '#9b59d0', '#f2853a', '#333338'];
    st.slots.forEach((s, i) => s.color = PAL[i % PAL.length]);
  }
  st.colored = multi && new Set(st.slots.map(s => s.color)).size > 1;

  setStatus('Analisi della mesh…');
  await new Promise(r => setTimeout(r, 20));
  const tTopo = performance.now();
  st.topo = topology(pos, triSlot);
  console.log('topologia in', Math.round(performance.now() - tTopo), 'ms');
  st.q.identity();
  st.scale = 1;
  $('scale').value = 100;
  if (st.thickRun) st.thickRun.abort();
  st.thick = null; st.bvh = null;
  view.setModel(pos);
  view.setEdges([
    { seg: st.topo.openEdges, color: '#ff3b3b' },
    { seg: st.topo.nonManifoldEdges, color: '#d14bff' },
    { seg: st.topo.flippedEdges, color: '#ffb020' },
  ]);
  $('empty').hidden = true;
  $('dlStl').disabled = $('dlPng').disabled = false;
  setMode(st.colored ? 'colori' : st.mode === 'colori' ? 'colori' : st.mode);
  update(true);
  runThickness();
}

async function runThickness() {
  const ctl = new AbortController();
  st.thickRun = ctl;
  const t0 = performance.now();
  // si cerca fino a 2,5 mm reali (il doppio dell'ugello piu' grosso, con margine)
  const far = 2.5 / st.scale;
  st.thickFar = far;
  const r = await thickness(st.pos, st.topo, far, f => { if (!ctl.signal.aborted) { st.thickProgress = f; renderChecks(); } }, ctl.signal);
  if (!r || ctl.signal.aborted) return;
  st.thick = r.thick;
  st.bvh = r.bvh;
  view.geo.boundsTree = r.bvh; // anche il clic sul modello diventa veloce
  console.log('spessori in', Math.round(performance.now() - t0), 'ms su', st.topo.nT, 'triangoli');
  st.thickRun = null;
  update(false);
}

// ---------- posa e analisi ----------
function rotationRows() {
  const e = new THREE.Matrix4().makeRotationFromQuaternion(st.q).elements;
  return [e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10]];
}

function update(reframe) {
  if (!st.topo) return;
  const limit = +$('limit').value;
  $('limitTxt').textContent = limit + '°';
  const P = placement(st.pos, st.topo, rotationRows(), st.scale, limit, st.bvh);
  st.place = P;
  // sul piatto: centrato in XY, fondo a z = 0
  const M = new THREE.Matrix4().makeTranslation(-(P.min[0] + P.max[0]) / 2, -(P.min[1] + P.max[1]) / 2, -P.min[2])
    .multiply(new THREE.Matrix4().makeScale(st.scale, st.scale, st.scale))
    .multiply(new THREE.Matrix4().makeRotationFromQuaternion(st.q));
  st.matrix = M;
  view.setPose(M);
  const [W, D, H] = bed();
  st.fits = fitsIn(P.size, [W, D, H]);
  view.setBed(W, D, H, st.fits !== false);
  colorize();
  renderDims();
  renderChecks();
  updateCut();
  if (reframe) frameView('iso');
  setStatus(st.thick ? 'Pronto' : 'Calcolo degli spessori…');
}

/** true = ci sta; 'ruota' = ci sta girandolo di 90° sul piatto; false = troppo grande. */
function fitsIn(size, [W, D, H]) {
  if (size[2] > H) return false;
  if (size[0] <= W && size[1] <= D) return true;
  if (size[1] <= W && size[0] <= D) return 'ruota';
  // in diagonale: si prova a ruotare sul piatto a passi di 5 gradi
  return false;
}

function renderDims() {
  const s = st.place.size;
  $('dims').innerHTML = `${fmt(s[0])} × ${fmt(s[1])} × ${fmt(s[2])} <small>mm</small>`;
  const T = st.topo, s3 = st.scale ** 3, s2 = st.scale ** 2;
  const vol = Math.abs(T.volume) * s3, area = T.totalArea * s2;
  const rho = +$('material').value;
  // stima: pareti e fondi pieni (circa 1 mm sulla superficie) + riempimento al 15%
  const shell = Math.min(vol, area * 1.0);
  const grams = (shell + (vol - shell) * 0.15) * rho / 1000;
  const rows = [
    ['Triangoli', fmt0(T.nT)],
    ['Pezzi separati', fmt0(countParts())],
    ['Volume', fmt(vol / 1000, 2) + ' cm³'],
    ['Superficie', fmt(area / 100, 1) + ' cm²'],
    ['Peso a pieno', fmt0(vol / 1000 * rho) + ' g'],
    ['Peso stimato (15%)', '≈ ' + fmt0(grams) + ' g'],
  ];
  $('stats').innerHTML = rows.map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join('');
}
function countParts() { return st.topo.partArea.filter(a => a * st.scale ** 2 >= 0.05).length; }

// ---------- verdetto ----------
function checks() {
  const T = st.topo, P = st.place, s2 = st.scale ** 2;
  const nozzle = +$('nozzle').value, minWall = nozzle * 2;
  const area = T.totalArea * s2;
  const out = [];
  const [W, D, H] = bed();
  const s = P.size;

  // misure
  const maxDim = Math.max(...s);
  if (maxDim < 3) out.push({ lv: 'bad', t: 'Minuscolo', d: `Il lato più lungo è ${fmt(maxDim, 2)} mm: il file è forse in metri o centimetri. Usa i pulsanti di scala.` });
  else if (st.fits === true) out.push({ lv: 'ok', t: 'Ci sta nella stampante', d: `Ingombro ${fmt0(s[0])}×${fmt0(s[1])}×${fmt0(s[2])} mm su ${W}×${D}×${H}.` });
  else if (st.fits === 'ruota') out.push({ lv: 'warn', t: 'Ci sta girandolo sul piatto', d: 'Ruotalo di 90° attorno a Z.', fix: ['Ruota Z +90°', () => rotate('z')] });
  else out.push({ lv: 'bad', t: 'Troppo grande', d: `Ingombro ${fmt0(s[0])}×${fmt0(s[1])}×${fmt0(s[2])} mm, il volume è ${W}×${D}×${H}. Riduci la scala, cambia orientamento o dividilo.` });

  // mesh chiusa
  if (T.nOpen) out.push({ lv: 'bad', t: 'Mesh aperta', d: `${fmt0(T.nOpen)} bordi aperti (in rosso): ci sono buchi. Lo slicer può provare a chiuderli, ma il risultato non è garantito.`, mode: 'colori' });
  else out.push({ lv: 'ok', t: 'Mesh chiusa', d: 'Nessun buco: la superficie è a tenuta.' });
  if (T.nNonManifold) out.push({ lv: 'warn', t: 'Spigoli non manifold', d: `${fmt0(T.nNonManifold)} spigoli condivisi da più di due facce (in viola). Di solito lo slicer li ripara.` });
  if (T.volume < 0) out.push({ lv: 'warn', t: 'Normali rovesciate', d: 'Il modello è “al rovescio” (dentro e fuori invertiti). Molti slicer lo correggono da soli.' });
  else if (T.nFlipped) out.push({ lv: 'warn', t: 'Facce girate al contrario', d: `${fmt0(T.nFlipped)} spigoli tra facce orientate in modo opposto (in arancio).` });
  if (T.degenerate > 0) out.push({ lv: 'info', t: 'Triangoli degeneri', d: `${fmt0(T.degenerate)} triangoli senza area: innocui, ma segno di un export poco pulito.` });

  // pezzi sospesi
  const nP = countParts();
  if (P.floating.length) out.push({ lv: 'bad', t: P.floating.length === 1 ? 'Un pezzo sospeso' : `${P.floating.length} pezzi sospesi`, d: 'Non toccano il piatto né poggiano su altro: senza supporti stampa nel vuoto (in rosso nella vista Pezzi).', mode: 'pezzi' });
  else if (nP > 1) out.push({ lv: 'info', t: `${nP} pezzi separati`, d: 'Tutti appoggiati. Se dovevano essere un pezzo solo, controlla che si tocchino davvero.', mode: 'pezzi' });

  // sporgenze
  const ovh = P.overhangArea, pct = ovh / area * 100;
  if (ovh < 1 || pct < 0.2) out.push({ lv: 'ok', t: 'Niente supporti', d: `Nessuna sporgenza oltre ${$('limit').value}° dalla verticale.`, mode: 'sporgenze' });
  else out.push({ lv: 'warn', t: 'Servono supporti', d: `${fmt(ovh / 100, 1)} cm² di sporgenze (${fmt(pct, 1)}% della superficie, in rosso). Prova “Orientamento consigliato”.`, mode: 'sporgenze', fix: ['Orientamento consigliato', best] });

  // appoggio
  const contact = P.contactArea, h = s[2];
  if (contact < 1) out.push({ lv: 'bad', t: 'Nessuna base piana', d: 'Il modello tocca il piatto solo in punti o spigoli: serve una base, un orientamento diverso o i supporti.', mode: 'sporgenze', fix: ['Appoggia su una faccia', () => startPick()] });
  else if (contact < 25 || h / Math.sqrt(contact) > 10) out.push({ lv: 'warn', t: 'Appoggio ridotto', d: `${fmt(contact, 0)} mm² sul piatto per ${fmt0(h)} mm di altezza: usa il brim (orlo) o una tesa per non farlo staccare.`, mode: 'sporgenze' });
  else out.push({ lv: 'ok', t: 'Buon appoggio', d: `${fmt(contact / 100, 1)} cm² a contatto col piatto (in blu nella vista Sporgenze).`, mode: 'sporgenze' });

  // spessori
  if (!st.thick) out.push({ lv: 'wait', t: 'Pareti sottili', d: `Calcolo in corso… ${Math.round((st.thickProgress || 0) * 100)}%` });
  else {
    let thin = 0, tiny = 0;
    const th = st.thick, a = T.area, sc = st.scale;
    for (let t = 0; t < T.nT; t++) { const v = th[t] * sc; if (v < nozzle) tiny += a[t]; else if (v < minWall) thin += a[t]; }
    thin *= s2; tiny *= s2;
    const pTiny = tiny / area * 100, pThin = thin / area * 100;
    if (pTiny > 0.3) out.push({ lv: 'bad', t: 'Parti più sottili dell\'ugello', d: `${fmt(pTiny, 1)}% della superficie sotto ${fmt(nozzle, 1)} mm (in rosso): probabilmente non verranno stampate.`, mode: 'spessori' });
    if (pThin > 0.5) out.push({ lv: 'warn', t: 'Pareti sottili', d: `${fmt(pThin, 1)}% della superficie tra ${fmt(nozzle, 1)} e ${fmt(minWall, 1)} mm (in arancio): una sola linea, fragili.`, mode: 'spessori' });
    if (pTiny <= 0.3 && pThin <= 0.5) out.push({ lv: 'ok', t: 'Pareti abbastanza spesse', d: `Almeno ${fmt(minWall, 1)} mm quasi ovunque (due linee con ugello da ${fmt(nozzle, 1)}).`, mode: 'spessori' });
  }
  return out;
}

function renderChecks() {
  const list = checks();
  const icon = { ok: '✓', warn: '!', bad: '✕', info: 'i', wait: '' };
  const ul = $('checks');
  ul.innerHTML = '';
  for (const c of list) {
    const li = document.createElement('li');
    li.className = c.lv;
    if (c.mode) li.dataset.mode = c.mode;
    li.innerHTML = `<span class="ic">${icon[c.lv]}</span><span class="t"></span><span class="d"></span>`;
    li.querySelector('.t').textContent = c.t;
    li.querySelector('.d').textContent = c.d;
    if (c.fix) {
      const b = document.createElement('button');
      b.className = 'fix'; b.type = 'button'; b.textContent = c.fix[0];
      b.addEventListener('click', e => { e.stopPropagation(); c.fix[1](); });
      li.appendChild(b);
    }
    if (c.mode) li.addEventListener('click', () => setMode(c.mode));
    ul.appendChild(li);
  }
  const bad = list.filter(c => c.lv === 'bad').length, warn = list.filter(c => c.lv === 'warn');
  const v = $('verdict');
  if (bad) { v.className = 'verdict bad'; v.innerHTML = 'Da sistemare prima di stampare<small>' + bad + (bad === 1 ? ' problema serio' : ' problemi seri') + '</small>'; }
  else if (warn.length) {
    const sup = warn.some(c => c.t === 'Servono supporti');
    v.className = 'verdict warn';
    v.innerHTML = (sup && warn.length === 1 ? 'Stampabile con i supporti' : 'Stampabile, con qualche attenzione') + '<small>' + warn.length + (warn.length === 1 ? ' avviso' : ' avvisi') + '</small>';
  } else if (list.some(c => c.lv === 'wait')) { v.className = 'verdict wait'; v.innerHTML = 'Quasi pronto…<small>manca il controllo degli spessori</small>'; }
  else { v.className = 'verdict ok'; v.innerHTML = 'Pronto da stampare<small>nessun problema trovato</small>'; }
}

// ---------- colori per modalita' ----------
function colorize() {
  const T = st.topo, nT = T.nT, rgb = new Uint8Array(nT * 3);
  const put = (t, c) => { rgb[t * 3] = c.r * 255; rgb[t * 3 + 1] = c.g * 255; rgb[t * 3 + 2] = c.b * 255; };
  const legend = [];
  const base = COLORS.BASE;
  if (st.mode === 'colori') {
    const cols = st.slots.map(s => new THREE.Color(s.color));
    for (let t = 0; t < nT; t++) put(t, cols[st.triSlot[t]]);
    if (st.colored) st.slots.forEach(s => legend.push([s.color, s.name]));
  } else if (st.mode === 'sporgenze') {
    const f = st.place.flag;
    const near = base.clone().lerp(COLORS.ORANGE, 0.55);
    for (let t = 0; t < nT; t++) put(t, f[t] === 1 ? COLORS.BED : f[t] === 2 ? COLORS.RED : f[t] === 3 ? near : base);
    legend.push(['#e5484d', 'da supportare'], ['#' + near.getHexString(), 'al limite'], ['#3b82f6', 'appoggio sul piatto']);
  } else if (st.mode === 'spessori') {
    const nozzle = +$('nozzle').value, minWall = nozzle * 2;
    if (!st.thick) { for (let t = 0; t < nT; t++) put(t, base); legend.push(['#c9c6bf', 'calcolo in corso…']); }
    else {
      const ok2 = base.clone().lerp(COLORS.GREEN, 0.25);
      for (let t = 0; t < nT; t++) {
        const v = st.thick[t] * st.scale;
        put(t, v < nozzle ? COLORS.RED : v < minWall ? COLORS.ORANGE : v < minWall * 1.5 ? ok2 : base);
      }
      legend.push(['#e5484d', `< ${fmt(nozzle, 1)} mm`], ['#f2a33a', `< ${fmt(minWall, 1)} mm`], ['#' + ok2.getHexString(), `< ${fmt(minWall * 1.5, 1)} mm`], ['#c9c6bf', 'spesso']);
    }
  } else if (st.mode === 'pezzi') {
    const fl = new Set(st.place.floating);
    const cols = [];
    let k = 0;
    for (let p = 0; p < T.nParts; p++) cols.push(fl.has(p) ? COLORS.RED : new THREE.Color().setHSL((0.33 + (k++) * 0.618) % 1 * 0.62 + 0.25, 0.45, 0.62));
    for (let t = 0; t < nT; t++) put(t, cols[T.triPart[t]]);
    legend.push(['#e5484d', 'sospeso'], ['#8fb3d9', 'un colore per pezzo']);
  }
  if ($('showEdges').checked && T.nOpen) legend.push(['#ff3b3b', 'bordi aperti']);
  if ($('showEdges').checked && T.nNonManifold) legend.push(['#d14bff', 'non manifold']);
  if ($('showEdges').checked && T.nFlipped && T.volume >= 0) legend.push(['#ffb020', 'facce girate']);
  view.setColors(rgb);
  $('legend').innerHTML = legend.map(([c, n]) => `<span><i style="background:${c}"></i>${escapeHtml(n)}</span>`).join('');
}
const escapeHtml = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function setMode(m) {
  st.mode = m;
  for (const b of $('modes').children) b.setAttribute('aria-selected', b.dataset.mode === m);
  if (st.topo) colorize();
}

// ---------- orientamento ----------
const AX = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) };
function rotate(axis) {
  if (!st.topo) return;
  st.q.premultiply(new THREE.Quaternion().setFromAxisAngle(AX[axis], Math.PI / 2));
  update(false);
}
function best() {
  if (!st.topo) return;
  setStatus('Cerco l\'orientamento migliore…');
  setTimeout(() => {
    const b = bestOrientation(st.pos, st.topo, +$('limit').value);
    if (b) st.q.setFromUnitVectors(b.dir, new THREE.Vector3(0, 0, -1));
    update(true);
  }, 20);
}
function startPick() {
  if (!st.topo) return;
  st.picking = !st.picking;
  $('pickHint').hidden = !st.picking;
  document.querySelector('.stage').classList.toggle('picking', st.picking);
  $('layFace').classList.toggle('on', st.picking);
}
function layOn(normalWorld) {
  st.q.premultiply(new THREE.Quaternion().setFromUnitVectors(normalWorld.normalize(), new THREE.Vector3(0, 0, -1)));
  startPick();
  update(true);
}

// ---------- vista ----------
function frameView(v) {
  if (!st.place) { const [W, D, H] = bed(); view.frame([-W / 2, -D / 2, 0], [W / 2, D / 2, H * 0.4]); return; }
  const s = st.place.size;
  const min = [-s[0] / 2, -s[1] / 2, 0], max = [s[0] / 2, s[1] / 2, s[2]];
  const dirs = { iso: [0.55, -0.9, 0.65], top: [0, -0.001, 1], front: [0, -1, 0.12], bottom: [0.001, -0.2, -1] };
  view.frame(min, max, dirs[v]);
}
function updateCut() {
  const v = +$('cut').value;
  if (!st.place || v >= 1000) { view.setClip(1e6); $('cutTxt').textContent = ''; return; }
  const z = st.place.size[2] * v / 1000;
  view.setClip(z);
  $('cutTxt').textContent = fmt(z, 1);
}

// ---------- esporta ----------
function downloadBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function exportStl() {
  const T = st.topo, M = st.matrix, pos = st.pos, flip = M.determinant() < 0;
  const buf = new ArrayBuffer(84 + T.nT * 50), dv = new DataView(buf);
  const head = 'Visore 3D - orientato';
  for (let i = 0; i < head.length; i++) dv.setUint8(i, head.charCodeAt(i));
  dv.setUint32(80, T.nT, true);
  const v = new THREE.Vector3(), n = new THREE.Vector3(), nm = new THREE.Matrix3().getNormalMatrix(M);
  let o = 84;
  for (let t = 0; t < T.nT; t++) {
    n.fromArray(T.normals, t * 3).applyMatrix3(nm).normalize();
    dv.setFloat32(o, n.x, true); dv.setFloat32(o + 4, n.y, true); dv.setFloat32(o + 8, n.z, true); o += 12;
    for (const k of flip ? [0, 2, 1] : [0, 1, 2]) {
      v.fromArray(pos, t * 9 + k * 3).applyMatrix4(M);
      dv.setFloat32(o, v.x, true); dv.setFloat32(o + 4, v.y, true); dv.setFloat32(o + 8, v.z, true); o += 12;
    }
    o += 2;
  }
  downloadBlob(new Blob([buf], { type: 'model/stl' }), st.name.replace(/\.[^.]+$/, '') + '-orientato.stl');
}

// ---------- eventi ----------
async function readFile(f) { openFile(f.name, await f.arrayBuffer()); }
$('file').addEventListener('change', e => { const f = e.target.files[0]; if (f) readFile(f); e.target.value = ''; });
$('drop').addEventListener('click', () => $('file').click());
$('drop').addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') $('file').click(); });
$('openTop').addEventListener('click', () => $('file').click());
for (const el of [document.body]) {
  el.addEventListener('dragover', e => { e.preventDefault(); document.querySelector('.stage').classList.add('over'); $('drop').classList.add('over'); });
  el.addEventListener('dragleave', e => { if (!e.relatedTarget) { document.querySelector('.stage').classList.remove('over'); $('drop').classList.remove('over'); } });
  el.addEventListener('drop', e => {
    e.preventDefault();
    document.querySelector('.stage').classList.remove('over'); $('drop').classList.remove('over');
    const f = e.dataTransfer.files[0];
    if (f) readFile(f);
  });
}
document.querySelectorAll('[data-ex]').forEach(b => b.addEventListener('click', async () => {
  setStatus('Scarico l\'esempio…');
  const r = await fetch('esempi/' + b.dataset.ex);
  openFile(b.dataset.ex, await r.arrayBuffer());
}));
$('plate').addEventListener('change', () => openFile(st.name, st.buffer, $('plate').value));
$('printer').addEventListener('change', () => { save(); bed(); update(false); if (!st.topo) { const [W, D, H] = bed(); view.setBed(W, D, H); frameView('iso'); } });
for (const id of ['bedW', 'bedD', 'bedH']) $(id).addEventListener('change', () => { save(); update(false); });
$('nozzle').addEventListener('change', () => { save(); update(false); });
$('material').addEventListener('change', () => { save(); update(false); });
$('limit').addEventListener('input', () => { save(); update(false); });
$('best').addEventListener('click', best);
$('layFace').addEventListener('click', startPick);
document.querySelectorAll('[data-rot]').forEach(b => b.addEventListener('click', () => rotate(b.dataset.rot)));
$('resetPose').addEventListener('click', () => { st.q.identity(); update(true); });
function setScale(v) {
  st.scale = v;
  // rimpicciolendo, le pareti spesse prima possono diventare sottili: si rifanno gli spessori
  if (st.topo && (st.thick || st.thickRun) && 2.5 / v > (st.thickFar || Infinity) * 1.001) { if (st.thickRun) st.thickRun.abort(); st.thick = null; st.thickProgress = 0; runThickness(); }
  update(true);
}
$('scale').addEventListener('change', () => { const v = +$('scale').value; if (v > 0) setScale(v / 100); });
document.querySelectorAll('[data-scale]').forEach(b => b.addEventListener('click', () => { $('scale').value = b.dataset.scale; setScale(+b.dataset.scale / 100); }));
$('modes').addEventListener('click', e => { const m = e.target.dataset.mode; if (m) setMode(m); });
$('showEdges').addEventListener('change', () => { view.showEdges($('showEdges').checked); if (st.topo) colorize(); });
$('showWire').addEventListener('change', () => view.setWireframe($('showWire').checked));
document.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => frameView(b.dataset.view)));
$('cut').addEventListener('input', updateCut);
$('dlStl').addEventListener('click', exportStl);
$('dlPng').addEventListener('click', () => fetch(view.snapshot()).then(r => r.blob()).then(b => downloadBlob(b, st.name.replace(/\.[^.]+$/, '') + '.png')));

// clic sul modello per scegliere la faccia d'appoggio (un clic, non un trascinamento)
let down = null;
$('c').addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
$('c').addEventListener('pointerup', e => {
  if (!st.picking || !down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
  const h = view.pick(e.clientX, e.clientY);
  if (h) layOn(h.normal);
});
window.addEventListener('keydown', e => { if (e.key === 'Escape' && st.picking) startPick(); });

// piatto vuoto all'avvio
{ const [W, D, H] = bed(); view.setBed(W, D, H); frameView('iso'); }
window.visore = { st, view, openFile };
