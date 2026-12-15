// Analisi di stampabilita' su una lista di triangoli (Float32Array, 9 numeri per triangolo, mm, Z in alto).
// topology(): cio' che non cambia ruotando o scalando (bordi aperti, pezzi, normali, aree, volume).
// placement(): cio' che dipende dall'orientamento (ingombro, appoggio, sporgenze, pezzi sospesi).
// thickness(): spessore delle pareti con un raggio verso l'interno da ogni triangolo (three-mesh-bvh).
import * as THREE from 'three';
import { MeshBVH } from '../lib/three-mesh-bvh.js';

const BED_TOL = 0.1; // mm: un triangolo entro questa altezza dal fondo poggia sul piatto

/**
 * Saldatura dei vertici con la stessa posizione (griglia di 1 micron) e della stessa parte:
 * parti diverse di un 3MF che si toccano restano staccate (niente falsi spigoli non manifold).
 */
function weld(pos, triSlot) {
  const nV = pos.length / 3;
  let size = 1; while (size < nV * 2) size <<= 1;
  const mask = size - 1;
  const table = new Int32Array(size).fill(-1);
  const keys = new Int32Array(nV * 4);
  const ids = new Int32Array(nV);
  let next = 0;
  for (let v = 0; v < nV; v++) {
    const x = Math.round(pos[v * 3] * 1000), y = Math.round(pos[v * 3 + 1] * 1000), z = Math.round(pos[v * 3 + 2] * 1000);
    const sl = triSlot ? triSlot[(v / 3) | 0] : 0;
    let h = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791) ^ Math.imul(sl, 2654435761)) & mask;
    for (;;) {
      const e = table[h];
      if (e === -1) { table[h] = next; keys[next * 4] = x; keys[next * 4 + 1] = y; keys[next * 4 + 2] = z; keys[next * 4 + 3] = sl; ids[v] = next++; break; }
      if (keys[e * 4] === x && keys[e * 4 + 1] === y && keys[e * 4 + 2] === z && keys[e * 4 + 3] === sl) { ids[v] = e; break; }
      h = (h + 1) & mask;
    }
  }
  return { ids, max: next };
}

/** Analisi della forma: indipendente dall'orientamento. */
export function topology(pos, triSlot) {
  const nT = pos.length / 9;
  const { ids, max: nV } = weld(pos, triSlot);

  // posizione di ogni vertice saldato
  const rep = new Float32Array(nV * 3);
  for (let v = 0; v < ids.length; v++) { const k = ids[v] * 3; rep[k] = pos[v * 3]; rep[k + 1] = pos[v * 3 + 1]; rep[k + 2] = pos[v * 3 + 2]; }

  // normali, aree, volume con segno
  const normals = new Float32Array(nT * 3), area = new Float32Array(nT);
  let totalArea = 0, vol6 = 0, degenerate = 0;
  for (let t = 0; t < nT; t++) {
    const o = t * 9;
    const ax = pos[o], ay = pos[o + 1], az = pos[o + 2];
    const ux = pos[o + 3] - ax, uy = pos[o + 4] - ay, uz = pos[o + 5] - az;
    const vx = pos[o + 6] - ax, vy = pos[o + 7] - ay, vz = pos[o + 8] - az;
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    const a = len / 2;
    area[t] = a; totalArea += a;
    if (len > 1e-12) { nx /= len; ny /= len; nz /= len; } else { degenerate++; nx = ny = nz = 0; }
    normals[t * 3] = nx; normals[t * 3 + 1] = ny; normals[t * 3 + 2] = nz;
    // volume: somma dei tetraedri con l'origine
    vol6 += ax * (pos[o + 4] * pos[o + 8] - pos[o + 5] * pos[o + 7])
          - ay * (pos[o + 3] * pos[o + 8] - pos[o + 5] * pos[o + 6])
          + az * (pos[o + 3] * pos[o + 7] - pos[o + 4] * pos[o + 6]);
  }

  // pezzi staccati (unione-ricerca sui vertici saldati)
  const parent = new Int32Array(nV);
  for (let i = 0; i < nV; i++) parent[i] = i;
  const find = x => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  for (let t = 0; t < nT; t++) {
    const a = find(ids[t * 3]), b = find(ids[t * 3 + 1]), c = find(ids[t * 3 + 2]);
    if (a !== b) parent[a] = b;
    const b2 = find(b);
    if (find(c) !== b2) parent[find(c)] = b2;
  }
  const partOfRoot = new Map();
  const triPart = new Int32Array(nT);
  for (let t = 0; t < nT; t++) {
    const r = find(ids[t * 3]);
    let p = partOfRoot.get(r);
    if (p === undefined) { p = partOfRoot.size; partOfRoot.set(r, p); }
    triPart[t] = p;
  }
  const nParts = partOfRoot.size;
  // volume e area per pezzo (per scartare i pezzi minuscoli e dire quali sono rovesciati)
  const partVol6 = new Float64Array(nParts), partArea = new Float64Array(nParts), partTris = new Int32Array(nParts);
  for (let t = 0; t < nT; t++) {
    const o = t * 9, p = triPart[t];
    partArea[p] += area[t]; partTris[p]++;
    partVol6[p] += pos[o] * (pos[o + 4] * pos[o + 8] - pos[o + 5] * pos[o + 7])
                 - pos[o + 1] * (pos[o + 3] * pos[o + 8] - pos[o + 5] * pos[o + 6])
                 + pos[o + 2] * (pos[o + 3] * pos[o + 7] - pos[o + 4] * pos[o + 6]);
  }

  // spigoli: chiave = (minore * nV + maggiore) * 2 + verso; ordinati, si contano le ripetizioni
  const keys = new Float64Array(nT * 3);
  let nk = 0;
  for (let t = 0; t < nT; t++) {
    const i0 = ids[t * 3], i1 = ids[t * 3 + 1], i2 = ids[t * 3 + 2];
    if (i0 === i1 || i1 === i2 || i0 === i2) continue; // triangolo collassato: i suoi due spigoli si annullano
    for (let k = 0; k < 3; k++) {
      const a = ids[t * 3 + k], b = ids[t * 3 + (k + 1) % 3];
      const lo = a < b ? a : b, hi = a < b ? b : a;
      keys[nk++] = (lo * nV + hi) * 2 + (a < b ? 0 : 1);
    }
  }
  const sorted = keys.subarray(0, nk).sort();
  const open = [], nonManifold = [], flipped = [];
  for (let i = 0; i < nk;) {
    const e = Math.floor(sorted[i] / 2);
    let j = i, fwd = 0, back = 0;
    while (j < nk && Math.floor(sorted[j] / 2) === e) { if (sorted[j] % 2) back++; else fwd++; j++; }
    const n = j - i;
    if (n === 1) open.push(e);
    else if (n > 2) nonManifold.push(e);
    else if (fwd !== 1) flipped.push(e);
    i = j;
  }
  const seg = list => {
    const out = new Float32Array(list.length * 6);
    list.forEach((e, i) => {
      const lo = Math.floor(e / nV), hi = e - lo * nV;
      out.set(rep.subarray(lo * 3, lo * 3 + 3), i * 6);
      out.set(rep.subarray(hi * 3, hi * 3 + 3), i * 6 + 3);
    });
    return out;
  };

  return {
    nT, nV, ids, rep, normals, area, totalArea,
    volume: vol6 / 6, degenerate,
    triPart, nParts, partVol: Array.from(partVol6, v => v / 6), partArea: Array.from(partArea), partTris: Array.from(partTris),
    openEdges: seg(open), nonManifoldEdges: seg(nonManifold), flippedEdges: seg(flipped),
    nOpen: open.length, nNonManifold: nonManifold.length, nFlipped: flipped.length,
  };
}

/**
 * Analisi nell'orientamento dato. r = matrice 3x3 di rotazione (elementi per righe), s = scala.
 * limit = angolo massimo dalla verticale stampabile senza supporti (gradi).
 */
export function placement(pos, topo, r, s, limit, bvh) {
  const { nT, normals, area, triPart, nParts } = topo;
  const sinL = Math.sin(limit * Math.PI / 180);
  const sinN = Math.sin(Math.max(0, limit - 10) * Math.PI / 180);
  // z di ogni vertice nell'orientamento attuale e ingombro
  const nV3 = pos.length / 3;
  const z = new Float32Array(nV3);
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < nV3; i++) {
    const x = pos[i * 3], y = pos[i * 3 + 1], w = pos[i * 3 + 2];
    const X = s * (r[0] * x + r[1] * y + r[2] * w), Y = s * (r[3] * x + r[4] * y + r[5] * w), Z = s * (r[6] * x + r[7] * y + r[8] * w);
    z[i] = Z;
    if (X < minX) minX = X; if (X > maxX) maxX = X;
    if (Y < minY) minY = Y; if (Y > maxY) maxY = Y;
    if (Z < minZ) minZ = Z; if (Z > maxZ) maxZ = Z;
  }
  // flag per triangolo: 1 = appoggio, 2 = sporgenza da supportare, 3 = sporgenza al limite
  const flag = new Uint8Array(nT);
  let overhangArea = 0, nearArea = 0, contactArea = 0;
  const s2 = s * s;
  const partMin = new Float64Array(nParts).fill(Infinity);
  for (let t = 0; t < nT; t++) {
    const z0 = z[t * 3], z1 = z[t * 3 + 1], z2 = z[t * 3 + 2];
    const top = Math.max(z0, z1, z2), low = Math.min(z0, z1, z2);
    const p = triPart[t];
    if (low < partMin[p]) partMin[p] = low;
    const nz = r[6] * normals[t * 3] + r[7] * normals[t * 3 + 1] + r[8] * normals[t * 3 + 2];
    const a = area[t] * s2;
    if (top - minZ < BED_TOL) { if (nz < -0.5) { flag[t] = 1; contactArea += a; } continue; }
    if (-nz > sinL) { flag[t] = 2; overhangArea += a; }
    else if (-nz > sinN) { flag[t] = 3; nearArea += a; }
  }
  // facce rivolte in basso con altra superficie subito sotto (parte posata su un'altra, intarsi): non sporgono
  if (bvh) {
    const ray = new THREE.Ray();
    const dx = -r[6], dy = -r[7], dz = -r[8]; // il basso, nelle coordinate del modello
    const gap = 0.3 / s, up = 0.01;
    for (let t = 0; t < nT; t++) {
      if (flag[t] !== 2 && flag[t] !== 3) continue;
      const o = t * 9;
      // il raggio parte poco sopra la faccia: cosi' trova anche una superficie che coincide (parte incassata)
      ray.origin.set((pos[o] + pos[o + 3] + pos[o + 6]) / 3 - dx * up, (pos[o + 1] + pos[o + 4] + pos[o + 7]) / 3 - dy * up, (pos[o + 2] + pos[o + 5] + pos[o + 8]) / 3 - dz * up);
      ray.direction.set(dx, dy, dz);
      const hits = bvh.raycast(ray, THREE.DoubleSide, 0, gap + up);
      if (hits.some(h => h.faceIndex !== t)) {
        const a = area[t] * s2;
        if (flag[t] === 2) overhangArea -= a; else nearArea -= a;
        flag[t] = 4; // appoggiata su altro
      }
    }
  }
  // pezzi sospesi: nessun punto in basso tocca il piatto o sta dentro l'ingombro di un altro pezzo
  const floating = [];
  if (nParts > 1 && nParts <= 400) {
    const boxes = partBoxes(pos, topo, r, s);
    const cand = new Uint8Array(nParts);
    for (let p = 0; p < nParts; p++) cand[p] = partMin[p] - minZ >= BED_TOL && topo.partArea[p] * s2 >= 0.05 ? 1 : 0;
    const held = new Uint8Array(nParts);
    const T = 0.2;
    for (let i = 0; i < nV3; i++) {
      const p = triPart[(i / 3) | 0];
      if (!cand[p] || held[p] || z[i] - partMin[p] > BED_TOL) continue;
      const x = pos[i * 3], y = pos[i * 3 + 1], w = pos[i * 3 + 2];
      const X = s * (r[0] * x + r[1] * y + r[2] * w), Y = s * (r[3] * x + r[4] * y + r[5] * w), Z = z[i];
      for (let q = 0; q < nParts; q++) {
        if (q === p) continue;
        const o = boxes[q];
        if (X >= o.min[0] - T && X <= o.max[0] + T && Y >= o.min[1] - T && Y <= o.max[1] + T && Z >= o.min[2] - T && Z <= o.max[2] + T) { held[p] = 1; break; }
      }
    }
    for (let p = 0; p < nParts; p++) if (cand[p] && !held[p]) floating.push(p);
  }
  return {
    min: [minX, minY, minZ], max: [maxX, maxY, maxZ],
    size: [maxX - minX, maxY - minY, maxZ - minZ],
    flag, overhangArea, nearArea, contactArea, floating,
  };
}

function partBoxes(pos, topo, r, s) {
  const boxes = Array.from({ length: topo.nParts }, () => ({ min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }));
  for (let t = 0; t < topo.nT; t++) {
    const b = boxes[topo.triPart[t]];
    for (let k = 0; k < 3; k++) {
      const o = t * 9 + k * 3, x = pos[o], y = pos[o + 1], w = pos[o + 2];
      const X = s * (r[0] * x + r[1] * y + r[2] * w), Y = s * (r[3] * x + r[4] * y + r[5] * w), Z = s * (r[6] * x + r[7] * y + r[8] * w);
      if (X < b.min[0]) b.min[0] = X; if (X > b.max[0]) b.max[0] = X;
      if (Y < b.min[1]) b.min[1] = Y; if (Y > b.max[1]) b.max[1] = Y;
      if (Z < b.min[2]) b.min[2] = Z; if (Z > b.max[2]) b.max[2] = Z;
    }
  }
  return boxes;
}

/**
 * Orientamento con meno sporgenze: prova i 6 assi e le facce piane piu' grandi come base.
 * Restituisce la direzione (nel modello originale) da mettere verso il basso.
 */
export function bestOrientation(pos, topo, limit) {
  const { nT, normals, area } = topo;
  const sinL = Math.sin(limit * Math.PI / 180);
  // facce piane grandi: normali raggruppate a passi di circa 3 gradi
  const groups = new Map();
  for (let t = 0; t < nT; t++) {
    const nx = normals[t * 3], ny = normals[t * 3 + 1], nz = normals[t * 3 + 2];
    if (!nx && !ny && !nz) continue;
    const k = Math.round(nx * 20) + ',' + Math.round(ny * 20) + ',' + Math.round(nz * 20);
    const g = groups.get(k);
    if (g) { g.a += area[t]; g.x += nx * area[t]; g.y += ny * area[t]; g.z += nz * area[t]; }
    else groups.set(k, { a: area[t], x: nx * area[t], y: ny * area[t], z: nz * area[t] });
  }
  const cands = [[0, 0, -1], [0, 0, 1], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]].map(v => new THREE.Vector3(...v));
  [...groups.values()].sort((a, b) => b.a - a.a).slice(0, 24).forEach(g => {
    const v = new THREE.Vector3(g.x, g.y, g.z).normalize();
    if (!cands.some(c => c.angleTo(v) < 0.09)) cands.push(v);
  });
  let best = null;
  const nV3 = pos.length / 3;
  const z = new Float32Array(nV3);
  for (const d of cands) {
    // dopo la rotazione che porta d verso il basso: z = -(d . v), normale z = -(d . n)
    let minZ = Infinity;
    for (let i = 0; i < nV3; i++) { const w = -(d.x * pos[i * 3] + d.y * pos[i * 3 + 1] + d.z * pos[i * 3 + 2]); z[i] = w; if (w < minZ) minZ = w; }
    let ovh = 0, contact = 0, maxZ = -Infinity;
    for (let t = 0; t < nT; t++) {
      const top = Math.max(z[t * 3], z[t * 3 + 1], z[t * 3 + 2]);
      if (top > maxZ) maxZ = top;
      const nz = -(d.x * normals[t * 3] + d.y * normals[t * 3 + 1] + d.z * normals[t * 3 + 2]);
      if (top - minZ < BED_TOL) { if (nz < -0.5) contact += area[t]; continue; }
      if (-nz > sinL) ovh += area[t];
    }
    const height = maxZ - minZ;
    // meno sporgenze; a parita' piu' appoggio e meno altezza
    const score = ovh - 0.25 * contact + 0.01 * height * Math.sqrt(topo.totalArea) + (contact < 10 ? 1e6 : 0);
    if (!best || score < best.score) best = { dir: d.clone(), score, ovh, contact, height };
  }
  return best;
}

/**
 * Spessore delle pareti: per ogni triangolo un raggio dal centro verso l'interno, distanza della prima superficie.
 * Restituisce Float32Array (mm nel modello originale; Infinity = nessuna superficie entro far: parete spessa o mesh aperta).
 * far: distanza massima cercata (raggi corti = molto piu' veloce).
 * onProgress(frazione); si interrompe se signal.aborted.
 */
export async function thickness(pos, topo, far, onProgress, signal) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const bvh = new MeshBVH(geo, { indirect: true, maxLeafSize: 10 });
  const out = new Float32Array(topo.nT).fill(Infinity);
  const ray = new THREE.Ray();
  const { normals, area } = topo;
  const CHUNK = 20000;
  for (let t0 = 0; t0 < topo.nT; t0 += CHUNK) {
    if (signal && signal.aborted) return null;
    const t1 = Math.min(topo.nT, t0 + CHUNK);
    for (let t = t0; t < t1; t++) {
      if (area[t] < 1e-9) continue;
      const o = t * 9;
      const nx = normals[t * 3], ny = normals[t * 3 + 1], nz = normals[t * 3 + 2];
      const cx = (pos[o] + pos[o + 3] + pos[o + 6]) / 3, cy = (pos[o + 1] + pos[o + 4] + pos[o + 7]) / 3, cz = (pos[o + 2] + pos[o + 5] + pos[o + 8]) / 3;
      ray.origin.set(cx - nx * 1e-4, cy - ny * 1e-4, cz - nz * 1e-4);
      ray.direction.set(-nx, -ny, -nz);
      const hit = bvh.raycastFirst(ray, THREE.DoubleSide, 0, far);
      if (hit) out[t] = hit.distance + 1e-4;
    }
    onProgress && onProgress(t1 / topo.nT);
    await new Promise(res => setTimeout(res, 0));
  }
  geo.dispose();
  return { thick: out, bvh };
}
