// ============================================================
// temple.js – Tempel-Innenraum: modulare Raum-Chunks,
// PuzzleManager, 10 Gefahrentypen, Artefakt & Fluchtsequenz
// ============================================================
import * as THREE from 'three';
import { clamp, dist2, G } from './utils.js';

export const IX = 2000; // Innenraum liegt weit außerhalb des Dschungels

// ============================================================
// PuzzleManager – zentraler Zustandsgraph (gelöst/ungelöst)
// ============================================================
export class PuzzleManager {
  constructor() { this.puzzles = new Map(); }
  register(p) { p.state = 'unsolved'; this.puzzles.set(p.id, p); return p; }
  get(id) { return this.puzzles.get(id); }
  solved(id) { return this.puzzles.get(id)?.state === 'solved'; }
}

// ---------- Materialien ----------
const stoneMat = new THREE.MeshLambertMaterial({ color: 0x7a6f5a });
const stoneDark = new THREE.MeshLambertMaterial({ color: 0x5c5344 });
const goldMat = new THREE.MeshLambertMaterial({ color: 0xc9a24a, emissive: 0x2a1c05 });
const glyphMat = new THREE.MeshLambertMaterial({ color: 0x3f3a2e, emissive: 0x111008 });

// ---------- Bau-Helfer (lokale Koordinaten, x wird zu IX+x) ----------
function box(scene, x, y, z, w, h, d, mat = stoneMat, collide = true) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(IX + x, y, z);
  m.castShadow = m.receiveShadow = true;
  scene.add(m);
  if (collide) Temple.walls.push({ x0: IX + x - w / 2, x1: IX + x + w / 2, z0: z - d / 2, z1: z + d / 2, y0: y - h / 2, y1: y + h / 2 });
  return m;
}
function slab(x, z, w, d, y = 0) {
  Temple.floors.push({ x0: IX + x - w / 2, x1: IX + x + w / 2, z0: z - d / 2, z1: z + d / 2, y });
  // sichtbare Bodenplatte (ohne Mesh wäre der Boden schwarz/unsichtbar)
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.5, d), stoneDark);
  m.position.set(IX + x, y - 0.25, z);
  m.receiveShadow = true;
  Temple.scene.add(m);
}
function torchAt(scene, x, z, y = 2.6) {
  const l = new THREE.PointLight(0xff9540, 9, 15, 1.7);
  l.position.set(IX + x, y, z);
  scene.add(l);
  const flame = new THREE.Mesh(new THREE.SphereGeometry(0.13, 6, 5), new THREE.MeshBasicMaterial({ color: 0xffb347 }));
  flame.position.copy(l.position);
  scene.add(flame);
  Temple.torches.push(l);
}
function door(scene, x, z, w = 3.4, h = 4.4, id = 'door') {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.8),
    new THREE.MeshLambertMaterial({ color: 0x4d3f2a }));
  m.position.set(IX + x, h / 2, z);
  scene.add(m);
  const d = { mesh: m, open: false, id, x0: IX + x - w / 2, x1: IX + x + w / 2, z0: z - 0.5, z1: z + 0.5 };
  Temple.doors.push(d);
  return d;
}

// ============================================================
export const Temple = {
  active: false,
  walls: [], floors: [], holes: [], doors: [], torches: [],
  plates: [], arrows: [], pitTiles: [], bridgeTiles: [],
  boulder: null, gasT: 0, escape: null,
  puzzleManager: new PuzzleManager(),
  discs: [], mirrors: [], beamMeshes: [],

  // ----------------------------------------------------------
  init(scene) {
    this.scene = scene;
    const pm = this.puzzleManager;

    // ================= EINGANGSHALLE (z 5..-5) =================
    slab(0, 0, 12, 12);
    box(scene, 0, 2.5, 5.6, 12, 5, 1.2);                       // Südwand (mit Ausgang)
    box(scene, -6.6, 2.5, 0, 1.2, 5, 12); box(scene, 6.6, 2.5, 0, 1.2, 5, 12);
    box(scene, -4.5, 2.5, -5.6, 5, 5, 1.2); box(scene, 4.5, 2.5, -5.6, 5, 5, 1.2); // Nordwand + Öffnung
    torchAt(scene, -5, 3); torchAt(scene, 5, 3);
    // Altar-Checkpoint
    const altar = box(scene, 4, 0.6, 1.5, 1.4, 1.2, 1.4, goldMat, false);
    G.interactables.push({ id: 'altar_entry', pos: new THREE.Vector3(IX + 4, 0, 1.5), r: 2.6, area: 'temple', enabled: true, label: 'Altar: Rasten & Speichern', use: () => G.saveAtCheckpoint('entry') });
    // Ausgang zurück in den Dschungel
    G.interactables.push({ id: 'exitTemple', pos: new THREE.Vector3(IX, 0, 4.6), r: 2.8, area: 'temple', enabled: true, label: 'Tempel verlassen', use: () => { if (this.escape?.active) G.finishGame(true); else G.exitTemple(); } });
    box(scene, 0, 0.02, 5.5, 3.6, 0.05, 1, goldMat, false);   // goldene Schwelle

    // ================= KORRIDOR A: PFEILFALLEN (z -5..-21) =================
    slab(0, -13, 4, 18);
    box(scene, -2.6, 2.5, -13, 1.2, 5, 18); box(scene, 2.6, 2.5, -13, 1.2, 5, 18);
    for (const z of [-9, -13, -17]) torchAt(scene, 0, z);
    for (const [z, side] of [[-9, 1], [-13, -1], [-17, 1]]) {
      const plate = box(scene, 0, 0.06, z, 1.6, 0.12, 1.6, stoneDark, false);
      this.plates.push({ mesh: plate, z, side, cd: 0, type: 'arrow' });
    }

    // ================= FALLGRUBEN-RAUM (z -21..-31) =================
    slab(0, -26, 8, 10);
    box(scene, -4.6, 2.5, -26, 1.2, 5, 10); box(scene, 4.6, 2.5, -26, 1.2, 5, 10);
    box(scene, -2.7, 2.5, -21.6, 3.4, 5, 1.2); box(scene, 2.7, 2.5, -21.6, 3.4, 5, 1.2);
    for (const [x, z] of [[-1.6, -24], [1.6, -27.5]]) {
      const tile = box(scene, x, 0.02, z, 1.9, 0.1, 1.9, glyphMat, false);
      const pit = { x0: IX + x - 0.95, x1: IX + x + 0.95, z0: z - 0.95, z1: z + 0.95, open: false, mesh: tile, anim: 0 };
      this.pitTiles.push(pit);
      this.holes.push(pit);
    }
    torchAt(scene, 0, -26);

    // ================= SCHLUCHT MIT BRECHENDEN PLATTEN (z -31..-45) =================
    box(scene, -4.6, 2.5, -38, 1.2, 5, 14); box(scene, 4.6, 2.5, -38, 1.2, 5, 14);
    box(scene, -2.7, 2.5, -31.6, 3.4, 5, 1.2); box(scene, 2.7, 2.5, -31.6, 3.4, 5, 1.2);
    this.chasm = { x0: IX - 4, x1: IX + 4, z0: -44, z1: -32.5 }; // Abgrund
    for (let i = 0; i < 6; i++) {
      const z = -33.2 - i * 1.95;
      const tile = box(scene, 0, 0, z, 1.75, 0.25, 1.75, stoneDark, false);
      this.bridgeTiles.push({ mesh: tile, z, alive: true, timer: -1, respawn: 0 });
    }
    torchAt(scene, 0, -38);

    // ================= BOULDER-KORRIDOR (z -45..-69) =================
    slab(0, -57, 4, 24);
    box(scene, -2.6, 2.5, -57, 1.2, 5, 24); box(scene, 2.6, 2.5, -57, 1.2, 5, 24);
    box(scene, -2.7, 2.5, -45.4, 3.4, 5, 1); box(scene, 2.7, 2.5, -45.4, 3.4, 5, 1);
    // Ausweich-Nische (Ost)
    box(scene, 3.9, 2.5, -58.5, 2.2, 5, 5, stoneMat, false);   // optische Nische
    this.niche = { x0: IX + 2, x1: IX + 4.4, z0: -61, z1: -56.5 };
    const trig = box(scene, 0, 0.06, -47, 3.8, 0.12, 1.2, glyphMat, false);
    this.boulderTrigger = { mesh: trig, fired: false };
    for (const z of [-52, -62]) torchAt(scene, 0, z);

    // ================= GAS-RÄTSELRAUM (z -69..-85) =================
    slab(0, -77, 12, 16);
    box(scene, -6.6, 2.5, -77, 1.2, 5, 16); box(scene, 6.6, 2.5, -77, 1.2, 5, 16);
    box(scene, -4.2, 2.5, -69.6, 6, 5, 1.2); box(scene, 4.2, 2.5, -69.6, 6, 5, 1.2);
    box(scene, -4.2, 2.5, -85.4, 6, 5, 1.2); box(scene, 4.2, 2.5, -85.4, 6, 5, 1.2);
    this.gasRoom = { x0: IX - 6, x1: IX + 6, z0: -85, z1: -69 };
    this.gasDoor = door(scene, 0, -85, 3.4, 4.4, 'gasDoor');
    // Rätsel 1: Symbol-Drehscheiben (Ziel: GRÜN, GOLD, BLAU)
    const GLYPH_COLORS = [0xc94040, 0x40c96a, 0xc9a24a, 0x4070c9];
    const TARGET = [1, 2, 3];
    this.discs = [];
    [1, 3, 0].forEach((start, i) => {
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.75, 0.25, 20), stoneDark);
      disc.rotation.z = Math.PI / 2;
      disc.position.set(IX - 5.9, 2.2 - i * 0.0, -73 - i * 3);
      scene.add(disc);
      const face = new THREE.Mesh(new THREE.CircleGeometry(0.55, 20),
        new THREE.MeshBasicMaterial({ color: GLYPH_COLORS[start] }));
      face.rotation.y = Math.PI / 2;
      face.position.set(0.14, 0, 0);
      disc.add(face);
      const d = { mesh: disc, face, idx: start, target: TARGET[i] };
      this.discs.push(d);
      G.interactables.push({ id: 'disc' + i, pos: new THREE.Vector3(IX - 5.6, 0, -73 - i * 3), r: 2.4, area: 'temple', enabled: true, label: 'Scheibe drehen', use: () => this.rotateDisc(d, GLYPH_COLORS) });
    });
    // Wand-Malerei zeigt Zielmuster
    const mural = new THREE.Group();
    TARGET.forEach((c, i) => {
      const sq = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.7), new THREE.MeshBasicMaterial({ color: GLYPH_COLORS[c] }));
      sq.position.set(0, -i * 0.9, 0);
      mural.add(sq);
    });
    mural.rotation.y = -Math.PI / 2;
    mural.position.set(IX + 5.95, 2.4, -76);
    scene.add(mural);
    // Hebel zum Prüfen
    const lever1 = this.makeLever(scene, 5.4, -77);
    G.interactables.push({ id: 'lever_gas', pos: new THREE.Vector3(IX + 5.4, 0, -77), r: 2.4, area: 'temple', enabled: true, label: 'Mechanismus prüfen', use: () => this.checkDiscPuzzle() });
    pm.register({ id: 'discs', trySolve: () => this.discs.every(d => d.idx === d.target), onSolve: () => { this.openDoor(this.gasDoor); G.msg('Die Scheiben rasten ein – das Tor öffnet sich!', 'good'); }, onFail: () => this.triggerGas() });
    torchAt(scene, -4, -71); torchAt(scene, 4, -83);
    // Geheimnis: Schriftrolle in der Ecke
    const scroll = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.7, 8),
      new THREE.MeshLambertMaterial({ color: 0xd8c48a, emissive: 0x554411 }));
    scroll.position.set(IX - 5.2, 0.35, -84);
    scene.add(scroll);
    G.interactables.push({ id: 'scroll_t', pos: new THREE.Vector3(IX - 5.2, 0, -84), r: 2.2, area: 'temple', enabled: true, label: 'Schriftrolle lesen', use: () => { G.secrets++; G.msg('Schriftrolle: „Der Wächter fürchtet nur die Klinge, die den Stein geschliffen hat."', 'lore'); scroll.visible = false; G.interactables.find(o => o.id === 'scroll_t').enabled = false; } });

    // Altar nach dem Gas-Raum (Checkpoint „mid")
    slab(0, -88, 6, 4);
    box(scene, -3.6, 2.5, -88, 1.2, 5, 4); box(scene, 3.6, 2.5, -88, 1.2, 5, 4);
    box(scene, 0, 0.6, -88, 1.4, 1.2, 1.4, goldMat, false);
    G.interactables.push({ id: 'altar_mid', pos: new THREE.Vector3(IX, 0, -88), r: 2.6, area: 'temple', enabled: true, label: 'Altar: Rasten & Speichern', use: () => G.saveAtCheckpoint('mid') });

    // ================= SPIEGEL-/LICHT-RÄTSELRAUM (z -90..-106) =================
    slab(0, -98, 12, 16);
    box(scene, -6.6, 2.5, -98, 1.2, 5, 16); box(scene, 6.6, 2.5, -98, 1.2, 5, 16);
    box(scene, -4.2, 2.5, -90.6, 6, 5, 1.2); box(scene, 4.2, 2.5, -90.6, 6, 5, 1.2);
    box(scene, -4.2, 2.5, -106.4, 6, 5, 1.2); box(scene, 4.2, 2.5, -106.4, 6, 5, 1.2);
    this.mirrorDoor = door(scene, 0, -106, 3.4, 4.4, 'mirrorDoor');
    // Lichtquelle an der Westwand, feuert nach Osten (+x)
    const src = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.9, 0.9), goldMat);
    src.position.set(IX - 5.7, 1.4, -98);
    scene.add(src);
    const srcGlow = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 6), new THREE.MeshBasicMaterial({ color: 0xfff2b0 }));
    srcGlow.position.set(IX - 5.3, 1.4, -98);
    scene.add(srcGlow);
    this.beamSource = { x: IX - 5.2, z: -98, dx: 1, dz: 0 };
    // Zwei drehbare Spiegel
    this.mirrors = [];
    for (const [x, z, orient] of [[-1, -98, '\\'], [-1, -103, '/']]) {
      const stand = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.45, 1.4, 8), stoneDark);
      stand.position.set(IX + x, 0.7, z);
      scene.add(stand);
      const glass = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.5, 0.12),
        new THREE.MeshLambertMaterial({ color: 0xcfd8e0, emissive: 0x223344 }));
      glass.position.set(IX + x, 1.9, z);
      glass.rotation.y = orient === '/' ? Math.PI / 4 : -Math.PI / 4;
      scene.add(glass);
      const mir = { glass, x: IX + x, z, orient };
      this.mirrors.push(mir);
      G.interactables.push({ id: 'mirror' + this.mirrors.length, pos: new THREE.Vector3(IX + x, 0, z), r: 2.2, area: 'temple', enabled: true, label: 'Spiegel drehen', use: () => this.rotateMirror(mir) });
    }
    // Rezeptor an der Ostwand
    this.receptor = { x: IX + 5.5, z: -103 };
    const rec = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 1.4, 10), goldMat);
    rec.position.set(IX + 5.9, 1.4, -103);
    rec.rotation.z = Math.PI / 2;
    scene.add(rec);
    this.receptorMesh = rec;
    // Hebel „Schloss erzwingen" (löst Statue aus)
    this.makeLever(scene, 5.4, -92);
    G.interactables.push({ id: 'lever_force', pos: new THREE.Vector3(IX + 5.4, 0, -92), r: 2.4, area: 'temple', enabled: true, label: 'Schloss erzwingen', use: () => this.forceMirrorLock() });
    pm.register({ id: 'mirrors' });
    torchAt(scene, -4, -92); torchAt(scene, 4, -104);
    this.updateBeam();

    // ================= UNTERIRDISCHER FLUSS (z -106..-122) =================
    slab(0, -109, 12, 6);                 // Südufer
    slab(0, -119, 12, 6);                 // Nordufer
    this.floors.push({ x0: IX - 6, x1: IX + 6, z0: -116, z1: -112, y: -2.5 }); // Flussbett
    const riverbed = new THREE.Mesh(new THREE.BoxGeometry(12, 0.5, 4), stoneDark);
    riverbed.position.set(IX, -2.75, -114); riverbed.receiveShadow = true; scene.add(riverbed);
    this.riverRect = { x0: IX - 6, x1: IX + 6, z0: -116, z1: -112, y: -0.8 };
    box(scene, -6.6, 2.5, -114, 1.2, 5, 16); box(scene, 6.6, 2.5, -114, 1.2, 5, 16);
    box(scene, -4.2, 2.5, -122.4, 7.6, 5, 1.2); box(scene, 4.2, 2.5, -122.4, 7.6, 5, 1.2);
    const waterMesh = new THREE.Mesh(new THREE.PlaneGeometry(12, 4),
      new THREE.MeshLambertMaterial({ color: 0x1f4a55, transparent: true, opacity: 0.8, depthWrite: false }));
    waterMesh.rotation.x = -Math.PI / 2;
    waterMesh.position.set(IX, -0.8, -114);
    scene.add(waterMesh);
    torchAt(scene, -5, -110); torchAt(scene, 5, -118);

    // ================= SKELETT-HALLE (z -122..-136) =================
    slab(0, -129, 10, 14);
    box(scene, -5.6, 2.5, -129, 1.2, 5, 14); box(scene, 5.6, 2.5, -129, 1.2, 5, 14);
    box(scene, -3.3, 2.5, -122.4, 4.4, 5, 1.2); box(scene, 3.3, 2.5, -122.4, 4.4, 5, 1.2);
    box(scene, 0, 0.6, -123.5, 1.4, 1.2, 1.4, goldMat, false);
    G.interactables.push({ id: 'altar_preboss', pos: new THREE.Vector3(IX, 0, -123.5), r: 2.6, area: 'temple', enabled: true, label: 'Altar: Rasten & Speichern', use: () => G.saveAtCheckpoint('preboss') });
    for (const z of [-126, -133]) { torchAt(scene, -4, z); torchAt(scene, 4, z); }

    // ================= KLETTERSCHACHT (z -136..-148) =================
    slab(0, -140, 8, 8);
    box(scene, -4.6, 2.5, -140, 1.2, 5, 8);
    box(scene, -2.7, 2.5, -136.6, 3.4, 5, 1.2); box(scene, 2.7, 2.5, -136.6, 3.4, 5, 1.2);
    box(scene, 4.6, 4.5, -140, 1.2, 9, 8);                    // Ostwand (hoch)
    const shaftWall = box(scene, 0, 2, -146.5, 8, 4, 1.2);    // Nordwand unten – zwingt zur Kletterei
    this.shaftWall = { mesh: shaftWall, entry: this.walls[this.walls.length - 1] };
    // Ranken an der Ostwand
    for (const z of [-140, -143]) {
      const vine = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.11, 8, 5), new THREE.MeshLambertMaterial({ color: 0x2f6b22 }));
      vine.position.set(IX + 3.9, 4, z);
      scene.add(vine);
    }
    G.climbVolumes.push({ x: IX + 3.7, z: -141.5, r: 1.2, y0: 0, y1: 4.2 });
    // Ranken an der Nordseite – macht den Schacht auch rückwärts (Richtung Ausgang) kletterbar
    for (const x of [2.2, 3.1]) {
      const vine = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.11, 8, 5), new THREE.MeshLambertMaterial({ color: 0x2f6b22 }));
      vine.position.set(IX + x, 4, -147.4);
      scene.add(vine);
    }
    G.climbVolumes.push({ x: IX + 2.6, z: -147.5, r: 1.3, y0: 0, y1: 4.2 });
    // Absatz oben (y=4) – sichtbar als Steinplatte
    this.floors.push({ x0: IX + 1.2, x1: IX + 4, z0: -148, z1: -140.5, y: 4 });
    const ledge = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.5, 7.5), stoneDark);
    ledge.position.set(IX + 2.6, 3.75, -144.25); ledge.receiveShadow = true; scene.add(ledge);
    box(scene, 2.6, 4.3, -140.2, 2.8, 0.6, 0.9, stoneMat, false); // Kante optisch
    torchAt(scene, -3, -140);

    // ================= VORRAUM + BOSS-KAMMER (z -148..-182) =================
    slab(0, -151, 8, 6);
    box(scene, -4.6, 2.5, -151, 1.2, 5, 6); box(scene, 4.6, 2.5, -151, 1.2, 5, 6);
    // Runde Boss-Kammer (offen – keine Ringwand mehr, Arena frei betretbar/verlassbar)
    const R1 = 13;
    this.floors.push({ x0: IX - R1, x1: IX + R1, z0: -167 - R1, z1: -167 + R1, y: 0, circle: { cx: IX, cz: -167, r: R1 } });
    const bossFloor = new THREE.Mesh(new THREE.CylinderGeometry(R1, R1, 0.5, 24), stoneDark);
    bossFloor.position.set(IX, -0.25, -167); bossFloor.receiveShadow = true; scene.add(bossFloor);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.5;
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.5, 5, 8), stoneDark);
      p.position.set(IX + Math.cos(a) * 10, 2.5, -167 + Math.sin(a) * 10);
      scene.add(p);
    }
    torchAt(scene, -8, -160, 3.4); torchAt(scene, 8, -160, 3.4);
    torchAt(scene, -8, -174, 3.4); torchAt(scene, 8, -174, 3.4);
    // Artefakt-Podest
    const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.2, 1.6, 10), goldMat);
    pedestal.position.set(IX, 0.8, -175);
    scene.add(pedestal);
    this.artifact = new THREE.Mesh(new THREE.OctahedronGeometry(0.5),
      new THREE.MeshLambertMaterial({ color: 0x54f0c0, emissive: 0x0f6b50 }));
    this.artifact.position.set(IX, 2.1, -175);
    scene.add(this.artifact);
    const artLight = new THREE.PointLight(0x54f0c0, 8, 10, 2);
    artLight.position.copy(this.artifact.position);
    scene.add(artLight);
    G.interactables.push({ id: 'artifact', pos: new THREE.Vector3(IX, 0, -175), r: 3, area: 'temple', enabled: false, label: 'Das Artefakt nehmen', use: () => this.takeArtifact() });
    this.artifactInteractable = G.interactables.find(o => o.id === 'artifact');

    // Außenbereich des Innenraums abriegeln
    this.bounds = { x0: IX - 7.5, x1: IX + 7.5, z0: -182, z1: 6.5 };
  },

  makeLever(scene, x, z) {
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.3, 0.5), stoneDark);
    base.position.set(IX + x, 0.15, z);
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.1, 6), goldMat);
    arm.position.set(IX + x, 0.75, z); arm.rotation.z = 0.5;
    scene.add(base, arm);
    return arm;
  },

  // ----------------------------------------------------------
  // Boden-/Wasser-Abfragen für den Spieler-Controller
  // ----------------------------------------------------------
  groundAt(x, z) {
    // Löcher zuerst
    for (const h of this.holes) {
      if (h.open && x > h.x0 && x < h.x1 && z > h.z0 && z < h.z1) return -4;
    }
    // Abgrund (Schlucht) – nur Brückenplatten tragen
    const c = this.chasm;
    if (x > c.x0 && x < c.x1 && z > c.z0 && z < c.z1) {
      for (const t of this.bridgeTiles) {
        if (t.alive && Math.abs(x - (IX)) < 0.95 && Math.abs(z - t.z) < 0.95) return 0.12;
      }
      return -8;
    }
    // Flussbett
    const rv = this.riverRect;
    if (rv && x > rv.x0 && x < rv.x1 && z > rv.z0 && z < rv.z1) return -2.5;
    // Plattformen/Böden (höchster gewinnt)
    let best = null;
    for (const f of this.floors) {
      if (f.circle) {
        if (dist2(x, z, f.circle.cx, f.circle.cz) < f.circle.r) { if (best === null || f.y > best) best = f.y; }
      } else if (x > f.x0 && x < f.x1 && z > f.z0 && z < f.z1) {
        if (best === null || f.y > best) best = f.y;
      }
    }
    return best !== null ? best : 0;
  },
  waterAt(x, z) {
    const rv = this.riverRect;
    if (rv && x > rv.x0 && x < rv.x1 && z > rv.z0 && z < rv.z1)
      return { y: rv.y, type: 'river', push: new THREE.Vector3(1.6, 0, 0) };
    return null;
  },
  resolveWalls(pos, radius) {
    for (const w of this.walls) {
      if (pos.y > w.y1 || pos.y + 1.8 < w.y0) continue;
      const cx = clamp(pos.x, w.x0, w.x1), cz = clamp(pos.z, w.z0, w.z1);
      const dx = pos.x - cx, dz = pos.z - cz, d2 = dx * dx + dz * dz;
      if (d2 < radius * radius) {
        const d = Math.sqrt(d2) || 0.001;
        pos.x = cx + (dx / d) * radius; pos.z = cz + (dz / d) * radius;
      }
    }
    for (const d of this.doors) {
      if (d.open) continue;
      if (pos.x > d.x0 - radius && pos.x < d.x1 + radius && pos.z > d.z0 - radius && pos.z < d.z1 + radius && pos.y < 4.4) {
        pos.z = pos.z < (d.z0 + d.z1) / 2 ? d.z0 - radius : d.z1 + radius;
      }
    }
    pos.x = clamp(pos.x, this.bounds.x0, this.bounds.x1);
    pos.z = clamp(pos.z, this.bounds.z0, this.bounds.z1);
  },

  // ----------------------------------------------------------
  // Rätsel-Logik
  // ----------------------------------------------------------
  rotateDisc(d, colors) {
    d.idx = (d.idx + 1) % 4;
    d.face.material.color.setHex(colors[d.idx]);
    d.mesh.rotation.x += Math.PI / 2;
  },
  checkDiscPuzzle() {
    const p = this.puzzleManager.get('discs');
    if (p.state === 'solved') return;
    if (p.trySolve()) { p.state = 'solved'; p.onSolve(); }
    else { p.onFail(); G.msg('Falsche Kombination – irgendwas zischt …', 'warn'); }
  },
  triggerGas() {
    this.gasT = 7;
    G.msg('GIFTGAS strömt aus den Wandritzen!', 'warn');
  },
  rotateMirror(m) {
    m.orient = m.orient === '/' ? '\\' : '/';
    m.glass.rotation.y = m.orient === '/' ? Math.PI / 4 : -Math.PI / 4;
    this.updateBeam();
  },
  updateBeam() {
    for (const b of this.beamMeshes) this.scene.remove(b);
    this.beamMeshes = [];
    const beamMat = new THREE.MeshBasicMaterial({ color: 0xfff2b0, transparent: true, opacity: 0.85 });
    let x = this.beamSource.x, z = this.beamSource.z, dx = this.beamSource.dx, dz = this.beamSource.dz;
    let pts = [new THREE.Vector3(x, 1.4, z)];
    let solved = false;
    for (let step = 0; step < 30; step++) {
      x += dx; z += dz;
      const mir = this.mirrors.find(m => Math.abs(m.x - x) < 0.5 && Math.abs(m.z - z) < 0.5);
      if (mir) {
        pts.push(new THREE.Vector3(x, 1.4, z));
        this.addBeamSegment(pts, beamMat);
        pts = [new THREE.Vector3(x, 1.4, z)];
        if (mir.orient === '/') { const t = dx; dx = -dz; dz = -t; }
        else { const t = dx; dx = dz; dz = t; }
        continue;
      }
      if (dist2(x, z, this.receptor.x, this.receptor.z) < 0.8) {
        pts.push(new THREE.Vector3(this.receptor.x, 1.4, this.receptor.z));
        this.addBeamSegment(pts, beamMat);
        solved = true;
        break;
      }
      if (Math.abs(x - IX) > 6.2 || z < -106 || z > -90) {
        pts.push(new THREE.Vector3(x, 1.4, z));
        this.addBeamSegment(pts, beamMat);
        break;
      }
    }
    const p = this.puzzleManager.get('mirrors');
    if (solved && p.state !== 'solved') {
      p.state = 'solved';
      this.openDoor(this.mirrorDoor);
      this.receptorMesh.material.emissive.setHex(0x66aa44);
      G.msg('Der Lichtstrahl trifft den Rezeptor – das Tor öffnet sich!', 'good');
    }
  },
  addBeamSegment(pts, mat) {
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      const len = a.distanceTo(b);
      if (len < 0.1) continue;
      const seg = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, len, 5), mat);
      seg.position.copy(a).lerp(b, 0.5);
      seg.lookAt(b);
      seg.rotateX(Math.PI / 2);
      this.scene.add(seg);
      this.beamMeshes.push(seg);
    }
  },
  forceMirrorLock() {
    const p = this.puzzleManager.get('mirrors');
    if (p.state === 'solved') return;
    if (G.entities.statue?.state === 'dormant') G.entities.statue.activate();
    else G.msg('Das Schloss rührt sich nicht.');
  },
  openDoor(d) {
    d.open = true;
    d.targetY = d.mesh.position.y + 4.6;
  },

  // ----------------------------------------------------------
  takeArtifact() {
    this.artifact.visible = false;
    this.artifactInteractable.enabled = false;
    G.milestones.artifact = true;
    this.startEscape();
  },
  startEscape() {
    this.escape = { active: true, t: 90, rubbleT: 0, rubble: [] };
    for (const d of this.doors) this.openDoor(d);
    // Schacht-Nordwand stürzt ein: Trümmer geben den Rückweg frei (kein Klettern nötig)
    if (this.shaftWall) {
      this.shaftWall.mesh.scale.y = 0.12;
      this.shaftWall.mesh.position.y = 0.24;
      this.shaftWall.entry.y1 = -1; // Kollision deaktivieren – drüberlaufen möglich
    }
    G.msg('DER TEMPEL BEGINNT EINZUSTÜRZEN – LAUF ZUM AUSGANG!', 'warn');
    G.shake = 0.8;
  },

  // ----------------------------------------------------------
  update(dt, player) {
    const p = player;
    const wx = p.pos.x, wz = p.pos.z;

    // Türen öffnen (Animation)
    for (const d of this.doors) {
      if (d.open && d.mesh.position.y < (d.targetY || 100)) d.mesh.position.y += dt * 3.2;
    }
    // Fackel-Flackern
    for (let i = 0; i < this.torches.length; i++) {
      this.torches[i].intensity = 8 + Math.sin(G.time * 12 + i * 2.3) * 2 + Math.random() * 1.5;
    }
    // Artefakt rotiert
    if (this.artifact.visible) { this.artifact.rotation.y += dt * 1.5; this.artifact.position.y = 2.1 + Math.sin(G.time * 2) * 0.12; }

    // ---------- Boss-Aktivierung & Artefakt-Freigabe ----------
    if (G.entities?.boss) {
      if (G.entities.boss.state === 'dormant' && wz < -154) G.entities.boss.activate();
      if (G.entities.boss.dead) this.artifactInteractable.enabled = true;
    }

    // ---------- Pfeilfallen ----------
    for (const pl of this.plates) {
      pl.cd -= dt;
      const stepped = Math.abs(wx - IX) < 1.5 && Math.abs(wz - pl.z) < 1.2 && pl.cd <= 0;
      pl.mesh.position.y = stepped ? 0.02 : 0.06;
      if (stepped) {
        pl.cd = 2.5;
        pl.delay = 0.22;
        pl.pending = true;
      }
      if (pl.pending) {
        pl.delay -= dt;
        if (pl.delay <= 0) {
          pl.pending = false;
          const fromX = IX + pl.side * 2.2;
          const arrow = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.9, 5),
            new THREE.MeshLambertMaterial({ color: 0x9a7a4a }));
          arrow.rotation.z = Math.PI / 2;
          arrow.position.set(fromX, 1.1, pl.z);
          this.scene.add(arrow);
          this.arrows.push({ mesh: arrow, vx: -pl.side * 17, hit: false });
        }
      }
    }
    for (let i = this.arrows.length - 1; i >= 0; i--) {
      const a = this.arrows[i];
      a.mesh.position.x += a.vx * dt;
      if (!a.hit && Math.abs(a.mesh.position.z - wz) < 0.55 && Math.abs(a.mesh.position.x - wx) < 0.55 && p.pos.y < 2.4) {
        a.hit = true;
        p.damage(15, 'Pfeilfalle');
      }
      if (Math.abs(a.mesh.position.x - IX) > 2.6) { this.scene.remove(a.mesh); this.arrows.splice(i, 1); }
    }

    // ---------- Fallgruben ----------
    for (const pit of this.pitTiles) {
      if (!pit.open && wx > pit.x0 && wx < pit.x1 && wz > pit.z0 && wz < pit.z1) {
        pit.open = true; pit.anim = 0.4;
        G.msg('Der Boden bricht weg!', 'warn');
      }
      if (pit.anim > 0) {
        pit.anim -= dt;
        pit.mesh.position.y -= dt * 4;
        pit.mesh.rotation.x += dt * 2;
        if (pit.anim <= 0) pit.mesh.visible = false;
      }
    }
    if (p.pos.y < -3 && wz > -32 && wz < -20) {
      p.damage(22, 'Fallgrube');
      p.pos.set(IX, 0, -22.5); p.vel.set(0, 0, 0);
    }

    // ---------- Brechende Brückenplatten ----------
    for (const t of this.bridgeTiles) {
      if (t.alive && Math.abs(wx - IX) < 0.95 && Math.abs(wz - t.z) < 0.95 && p.pos.y < 0.6) {
        if (t.timer < 0) t.timer = 1.0;
      }
      if (t.timer >= 0 && t.alive) {
        t.timer -= dt;
        t.mesh.position.x = IX + Math.sin(G.time * 40) * 0.04 * (1 - t.timer);
        if (t.timer <= 0) {
          t.alive = false; t.respawn = 6;
          t.mesh.visible = false;
        }
      }
      if (!t.alive) {
        t.respawn -= dt;
        if (t.respawn <= 0) { t.alive = true; t.timer = -1; t.mesh.visible = true; t.mesh.position.set(IX, 0, t.z); }
      }
    }
    if (p.pos.y < -6 && wz < -31 && wz > -46) {
      p.damage(25, 'Sturz in die Schlucht');
      p.pos.set(IX, 0, -30); p.vel.set(0, 0, 0);
    }

    // ---------- Rollender Felsblock ----------
    if (this.boulderTrigger && !this.boulderTrigger.fired &&
        Math.abs(wx - IX) < 2 && Math.abs(wz - (-47)) < 1) {
      this.boulderTrigger.fired = true;
      const b = new THREE.Mesh(new THREE.SphereGeometry(1.7, 12, 10), stoneDark);
      b.position.set(IX, 1.7, -45.5);
      this.scene.add(b);
      this.boulder = { mesh: b, vz: -6.6 };
      G.msg('Ein RIESIGER FELSBLOCK rollt auf dich zu – lauf!', 'warn');
      G.shake = 0.7;
    }
    if (this.boulder) {
      const b = this.boulder;
      b.mesh.position.z += b.vz * dt;
      b.mesh.rotation.x += b.vz * dt / 1.7;
      G.shake = Math.max(G.shake, 0.15);
      // Nische schützt
      const inNiche = wx > this.niche.x0 && wx < this.niche.x1 && wz > this.niche.z0 && wz < this.niche.z1;
      if (!inNiche && dist2(wx, wz, b.mesh.position.x, b.mesh.position.z) < 2.2 && Math.abs(p.pos.y - 0) < 2.5) {
        p.damage(35, 'Felsblock');
        p.pos.x = IX + (wx > IX ? 1 : -1) * 2.5;
      }
      if (b.mesh.position.z < -69) { this.scene.remove(b.mesh); this.boulder = null; }
    }

    // ---------- Giftgas ----------
    if (this.gasT > 0) {
      this.gasT -= dt;
      this.dom.gasTint.style.opacity = 1;
      if (wx > this.gasRoom.x0 && wx < this.gasRoom.x1 && wz > this.gasRoom.z0 && wz < this.gasRoom.z1) {
        p.addPoison(4, 5);
        p.damage(2.5 * dt, 'Giftgas');
      }
      if (this.gasT <= 0) this.dom.gasTint.style.opacity = 0;
    }

    // ---------- Fluchtsequenz ----------
    if (this.escape?.active) {
      const e = this.escape;
      e.t -= dt;
      G.shake = Math.max(G.shake, 0.12 + Math.sin(G.time * 3) * 0.05);
      e.rubbleT -= dt;
      if (e.rubbleT <= 0) {
        e.rubbleT = 1.25;
        const rx = IX + (Math.random() - 0.5) * 4, rz = -Math.random() * 160;
        const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(0.8 + Math.random() * 0.5), stoneDark);
        rock.position.set(rx, 5.5, rz);
        this.scene.add(rock);
        e.rubble.push({ mesh: rock, vy: 0 });
      }
      for (let i = e.rubble.length - 1; i >= 0; i--) {
        const r = e.rubble[i];
        r.vy -= 20 * dt; r.mesh.position.y += r.vy * dt;
        const gh = this.groundAt(r.mesh.position.x, r.mesh.position.z);
        if (r.mesh.position.y <= gh + 0.5) {
          if (dist2(r.mesh.position.x, r.mesh.position.z, wx, wz) < 1.6 && !r.hit) {
            p.damage(30, 'Trümmer'); r.hit = true;
          }
          this.scene.remove(r.mesh);
          e.rubble.splice(i, 1);
        }
      }
      if (e.t <= 0) { p.die('Der Tempel stürzte ein'); }
    }
  },
};
