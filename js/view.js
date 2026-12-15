// Scena three.js: griglia sotto il modello, modello coi suoi colori, bordi aperti in rosso (a richiesta).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export class View {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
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
    const fill = new THREE.DirectionalLight(0xffffff, 0.5);
    fill.position.set(1, 0.6, -0.4);
    this.camera.add(fill);
    this.scene.add(this.camera);

    this.grid = new THREE.Group();
    this.model = new THREE.Group();
    this.scene.add(this.grid, this.model);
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
    this.grid.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: '#33333c' })));
    this.dirty = true;
  }

  /** Modello: pos (mm, gia' sul piano), colore RGB per triangolo, bordi aperti. */
  setModel(pos, triRGB, openSeg) {
    for (const o of this.model.children) { o.geometry.dispose(); o.material.dispose(); }
    this.model.clear();
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const col = new Uint8Array(pos.length);
    const nT = pos.length / 9;
    for (let t = 0; t < nT; t++) for (let k = 0; k < 3; k++) { const o = t * 9 + k * 3; col[o] = triRGB[t * 3]; col[o + 1] = triRGB[t * 3 + 1]; col[o + 2] = triRGB[t * 3 + 2]; }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3, true));
    geo.computeVertexNormals();
    this.model.add(new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 })));
    // l'interno, visibile dai buchi, in rosso scuro
    this.model.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: '#6b2a2a', side: THREE.BackSide })));
    const eg = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(openSeg, 3));
    this.edges = new THREE.LineSegments(eg, new THREE.LineBasicMaterial({ color: '#ff3b3b', depthTest: false, transparent: true }));
    this.edges.renderOrder = 10;
    this.edges.visible = false;
    this.model.add(this.edges);
    this.dirty = true;
  }

  showEdges(on) { if (this.edges) this.edges.visible = on; this.dirty = true; }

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
