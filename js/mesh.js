// Mesh chiusa o aperta: conta gli spigoli usati da un solo triangolo (bordi dei buchi).
// I vertici si saldano per posizione (1 micron) e per parte: parti diverse che si toccano restano staccate.

/** Restituisce { open: numero di bordi aperti, seg: Float32Array dei bordi (6 numeri ciascuno) }. */
export function openEdges(pos, triSlot) {
  const nT = pos.length / 9, nV = pos.length / 3;
  let size = 1; while (size < nV * 2) size <<= 1;
  const mask = size - 1;
  const table = new Int32Array(size).fill(-1);
  const keys = new Int32Array(nV * 4);
  const ids = new Int32Array(nV);
  const first = new Int32Array(nV);
  let next = 0;
  for (let v = 0; v < nV; v++) {
    const x = Math.round(pos[v * 3] * 1000), y = Math.round(pos[v * 3 + 1] * 1000), z = Math.round(pos[v * 3 + 2] * 1000);
    const sl = triSlot ? triSlot[(v / 3) | 0] : 0;
    let h = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791) ^ Math.imul(sl, 2654435761)) & mask;
    for (;;) {
      const e = table[h];
      if (e === -1) { table[h] = next; keys[next * 4] = x; keys[next * 4 + 1] = y; keys[next * 4 + 2] = z; keys[next * 4 + 3] = sl; first[next] = v; ids[v] = next++; break; }
      if (keys[e * 4] === x && keys[e * 4 + 1] === y && keys[e * 4 + 2] === z && keys[e * 4 + 3] === sl) { ids[v] = e; break; }
      h = (h + 1) & mask;
    }
  }
  // spigoli come numeri (minore * nV + maggiore), ordinati: quelli presenti una volta sola sono bordi aperti
  const edges = new Float64Array(nT * 3);
  let n = 0;
  for (let t = 0; t < nT; t++) {
    const a = ids[t * 3], b = ids[t * 3 + 1], c = ids[t * 3 + 2];
    if (a === b || b === c || a === c) continue; // triangolo collassato
    for (const [p, q] of [[a, b], [b, c], [c, a]]) edges[n++] = p < q ? p * next + q : q * next + p;
  }
  const sorted = edges.subarray(0, n).sort();
  const open = [];
  for (let i = 0; i < n;) {
    let j = i + 1;
    while (j < n && sorted[j] === sorted[i]) j++;
    if (j - i === 1) open.push(sorted[i]);
    i = j;
  }
  const seg = new Float32Array(open.length * 6);
  open.forEach((e, i) => {
    const lo = Math.floor(e / next), hi = e - lo * next;
    seg.set(pos.subarray(first[lo] * 3, first[lo] * 3 + 3), i * 6);
    seg.set(pos.subarray(first[hi] * 3, first[hi] * 3 + 3), i * 6 + 3);
  });
  return { open: open.length, seg };
}
