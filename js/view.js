// Scena three.js: griglia, oggetti coi loro colori (ognuno spostabile), selezione, bordi aperti in rosso (a richiesta).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const THEMES = {
  dark: { bg: '#17171b', grid: '#33333c' },
  light: { bg: '#e8e8ed', grid: '#c4c4cd' },
};
const SEL = new THREE.Color('#e8c27a');

export class View {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    this.scene = new THREE.Scene();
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
    const fill = new THREE.DirectionalLight(0xffffff, 0.5);
    fill.position.set(1, 0.6, -0.4);
    this.camera.add(fill);
    this.scene.add(this.camera);

    this.grid = new THREE.Group();
    this.model = new THREE.Group();
    this.scene.add(this.grid, this.model);
    this.objects = [];
    this.selected = -1;
    this.theme = 'dark';
    this.setTheme('dark');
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

  setTheme(name) {
    this.theme = name;
    this.scene.background = new THREE.Color(THEMES[name].bg);
    for (const o of this.grid.children) o.material.color.set(THEMES[name].grid);
    this.dirty = true;
  }

  /** Griglia di W x D mm centrata nell'origine, a quadretti di 10 mm (50 se e' grande). */
  setGrid(W, D) {
    for (const o of this.grid.children) { o.geometry.dispose(); o.material.dispose(); }
    this.grid.clear();
    const step = Math.max(W, D) > 600 ? 50 : 10;
    W = Math.ceil(W / step / 2) * step * 2; D = Math.ceil(D / step / 2) * step * 2;
    const pts = [];
    for (let x = -W / 2; x <= W / 2 + 1e-6; x += step) pts.push(x, -D / 2, 0, x, D / 2, 0);
    for (let y = -D / 2; y <= D / 2 + 1e-6; y += step) pts.push(-W / 2, y, 0, W / 2, y, 0);
    const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    this.grid.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: THEMES[this.theme].grid })));
    this.dirty = true;
  }

  /** Oggetti: [{ pos (mm), rgb (Uint8Array per triangolo), openSeg }]. Ognuno in un gruppo che si puo' spostare. */
  setObjects(list) {
    this.model.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
    this.model.clear();
    this.selected = -1;
    this.objects = list.map(({ pos, rgb, openSeg }) => {
      const group = new THREE.Group();
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const col = new Uint8Array(pos.length);
      const nT = pos.length / 9;
      for (let t = 0; t < nT; t++) for (let k = 0; k < 3; k++) { const o = t * 9 + k * 3; col[o] = rgb[t * 3]; col[o + 1] = rgb[t * 3 + 1]; col[o + 2] = rgb[t * 3 + 2]; }
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3, true));
      geo.computeVertexNormals();
      geo.computeBoundingBox();
      geo.computeBoundingSphere();
      const front = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
      // l'interno, visibile dai buchi, in rosso scuro
      const back = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: '#6b2a2a', side: THREE.BackSide }));
      const eg = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(openSeg, 3));
      const edges = new THREE.LineSegments(eg, new THREE.LineBasicMaterial({ color: '#ff3b3b', depthTest: false, transparent: true }));
      edges.renderOrder = 10;
      edges.visible = false;
      const box = new THREE.Box3Helper(geo.boundingBox, SEL);
      box.visible = false;
      group.add(front, back, edges, box);
      this.model.add(group);
      return { group, front, edges, box };
    });
    this.dirty = true;
  }

  /** Seleziona l'oggetto i (-1 = nessuno): leggera luce dorata e riquadro. */
  select(i) {
    this.objects.forEach((o, k) => {
      o.box.visible = k === i;
      o.front.material.emissive.copy(k === i ? SEL : new THREE.Color(0)).multiplyScalar(0.07);
    });
    this.selected = i;
    this.dirty = true;
  }

  /** Bordi aperti visibili: dell'oggetto i, o di tutti con i = -1. */
  showEdges(on, i = -1) {
    this.objects.forEach((o, k) => { o.edges.visible = on && (i < 0 || k === i); });
    this.dirty = true;
  }

  /** Oggetto sotto il puntatore (solo fra quelli indicati, se only >= 0): { index, point } o null. */
  pick(clientX, clientY, only = -1) {
    const rect = this.canvas.getBoundingClientRect();
    const p = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    const rc = new THREE.Raycaster();
    rc.setFromCamera(p, this.camera);
    const meshes = only >= 0 ? [this.objects[only].front] : this.objects.map(o => o.front);
    const h = rc.intersectObjects(meshes, false)[0];
    if (!h) return null;
    return { index: this.objects.findIndex(o => o.front === h.object), point: h.point };
  }

  /** Punto del piano orizzontale z = quota sotto il puntatore. */
  planePoint(clientX, clientY, z) {
    const rect = this.canvas.getBoundingClientRect();
    const p = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    const rc = new THREE.Raycaster();
    rc.setFromCamera(p, this.camera);
    return rc.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -z), new THREE.Vector3());
  }

  moveTo(i, x, y) { this.objects[i].group.position.set(x, y, 0); this.dirty = true; }

  /** Ingombro di tutti gli oggetti nelle posizioni attuali. */
  bounds() {
    const b = new THREE.Box3();
    for (const o of this.objects) b.union(o.front.geometry.boundingBox.clone().translate(o.group.position));
    return b;
  }

  /** Inquadra il box [min, max] da una direzione. */
  frame(min, max, dir = [0.55, -0.9, 0.65]) {
    const c = new THREE.Vector3((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2);
    const r = Math.max(10, new THREE.Vector3(max[0] - min[0], max[1] - min[1], max[2] - min[2]).length() / 2);
    const d = r / Math.sin(THREE.MathUtils.degToRad(this.camera.fov / 2)) * 1.05;
    this.controls.target.copy(c);
    this.camera.position.copy(c).addScaledVector(new THREE.Vector3(...dir).normalize(), d);
    this.camera.near = d / 100; this.camera.far = d * 100;
    this.camera.updateProjectionMatrix();
    this.controls.update();
    this.dirty = true;
  }
}
