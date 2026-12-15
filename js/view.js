// Scena three.js: piatto con volume di stampa, modello (geometria originale + matrice di posa), bordi difettosi, taglio in Z.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { acceleratedRaycast } from '../lib/three-mesh-bvh.js';

const BASE = new THREE.Color('#c9c6bf');
const RED = new THREE.Color('#e5484d'), ORANGE = new THREE.Color('#f2a33a'), GREEN = new THREE.Color('#4fb477'), BED = new THREE.Color('#3b82f6');

export class View {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    this.renderer.localClippingEnabled = true;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#17171b');
    this.camera = new THREE.PerspectiveCamera(40, 1, 0.5, 20000);
    this.camera.up.set(0, 0, 1);
    this.camera.position.set(250, -350, 260);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.addEventListener('change', () => this.dirty = true);

    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x404048, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(-0.6, -1, 1.4);
    this.camera.add(sun); // la luce segue la camera: si vede bene da ogni lato
    this.scene.add(this.camera);
    const fill = new THREE.DirectionalLight(0xffffff, 0.5);
    fill.position.set(1, 0.6, -0.4);
    this.camera.add(fill);

    this.bed = new THREE.Group();
    this.scene.add(this.bed);
    this.model = new THREE.Group(); // matrice di posa: rotazione, scala, spostamento sul piatto
    this.model.matrixAutoUpdate = false;
    this.scene.add(this.model);

    this.clip = new THREE.Plane(new THREE.Vector3(0, 0, -1), 1e6);
    this.dirty = true;
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
    this.resize();
    const loop = () => {
      requestAnimationFrame(loop);
      this.controls.update();
      if (this.dirty) { this.dirty = false; this.renderer.render(this.scene, this.camera); }
    };
    loop();
  }

  resize() {
    const el = this.canvas.parentElement;
    const w = el.clientWidth, h = el.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.dirty = true;
  }

  /** Piatto W x D centrato nell'origine e volume alto H; fits = false lo colora di rosso. */
  setBed(W, D, H, fits = true) {
    this.bed.clear();
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(W, D), new THREE.MeshStandardMaterial({ color: '#2a2a31', roughness: 0.9 }));
    plate.position.z = -0.05;
    this.bed.add(plate);
    const step = W > 200 ? 20 : 10;
    const pts = [];
    for (let x = 0; x <= W / 2; x += step) for (const sx of x ? [-1, 1] : [1]) pts.push(sx * x, -D / 2, 0, sx * x, D / 2, 0);
    for (let y = 0; y <= D / 2; y += step) for (const sy of y ? [-1, 1] : [1]) pts.push(-W / 2, sy * y, 0, W / 2, sy * y, 0);
    const grid = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pts, 3)), new THREE.LineBasicMaterial({ color: '#3d3d47' }));
    this.bed.add(grid);
    const box = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(W, D, H)), new THREE.LineBasicMaterial({ color: fits ? '#55556a' : '#e5484d', transparent: true, opacity: fits ? 0.7 : 1 }));
    box.position.z = H / 2;
    this.bed.add(box);
    this.bedSize = [W, D, H];
    this.dirty = true;
  }

  /** Nuovo modello: pos (mm, originale), colori per triangolo (Uint8Array RGB). */
  setModel(pos, triRGB) {
    this.model.clear();
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const col = new Uint8Array(pos.length);
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3, true));
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    geo.computeBoundingBox();
    this.geo = geo;
    const front = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0, side: THREE.FrontSide, clippingPlanes: [this.clip], polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
    front.raycast = acceleratedRaycast;
    // l'interno (visibile tagliando o dai buchi) in rosso scuro
    const back = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: '#6b2a2a', side: THREE.BackSide, clippingPlanes: [this.clip] }));
    this.mesh = front;
    this.model.add(front, back);
    this.wire = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: '#000', transparent: true, opacity: 0.25, clippingPlanes: [this.clip] }));
    this.wire.visible = false;
    this.model.add(this.wire);
    this.edges = new THREE.Group();
    this.model.add(this.edges);
    if (triRGB) this.setColors(triRGB);
    this.dirty = true;
  }

  setWireframe(on) {
    if (on && this.geo && !this.wire.userData.built) {
      this.wire.geometry.dispose();
      this.wire.geometry = new THREE.WireframeGeometry(this.geo);
      this.wire.userData.built = true;
    }
    this.wire.visible = on;
    this.dirty = true;
  }

  /** Spigoli difettosi: [{ seg: Float32Array, color }] nelle coordinate originali. */
  setEdges(list) {
    this.edges.clear();
    for (const { seg, color } of list) {
      if (!seg.length) continue;
      const g = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(seg, 3));
      const m = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true }));
      m.renderOrder = 10;
      this.edges.add(m);
    }
    this.dirty = true;
  }
  showEdges(on) { this.edges.visible = on; this.dirty = true; }

  /** Colore per triangolo: Uint8Array nT*3. */
  setColors(triRGB) {
    const col = this.geo.attributes.color.array;
    const nT = triRGB.length / 3;
    for (let t = 0; t < nT; t++) {
      const r = triRGB[t * 3], g = triRGB[t * 3 + 1], b = triRGB[t * 3 + 2];
      for (let k = 0; k < 3; k++) { const o = t * 9 + k * 3; col[o] = r; col[o + 1] = g; col[o + 2] = b; }
    }
    this.geo.attributes.color.needsUpdate = true;
    this.dirty = true;
  }

  setPose(matrix) {
    this.model.matrix.copy(matrix);
    this.model.matrixWorldNeedsUpdate = true;
    this.dirty = true;
  }

  /** Taglio: si vede solo cio' che sta sotto la quota z (Infinity = niente taglio). */
  setClip(z) { this.clip.constant = z; this.dirty = true; }

  /** Inquadra il box [min, max] da una direzione. */
  frame(min, max, dir = [0.55, -0.9, 0.65]) {
    const c = new THREE.Vector3((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2);
    const r = Math.max(10, new THREE.Vector3(max[0] - min[0], max[1] - min[1], max[2] - min[2]).length() / 2);
    const d = r / Math.sin(THREE.MathUtils.degToRad(this.camera.fov / 2)) * 1.05;
    const v = new THREE.Vector3(...dir).normalize();
    this.controls.target.copy(c);
    this.camera.position.copy(c).addScaledVector(v, d);
    this.camera.near = d / 100; this.camera.far = d * 100;
    this.camera.updateProjectionMatrix();
    this.controls.update();
    this.dirty = true;
  }

  /** Triangolo sotto il puntatore: { faceIndex, normal (mondo) } o null. */
  pick(clientX, clientY) {
    if (!this.mesh) return null;
    const rect = this.canvas.getBoundingClientRect();
    const p = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    const rc = new THREE.Raycaster();
    rc.firstHitOnly = this.clip.constant > 1e5; // col taglio servono tutti i punti, il primo puo' essere tagliato
    rc.setFromCamera(p, this.camera);
    const hits = rc.intersectObject(this.mesh, false).filter(h => this.clip.distanceToPoint(h.point) >= 0);
    if (!hits.length) return null;
    const h = hits[0];
    const n = h.face.normal.clone().transformDirection(this.model.matrixWorld);
    return { faceIndex: h.faceIndex, normal: n, point: h.point };
  }

  snapshot() { this.renderer.render(this.scene, this.camera); return this.canvas.toDataURL('image/png'); }
}

export const COLORS = { BASE, RED, ORANGE, GREEN, BED };
