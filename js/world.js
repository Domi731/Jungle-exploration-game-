// ============================================================
// world.js – Dschungel: Terrain, Vegetation, Wasser, Wetter,
// Ressourcen, Lagerfeuer, Absturzstelle, Umweltgefahren
// ============================================================
import * as THREE from 'three';
import { Noise2, mulberry32, clamp, lerp, smoothstep, dist2, canvasTexture, G } from './utils.js';

const R = mulberry32(20260816);
const noise = new Noise2(7);

// ---------- Layout-Konstanten ----------
export const TEMPLE_EXT = { x: 0, z: -150, plateauY: 5 };   // Tempel-Außenbau (Dschungel)
export const TEMPLE_DOOR = new THREE.Vector3(0, TEMPLE_EXT.plateauY, -142);
const START = { x: 0, z: 122 };
export const FORD_X = 35;                                    // Furt-Stelle im Fluss
const riverZ = x => Math.sin(x * 0.018) * 9 + 20;            // Flussverlauf (Mittelachse)
const SWAMP = { x0: -95, x1: -28, z0: 42, z1: 88 };
const QUICKSAND = [{ x: 18, z: 64, r: 4.5 }, { x: -8, z: 50, r: 4 }];
const RIDGE = { z0: -95, z1: -75, passHalf: 9 };             // Klippenkamm mit Pass

// Fällbarer Baum am Westufer – wird zur Baumstamm-Brücke über der Furt
const FELL = { x: -30, z: 29, len: 27 };
const bridge = { state: 'stand', walkable: false, x: FORD_X, z0: 0, z1: 0, y: 1.45 };

// ---------- Geführter Pfad: Absturzstelle → Furt → Pass → Tempeltor ----------
export const TRAIL = [
  [0, 118], [22, 88], [32, 52], [35, 18], [22, -16], [4, -50], [0, -92], [0, -140],
];
// Abstand eines Punkts zum Pfad (Segment-Distanz)
export function pathDist(x, z) {
  let best = Infinity;
  for (let i = 0; i < TRAIL.length - 1; i++) {
    const [ax, az] = TRAIL[i], [bx, bz] = TRAIL[i + 1];
    const dx = bx - ax, dz = bz - az;
    const len2 = dx * dx + dz * dz;
    let t = len2 > 0 ? ((x - ax) * dx + (z - az) * dz) / len2 : 0;
    t = clamp(t, 0, 1);
    const d = dist2(x, z, ax + dx * t, az + dz * t);
    if (d < best) best = d;
  }
  return best;
}
export function nearestTrailPoint(x, z) {
  let best = { d: Infinity, x: 0, z: 0 };
  for (let i = 0; i < TRAIL.length - 1; i++) {
    const [ax, az] = TRAIL[i], [bx, bz] = TRAIL[i + 1];
    const dx = bx - ax, dz = bz - az;
    const len2 = dx * dx + dz * dz;
    let t = len2 > 0 ? ((x - ax) * dx + (z - az) * dz) / len2 : 0;
    t = clamp(t, 0, 1);
    const px = ax + dx * t, pz = az + dz * t;
    const d = dist2(x, z, px, pz);
    if (d < best.d) best = { d, x: px, z: pz };
  }
  return best;
}
// Gleichmäßig verteilte Punkte entlang des Pfads (für Decals/Marker)
export function trailSamples(step = 3) {
  const out = [];
  for (let i = 0; i < TRAIL.length - 1; i++) {
    const [ax, az] = TRAIL[i], [bx, bz] = TRAIL[i + 1];
    const len = Math.hypot(bx - ax, bz - az);
    const n = Math.max(1, Math.floor(len / step));
    for (let j = 0; j < n; j++) {
      const t = j / n;
      out.push({ x: lerp(ax, bx, t), z: lerp(az, bz, t), ang: Math.atan2(bx - ax, bz - az) });
    }
  }
  return out;
}

function inSwamp(x, z) {
  return smoothFactor(x, SWAMP.x0, SWAMP.x1) * smoothFactor(z, SWAMP.z0, SWAMP.z1);
  function smoothFactor(v, a, b) { return smoothstep(a, a + 10, v) * (1 - smoothstep(b - 10, b, v)); }
}

// ============================================================
// Terrainhöhen-Funktion (analytisch, für Mesh & Kollision)
// ============================================================
function heightAt(x, z) {
  let h = noise.fbm(x * 0.016, z * 0.016, 4) * 7 - 1.2;
  h += noise.fbm(x * 0.07, z * 0.07, 2) * 0.7;

  // Startlichtung einebnen
  const d0 = dist2(x, z, START.x, START.z);
  h = lerp(h, 0.7, smoothstep(22, 8, d0));

  // Tempel-Plateau im Norden
  const dt = dist2(x, z, TEMPLE_EXT.x, TEMPLE_EXT.z);
  h = lerp(h, TEMPLE_EXT.plateauY, smoothstep(48, 24, dt));

  // Klippenkamm (Gefahr 8) mit Pass in der Mitte
  if (z > RIDGE.z0 - 14 && z < RIDGE.z1 + 14) {
    const bell = smoothstep(RIDGE.z0 - 12, RIDGE.z0 + 4, z) * (1 - smoothstep(RIDGE.z1 - 4, RIDGE.z1 + 12, z));
    let ridgeH = 7 * bell;
    ridgeH *= smoothstep(RIDGE.passHalf, RIDGE.passHalf + 7, Math.abs(x)); // Pass bleibt flach
    h += ridgeH;
  }

  // Sumpfgebiet einebnen (Gefahr 2)
  const sw = inSwamp(x, z);
  if (sw > 0) h = lerp(h, -0.45, sw);

  // Treibsand-Löcher (Gefahr 5)
  for (const q of QUICKSAND) {
    const d = dist2(x, z, q.x, q.z);
    if (d < q.r + 3) h = lerp(h, 0.12, smoothstep(q.r + 3, q.r * 0.5, d));
  }

  // Flussbett schnitzen (Gefahr 1)
  const dR = Math.abs(z - riverZ(x));
  if (dR < 16) {
    let bottom = -2.8;
    bottom = lerp(bottom, -1.15, smoothstep(7, 2.5, Math.abs(x - FORD_X))); // Furt: flacher
    const t = smoothstep(16, 5, dR);
    h = lerp(h, Math.min(h, bottom), t);
  }
  // Furt: Ufer absenken, damit der Stamm sichtbar als Brücke aufliegt
  const dF = Math.abs(x - FORD_X);
  if (dF < 8 && h > 0.9) {
    const k = smoothstep(8, 2.5, dF) * smoothstep(38, 4, Math.abs(z - riverZ(x)));
    h = lerp(h, 0.9, k * 0.9);
  }
  // Baumstamm-Brücke über der Furt (nach Fällung begehbar)
  if (bridge.walkable && Math.abs(x - FORD_X) < 0.85 && z > bridge.z0 && z < bridge.z1)
    h = Math.max(h, bridge.y);
  return h;
}

// ---------- Wasserabfrage ----------
function waterAt(x, z) {
  for (const q of QUICKSAND) {
    if (dist2(x, z, q.x, q.z) < q.r) return { y: 0.25, type: 'quicksand' };
  }
  const dR = Math.abs(z - riverZ(x));
  if (dR < 11 && heightAt(x, z) < -0.55) return { y: -0.55, type: 'river', push: new THREE.Vector3(2.1, 0, 0) };
  if (inSwamp(x, z) > 0.4 && heightAt(x, z) < -0.05) return { y: -0.08, type: 'swamp' };
  return null;
}

// ============================================================
export const World = {
  heightAt, waterAt,
  weather: { state: 'clear', t: 90, rainMix: 0 },
  resources: [], campfires: [], branches: [],
  swarm: null, snakeZones: [], colliders: [],
  splashes: [], fell: null, bridge,

  // ----------------------------------------------------------
  init(scene) {
    this.scene = scene;
    this.buildTerrain(scene);
    this.buildWater(scene);
    this.buildTrail(scene);
    this.buildVegetation(scene);
    this.buildBarrierFoliage(scene);
    this.buildGodRays(scene);
    this.buildGroundMist(scene);
    this.buildFireflies(scene);
    this.buildWeatherFx(scene);
    this.buildCrashSite(scene);
    this.buildTempleExterior(scene);
    this.buildCampfires(scene);
    this.buildResources(scene);
    this.buildSwarm(scene);
    this.buildSnakeZones();
    this.buildClimbVine(scene);
    this.buildSecretScrolls(scene);
    this.buildFellTree(scene);
  },

  // ---------- Terrain-Mesh mit Vertexfarben ----------
  buildTerrain(scene) {
    const SIZE = 430, SEG = 210;
    const geo = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const cGrass = new THREE.Color(0x3e7a2e), cGrass2 = new THREE.Color(0x567f2c),
          cSand = new THREE.Color(0x9a8a5c), cMud = new THREE.Color(0x3d4a2a),
          cRock = new THREE.Color(0x6f6f68), c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const h = heightAt(x, z);
      pos.setY(i, h);
      const sw = inSwamp(x, z);
      if (h < -0.7) c.copy(cSand);
      else if (sw > 0.4) c.copy(cMud);
      else if (h > 4.6) c.copy(cRock);
      else c.copy(cGrass).lerp(cGrass2, noise.get(x * 0.15, z * 0.15));
      colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }));
    mesh.receiveShadow = true;
    scene.add(mesh);
  },

  // ---------- Wasserflächen ----------
  buildWater(scene) {
    const waterMat = new THREE.MeshLambertMaterial({
      color: 0x2a6a7a, transparent: true, opacity: 0.72, depthWrite: false,
    });
    const river = new THREE.Mesh(new THREE.PlaneGeometry(430, 430), waterMat);
    river.rotation.x = -Math.PI / 2; river.position.y = -0.55;
    scene.add(river);
    const swampMat = new THREE.MeshLambertMaterial({ color: 0x4a5d23, transparent: true, opacity: 0.8, depthWrite: false });
    const swamp = new THREE.Mesh(new THREE.PlaneGeometry(SWAMP.x1 - SWAMP.x0, SWAMP.z1 - SWAMP.z0), swampMat);
    swamp.rotation.x = -Math.PI / 2;
    swamp.position.set((SWAMP.x0 + SWAMP.x1) / 2, -0.08, (SWAMP.z0 + SWAMP.z1) / 2);
    scene.add(swamp);
    // Treibsand: helle, tückische Scheiben
    for (const q of QUICKSAND) {
      const d = new THREE.Mesh(new THREE.CircleGeometry(q.r, 24),
        new THREE.MeshLambertMaterial({ color: 0xb9a86f }));
      d.rotation.x = -Math.PI / 2; d.position.set(q.x, 0.14, q.z);
      scene.add(d);
    }
  },

  // ---------- Instanzierte Vegetation (dicht, mit Pfad-Aussparung) ----------
  buildVegetation(scene) {
    const trees = [];
    let guard = 0;
    while (trees.length < 300 && guard++ < 5000) {
      const x = (R() - 0.5) * 380, z = (R() - 0.5) * 360 + 5;
      if (Math.abs(z - riverZ(x)) < 10) continue;
      if (inSwamp(x, z) > 0.4) continue;
      if (dist2(x, z, TEMPLE_EXT.x, TEMPLE_EXT.z) < 42) continue;
      if (dist2(x, z, START.x, START.z) < 13) continue;
      if (pathDist(x, z) < 3.6) continue; // Trampelpfad bleibt frei
      if (dist2(x, z, FELL.x, FELL.z) < 9) continue; // Lichtung um den Riesenbaum
      const h = heightAt(x, z);
      if (h < -0.2 || h > 4.6) continue;
      trees.push({ x, z, h, s: 0.8 + R() * 0.9, rot: R() * Math.PI * 2 });
    }
    // Stämme
    const trunkGeo = new THREE.CylinderGeometry(0.22, 0.4, 6, 6);
    trunkGeo.translate(0, 3, 0);
    const trunkMat = new THREE.MeshLambertMaterial({ color: 0x5a4632 });
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, trees.length);
    // Kronen (zwei überlappende Kugeln für Dschungel-Look)
    const crownGeo = new THREE.IcosahedronGeometry(2.4, 1);
    crownGeo.translate(0, 6.4, 0);
    const crownMat = new THREE.MeshLambertMaterial({ color: 0x2e6b1e });
    const crowns = new THREE.InstancedMesh(crownGeo, crownMat, trees.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), p = new THREE.Vector3();
    trees.forEach((t, i) => {
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), t.rot);
      sc.set(t.s, t.s * (0.9 + R() * 0.4), t.s);
      p.set(t.x, t.h, t.z);
      m.compose(p, q, sc);
      trunks.setMatrixAt(i, m); crowns.setMatrixAt(i, m);
    });
    trunks.castShadow = crowns.castShadow = true;
    scene.add(trunks, crowns);
    this.treeList = trees;
    for (let i = 0; i < trees.length; i += 3) // nicht alle Bäume kollidierbar (Perf.)
      this.colliders.push({ x: trees[i].x, z: trees[i].z, r: 0.45 * trees[i].s });

    // Farn/Gras als Alpha-Test-Billboards (verdichtet)
    const fernTex = canvasTexture(128, (ctx, s) => {
      ctx.clearRect(0, 0, s, s);
      ctx.strokeStyle = '#3f8f2a'; ctx.lineWidth = 4; ctx.lineCap = 'round';
      for (let i = 0; i < 7; i++) {
        const a = -Math.PI / 2 + (i - 3) * 0.32;
        ctx.beginPath(); ctx.moveTo(s / 2, s);
        ctx.quadraticCurveTo(s / 2 + Math.cos(a) * 30, s - 60, s / 2 + Math.cos(a) * 52, s - 88 - Math.abs(i - 3) * 8);
        ctx.stroke();
      }
    });
    const fernMat = new THREE.MeshLambertMaterial({ map: fernTex, alphaTest: 0.5, side: THREE.DoubleSide });
    const fernGeo = new THREE.PlaneGeometry(1.7, 1.7); fernGeo.translate(0, 0.85, 0);
    const N = 3400;
    const ferns = new THREE.InstancedMesh(fernGeo, fernMat, N);
    let placed = 0; guard = 0;
    while (placed < N && guard++ < N * 8) {
      const x = (R() - 0.5) * 380, z = (R() - 0.5) * 360 + 5;
      const h = heightAt(x, z);
      if (h < -0.1 || h > 4.4 || Math.abs(z - riverZ(x)) < 8) continue;
      if (pathDist(x, z) < 2.4) continue;
      if (dist2(x, z, FELL.x, FELL.z) < 9) continue;
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), R() * Math.PI);
      sc.setScalar(0.7 + R() * 1.1); p.set(x, h, z);
      m.compose(p, q, sc);
      ferns.setMatrixAt(placed++, m);
    }
    ferns.count = placed;
    scene.add(ferns);

    // Unterholz: dunkle Busch-Blobs für klaustrophobische Dichte
    const bushGeo = new THREE.IcosahedronGeometry(0.9, 1);
    bushGeo.translate(0, 0.55, 0);
    const bushMat = new THREE.MeshLambertMaterial({ color: 0x1e4a14 });
    const NB = 1100;
    const bushes = new THREE.InstancedMesh(bushGeo, bushMat, NB);
    placed = 0; guard = 0;
    while (placed < NB && guard++ < NB * 8) {
      const x = (R() - 0.5) * 380, z = (R() - 0.5) * 360 + 5;
      const h = heightAt(x, z);
      if (h < -0.15 || h > 4.5 || Math.abs(z - riverZ(x)) < 7) continue;
      if (inSwamp(x, z) > 0.55) continue;
      if (pathDist(x, z) < 2.2) continue;
      if (dist2(x, z, TEMPLE_EXT.x, TEMPLE_EXT.z) < 38) continue;
      if (dist2(x, z, FELL.x, FELL.z) < 9) continue;
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), R() * Math.PI * 2);
      sc.set(0.8 + R() * 1.6, 0.6 + R() * 1.1, 0.8 + R() * 1.6);
      p.set(x, h, z);
      m.compose(p, q, sc);
      bushes.setMatrixAt(placed++, m);
    }
    bushes.count = placed;
    bushes.castShadow = true;
    scene.add(bushes);

    // Riesengarne (große Billboards) als Sichtbarrieren zwischen den Bäumen
    const NBF = 220;
    const bigFerns = new THREE.InstancedMesh(fernGeo, fernMat, NBF);
    placed = 0; guard = 0;
    while (placed < NBF && guard++ < NBF * 8) {
      const x = (R() - 0.5) * 360, z = (R() - 0.5) * 340 + 5;
      const h = heightAt(x, z);
      if (h < 0 || h > 4.4 || Math.abs(z - riverZ(x)) < 9) continue;
      if (pathDist(x, z) < 3) continue;
      if (dist2(x, z, FELL.x, FELL.z) < 9) continue;
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), R() * Math.PI);
      sc.setScalar(2.6 + R() * 1.8); p.set(x, h, z);
      m.compose(p, q, sc);
      bigFerns.setMatrixAt(placed++, m);
    }
    bigFerns.count = placed;
    scene.add(bigFerns);

    // Hängende Lianen an den Baumkronen
    const vineGeo = new THREE.CylinderGeometry(0.035, 0.05, 4.2, 4);
    vineGeo.translate(0, -2.1, 0);
    const vineMat = new THREE.MeshLambertMaterial({ color: 0x2f5a1e });
    const NV = Math.min(260, trees.length);
    const vines = new THREE.InstancedMesh(vineGeo, vineMat, NV);
    for (let i = 0; i < NV; i++) {
      const t = trees[i];
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), R() * Math.PI * 2);
      sc.set(1, 0.7 + R() * 0.8, 1);
      p.set(t.x + (R() - 0.5) * 2.4 * t.s, t.h + 6.2 * t.s, t.z + (R() - 0.5) * 2.4 * t.s);
      m.compose(p, q, sc);
      vines.setMatrixAt(i, m);
    }
    scene.add(vines);
  },

  // ---------- Sichtbarer Trampelpfad zum Tempel ----------
  buildTrail(scene) {
    const samples = trailSamples(2.6);
    const geo = new THREE.CircleGeometry(1, 7);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshLambertMaterial({ color: 0x7d6a48, transparent: true, opacity: 0.55, depthWrite: false });
    const decals = new THREE.InstancedMesh(geo, mat, samples.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), p = new THREE.Vector3();
    samples.forEach((s, i) => {
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), s.ang + R() * 0.6);
      const w = 1.1 + R() * 0.7;
      sc.set(w, 1, 1.6 + R() * 0.8);
      p.set(s.x + (R() - 0.5) * 0.8, heightAt(s.x, s.z) + 0.05, s.z + (R() - 0.5) * 0.8);
      m.compose(p, q, sc);
      decals.setMatrixAt(i, m);
    });
    scene.add(decals);
    // Alle ~25 m: kleiner Steinmarkierungs-Haufen als subtile Wegweiser
    for (let i = 0; i < samples.length; i += 10) {
      const s = samples[i];
      const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(0.22),
        new THREE.MeshLambertMaterial({ color: 0x9a9488 }));
      rock.position.set(s.x + Math.cos(s.ang) * 1.6, heightAt(s.x, s.z) + 0.15, s.z - Math.sin(s.ang) * 1.6);
      scene.add(rock);
    }
  },

  // ---------- Weiche Barrieren: undurchdringliches Dickicht ----------
  buildBarrierFoliage(scene) {
    const geo = new THREE.IcosahedronGeometry(1.3, 1);
    geo.translate(0, 0.8, 0);
    const mat = new THREE.MeshLambertMaterial({ color: 0x14380e });
    const N = 950;
    const wall = new THREE.InstancedMesh(geo, mat, N);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), p = new THREE.Vector3();
    let placed = 0, guard = 0;
    while (placed < N && guard++ < N * 12) {
      const x = (R() - 0.5) * 400, z = (R() - 0.5) * 390 + 5;
      const h = heightAt(x, z);
      if (h < -0.5 || h > 6) continue;
      if (Math.abs(z - riverZ(x)) < 6) continue;                    // Fluss bleibt offen
      if (dist2(x, z, TEMPLE_EXT.x, TEMPLE_EXT.z) < 34) continue;
      if (dist2(x, z, START.x, START.z) < 14) continue;
      if (dist2(x, z, FELL.x, FELL.z) < 10) continue;
      const pd = pathDist(x, z);
      const edge = Math.min(205 - Math.abs(x), 195 - Math.abs(z - 5));
      // Dickicht nur ABSEITS des Pfads und an den Kartenrändern
      const offPath = pd > 46 && pd < 120;
      const rim = edge < 30;
      if (!offPath && !rim) continue;
      if (offPath && R() < 0.45) continue; // ungleichmäßige, natürliche Streuung
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), R() * Math.PI * 2);
      sc.set(1.6 + R() * 2.6, 1.4 + R() * 2.2, 1.6 + R() * 2.6);
      p.set(x, h, z);
      m.compose(p, q, sc);
      wall.setMatrixAt(placed++, m);
    }
    wall.count = placed;
    wall.castShadow = true;
    scene.add(wall);
  },

  // ---------- Bodennebel-Schwaden ----------
  buildGroundMist(scene) {
    const mistTex = canvasTexture(128, (ctx, s) => {
      const g = ctx.createRadialGradient(s / 2, s / 2, 6, s / 2, s / 2, s / 2);
      g.addColorStop(0, 'rgba(210,235,215,0.55)');
      g.addColorStop(1, 'rgba(210,235,215,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, s, s);
    });
    this.mist = [];
    for (let i = 0; i < 14; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: mistTex, transparent: true, opacity: 0.16 + R() * 0.1,
        depthWrite: false, side: THREE.DoubleSide,
      });
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(16 + R() * 14, 7 + R() * 5), mat);
      const x = (R() - 0.5) * 220, z = (R() - 0.5) * 260 + 20;
      plane.position.set(x, heightAt(x, z) + 1.1 + R() * 1.4, z);
      plane.rotation.x = -Math.PI / 2 + (R() - 0.5) * 0.3;
      plane.rotation.z = R() * Math.PI;
      scene.add(plane);
      this.mist.push({ mesh: plane, speed: 0.12 + R() * 0.25, phase: R() * 7 });
    }
  },

  // ---------- Glühsporen / Feuerfliegen in Bodennähe ----------
  buildFireflies(scene) {
    const n = 180, arr = new Float32Array(n * 3);
    const geo = new THREE.BufferGeometry();
    for (let i = 0; i < n; i++) { arr[i * 3] = (R() - 0.5) * 70; arr[i * 3 + 1] = 0.4 + R() * 2.6; arr[i * 3 + 2] = (R() - 0.5) * 70; }
    geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    this.fireflies = new THREE.Points(geo, new THREE.PointsMaterial({
      color: 0xb8ffb0, size: 0.09, transparent: true, opacity: 0.85,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    scene.add(this.fireflies);
  },

  // ---------- God Rays (fake Volumetric-Shafts) + Staub ----------
  buildGodRays(scene) {
    const mat = new THREE.MeshBasicMaterial({
      color: 0xfff2b0, transparent: true, opacity: 0.07,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });
    for (let i = 0; i < 7; i++) {
      const g = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 2.6, 26, 8, 1, true), mat);
      g.position.set((R() - 0.5) * 160, 12, (R() - 0.5) * 200 + 30);
      g.rotation.z = 0.35; g.rotation.y = R() * Math.PI;
      scene.add(g);
    }
    const dustGeo = new THREE.BufferGeometry();
    const n = 260, arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { arr[i * 3] = (R() - 0.5) * 60; arr[i * 3 + 1] = R() * 10; arr[i * 3 + 2] = (R() - 0.5) * 60; }
    dustGeo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    this.dust = new THREE.Points(dustGeo, new THREE.PointsMaterial({ color: 0xfff6c9, size: 0.07, transparent: true, opacity: 0.7 }));
    scene.add(this.dust);
  },

  // ---------- Wetter: Regen + Tropensturm (Gefahr 10) ----------
  buildWeatherFx(scene) {
    const n = 900, arr = new Float32Array(n * 3);
    const geo = new THREE.BufferGeometry();
    for (let i = 0; i < n; i++) { arr[i * 3] = (R() - 0.5) * 70; arr[i * 3 + 1] = R() * 30; arr[i * 3 + 2] = (R() - 0.5) * 70; }
    geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    this.rain = new THREE.Points(geo, new THREE.PointsMaterial({ color: 0x9db8c9, size: 0.09, transparent: true, opacity: 0.65 }));
    this.rain.visible = false;
    scene.add(this.rain);
  },

  // ---------- Absturzstelle (Intro) ----------
  buildCrashSite(scene) {
    const g = new THREE.Group();
    const metal = new THREE.MeshLambertMaterial({ color: 0x8a8f96 });
    const fus = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 1.5, 9, 10), metal);
    fus.rotation.z = Math.PI / 2.3; fus.position.y = 1.2;
    const wing = new THREE.Mesh(new THREE.BoxGeometry(7, 0.25, 1.6), metal);
    wing.position.set(3, 0.6, 2.5); wing.rotation.y = 0.7; wing.rotation.z = -0.25;
    g.add(fus, wing);
    g.position.set(START.x + 4, heightAt(START.x + 4, START.z - 4), START.z - 4);
    scene.add(g);
    this.colliders.push({ x: START.x + 4, z: START.z - 4, r: 2.2 });
    // Rauch
    const n = 40, arr = new Float32Array(n * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    this.smoke = new THREE.Points(geo, new THREE.PointsMaterial({ color: 0x555555, size: 0.55, transparent: true, opacity: 0.5 }));
    this.smoke.position.copy(g.position).add(new THREE.Vector3(-2, 2, 0));
    scene.add(this.smoke);
  },

  // ---------- Tempel-Außenbau auf dem Plateau ----------
  buildTempleExterior(scene) {
    const stone = new THREE.MeshLambertMaterial({ color: 0x8f8574 });
    const moss  = new THREE.MeshLambertMaterial({ color: 0x6f7a55 });
    const g = new THREE.Group();
    const tiers = [[26, 8, 20], [20, 6, 14], [14, 5, 9], [8, 4, 5]];
    let y = 0;
    for (const [w, h, d] of tiers) {
      const tier = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), y > 6 ? moss : stone);
      tier.position.set(0, y + h / 2, -8);
      tier.castShadow = tier.receiveShadow = true;
      g.add(tier);
      this.colliders.push({ x: TEMPLE_EXT.x, z: TEMPLE_EXT.z - 8, r: w / 2 + 0.5 });
      y += h;
    }
    // Torrahmen (Südseite)
    const frame = new THREE.MeshLambertMaterial({ color: 0x77694f });
    const fl = new THREE.Mesh(new THREE.BoxGeometry(1.2, 5, 1.2), frame);
    const fr = fl.clone(); const top = new THREE.Mesh(new THREE.BoxGeometry(4.6, 1.2, 1.4), frame);
    fl.position.set(-1.7, 2.5, 6.2); fr.position.set(1.7, 2.5, 6.2); top.position.set(0, 5.3, 6.2);
    const dark = new THREE.Mesh(new THREE.BoxGeometry(3.2, 4.6, 0.4), new THREE.MeshBasicMaterial({ color: 0x0a0a08 }));
    dark.position.set(0, 2.3, 6.1);
    g.add(fl, fr, top, dark);
    g.position.set(TEMPLE_EXT.x, TEMPLE_EXT.plateauY, TEMPLE_EXT.z);
    scene.add(g);
    // Interaktion: Tempel betreten
    G.interactables.push({
      id: 'templeDoor', pos: TEMPLE_DOOR.clone(), r: 3.2, area: 'jungle', enabled: true,
      label: 'Tempel betreten', use: () => G.enterTemple && G.enterTemple(),
    });
  },

  // ---------- Lagerfeuer / Checkpoints (Dschungel) ----------
  buildCampfires(scene) {
    const spots = [
      { id: 'start', x: -5, z: 112 },
      { id: 'ford', x: FORD_X, z: 4 },
    ];
    for (const s of spots) {
      const g = new THREE.Group();
      const logMat = new THREE.MeshLambertMaterial({ color: 0x4a3625 });
      for (let i = 0; i < 4; i++) {
        const log = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 1.4, 5), logMat);
        log.rotation.z = Math.PI / 2.4; log.rotation.y = i * Math.PI / 2;
        g.add(log);
      }
      const stoneRing = new THREE.Mesh(new THREE.TorusGeometry(0.9, 0.18, 6, 12), new THREE.MeshLambertMaterial({ color: 0x777777 }));
      stoneRing.rotation.x = Math.PI / 2; g.add(stoneRing);
      const flame = new THREE.Mesh(new THREE.ConeGeometry(0.4, 1.1, 7),
        new THREE.MeshBasicMaterial({ color: 0xff8c2a, transparent: true, opacity: 0.9 }));
      flame.position.y = 0.7; g.add(flame);
      const light = new THREE.PointLight(0xff9540, 12, 16, 1.8); light.position.y = 1.4; g.add(light);
      const h = heightAt(s.x, s.z);
      g.position.set(s.x, h, s.z);
      scene.add(g);
      this.campfires.push({ flame, light, id: s.id, pos: g.position });
      G.interactables.push({
        id: 'fire_' + s.id, pos: new THREE.Vector3(s.x, h, s.z), r: 2.6, area: 'jungle', enabled: true,
        label: 'Rasten & Speichern', use: () => G.saveAtCheckpoint && G.saveAtCheckpoint(s.id),
      });
    }
  },

  // ---------- Sammelbare Ressourcen ----------
  buildResources(scene) {
    const defs = {
      wood:  { n: 10, color: 0x6e4f2f, make: () => new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 1.3, 5), null) },
      vine:  { n: 9,  color: 0x3f7a2f, make: () => new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.09, 6, 10), null) },
      plant: { n: 11, color: 0x3fae4a, make: () => new THREE.Mesh(new THREE.IcosahedronGeometry(0.32, 0), null) },
      stone: { n: 8,  color: 0x8b8b86, make: () => new THREE.Mesh(new THREE.DodecahedronGeometry(0.34), null) },
    };
    for (const [type, d] of Object.entries(defs)) {
      for (let i = 0; i < d.n; i++) {
        let x, z, h, guard = 0;
        do {
          x = (R() - 0.5) * 340; z = (R() - 0.5) * 320 + 10;
          h = heightAt(x, z); guard++;
        } while (guard < 60 && (h < -0.2 || h > 5 || Math.abs(z - riverZ(x)) < 8 || dist2(x, z, TEMPLE_EXT.x, TEMPLE_EXT.z) < 36));
        const mesh = d.make();
        mesh.material = new THREE.MeshLambertMaterial({ color: d.color });
        if (type === 'wood') mesh.rotation.z = Math.PI / 2;
        if (type === 'vine') mesh.position.y = 0.5;
        mesh.position.x = x; mesh.position.z = z; mesh.position.y += h + 0.25;
        mesh.castShadow = true;
        scene.add(mesh);
        const res = { type, mesh, x, z, alive: true, respawn: 0 };
        this.resources.push(res);
        G.interactables.push({
          id: 'res_' + type + i, pos: new THREE.Vector3(x, h, z), r: 2.4, area: 'jungle',
          enabled: true, ref: res,
          label: { wood: 'Holz sammeln', vine: 'Liane sammeln', plant: 'Pflanze pflücken', stone: 'Stein aufheben' }[type],
          use: () => this.gather(res),
        });
      }
    }
  },
  gather(res) {
    if (!res.alive) return;
    res.alive = false; res.mesh.visible = false; res.respawn = 50;
    G.player.addItem(res.type, 1);
    G.msg('+1 ' + { wood: 'Holz', vine: 'Liane', plant: 'Pflanze', stone: 'Stein' }[res.type], 'good');
  },

  // ---------- Insektenschwarm (Gefahr 6) ----------
  buildSwarm(scene) {
    const pos3 = new THREE.Vector3(22, 2.2, 55);
    const n = 130, arr = new Float32Array(n * 3);
    const geo = new THREE.BufferGeometry();
    for (let i = 0; i < n; i++) { arr[i * 3] = (R() - 0.5) * 4; arr[i * 3 + 1] = R() * 3; arr[i * 3 + 2] = (R() - 0.5) * 4; }
    geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    const pts = new THREE.Points(geo, new THREE.PointsMaterial({ color: 0x2a2410, size: 0.09 }));
    pts.position.copy(pos3);
    scene.add(pts);
    // Nest am Baum
    const hive = new THREE.Mesh(new THREE.SphereGeometry(0.55, 8, 6), new THREE.MeshLambertMaterial({ color: 0x8a6b3a }));
    hive.position.set(pos3.x + 1.2, 3.2, pos3.z);
    scene.add(hive);
    this.swarm = { pts, pos: pos3, aggro: 0 };
  },

  // ---------- Giftschlangen-Zonen (Gefahr 4) ----------
  buildSnakeZones() {
    this.snakeZones = [
      { x: -14, z: 78, r: 7, cd: 0 },
      { x: 26, z: 40, r: 6, cd: 0 },
      { x: -30, z: 20, r: 6, cd: 0 },
    ];
  },

  // ---------- Kletter-Ranke am Klippenkamm (Gefahr 8 / Abkürzung + Geheimnis) ----------
  buildClimbVine(scene) {
    const vine = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.13, 8, 5),
      new THREE.MeshLambertMaterial({ color: 0x2f6b22 }));
    vine.position.set(34, heightAt(34, -85) + 4, -85);
    scene.add(vine);
    G.climbVolumes.push({ x: 34, z: -85, r: 1.1, y0: heightAt(34, -85), y1: heightAt(34, -85) + 7.4 });
  },

  // ---------- Schriftrollen-Geheimnisse (2 im Dschungel, 1 im Tempel) ----------
  buildSecretScrolls(scene) {
    const spots = [
      { x: -60, z: 88, lore: 'Schriftrolle: „Die Alten mieden das gelbe Sandauge – wer hindurchwatet, wird verschlungen."' },
      { x: 34, z: -88, lore: 'Schriftrolle: „Im Tempel öffnen drei Scheiben den Weg. Merken: GRÜN, GOLD, BLAU – von links."' },
    ];
    for (let i = 0; i < spots.length; i++) {
      const s = spots[i];
      const h = heightAt(s.x, s.z);
      const scroll = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.7, 8),
        new THREE.MeshLambertMaterial({ color: 0xd8c48a, emissive: 0x554411 }));
      scroll.position.set(s.x, h + 0.4, s.z);
      scene.add(scroll);
      G.interactables.push({
        id: 'scroll_j' + i, pos: new THREE.Vector3(s.x, h, s.z), r: 2.4, area: 'jungle', enabled: true,
        label: 'Schriftrolle lesen',
        use: () => { G.secrets++; G.msg(s.lore, 'lore'); G.interactables.find(o => o.id === 'scroll_j' + i).enabled = false; scroll.visible = false; },
      });
    }
  },

  // ---------- Fällbarer Baum: Stamm treibt zur Furt und wird zur Brücke ----------
  buildFellTree(scene) {
    const h = heightAt(FELL.x, FELL.z);
    const g = new THREE.Group();
    // Deutlich dickerer, hellerer Stamm als die normale Vegetation
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.62, FELL.len, 8),
      new THREE.MeshLambertMaterial({ color: 0x8a5a33 }));
    trunk.position.y = FELL.len / 2;
    trunk.castShadow = true;
    // Größere, frischgrüne Krone
    const crown = new THREE.Mesh(new THREE.IcosahedronGeometry(3.4, 1),
      new THREE.MeshLambertMaterial({ color: 0x4f9a2e }));
    crown.position.y = FELL.len - 2;
    crown.castShadow = true;
    // Goldene Sporen: schimmernde Markierung rund um den Stamm
    const n = 42, arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      arr[i * 3] = Math.cos(a) * (1.1 + (i % 3) * 0.35);
      arr[i * 3 + 1] = 0.4 + (i % 5) * 0.8;
      arr[i * 3 + 2] = Math.sin(a) * (1.1 + (i % 3) * 0.35);
    }
    const spGeo = new THREE.BufferGeometry();
    spGeo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    const spores = new THREE.Points(spGeo, new THREE.PointsMaterial({
      color: 0xffd76e, size: 0.13, transparent: true, opacity: 0.9,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    // Lichtsäule – von weitem sichtbare Wegmarke
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 1.5, 36, 8, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0xffe89a, transparent: true, opacity: 0.13,
        blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
      }));
    beam.position.y = 18;
    g.add(trunk, crown, spores, beam);
    g.position.set(FELL.x, h, FELL.z);
    scene.add(g);
    this.fell = { group: g, crown, spores, beam, t: 0, baseY: h };
    G.interactables.push({
      id: 'fellTree', pos: new THREE.Vector3(FELL.x, h, FELL.z), r: 3.4, area: 'jungle', enabled: true,
      label: 'Baum fällen – Stamm wird zur Furt-Brücke',
      use: () => this.fellTree(),
    });
  },
  fellTree() {
    if (!this.fell || bridge.state !== 'stand') return;
    bridge.state = 'falling';
    this.fell.t = 0;
    this.fell.beam.visible = false;   // Markierung erlischt beim Fällen
    this.fell.spores.visible = false;
    const o = G.interactables.find(x => x.id === 'fellTree');
    if (o) o.enabled = false;
    G.msg('Du schlägst die Machete in den Stamm – der Baum kippt Richtung Fluss!', 'warn');
    G.shake = Math.max(G.shake, 0.15);
  },
  // Gischt-Partikel beim Wasseraufprall
  splash(x, z, n = 26) {
    const arr = new Float32Array(n * 3);
    const vel = [];
    for (let i = 0; i < n; i++) {
      arr[i * 3] = x + (R() - 0.5) * 2.5; arr[i * 3 + 1] = -0.4; arr[i * 3 + 2] = z + (R() - 0.5) * 2.5;
      vel.push({ x: (R() - 0.5) * 3, y: 2.5 + R() * 3, z: (R() - 0.5) * 3 });
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    const pts = new THREE.Points(geo, new THREE.PointsMaterial({
      color: 0xcfe8ee, size: 0.14, transparent: true, opacity: 0.9,
    }));
    this.scene.add(pts);
    this.splashes.push({ pts, vel, t: 0.9 });
  },

  // ----------------------------------------------------------
  // Update: Wetter, Sturm-Äste, Partikel, Ressourcen-Respawn
  // ----------------------------------------------------------
  update(dt, player) {
    const w = this.weather;
    w.t -= dt;
    if (w.t <= 0) {
      if (w.state === 'clear') { w.state = 'storm'; w.t = 22; G.msg('Ein Tropensturm zieht auf! Such dir Deckung!', 'warn'); }
      else { w.state = 'clear'; w.t = 95 + R() * 50; G.msg('Der Sturm zieht ab.'); }
    }
    w.rainMix = lerp(w.rainMix, w.state === 'storm' ? 1 : 0, dt * 1.5);
    this.rain.visible = w.rainMix > 0.05 && !G.inTemple;
    if (this.rain.visible) {
      this.rain.position.set(player.pos.x, 0, player.pos.z);
      const a = this.rain.geometry.attributes.position;
      for (let i = 0; i < a.count; i++) {
        let y = a.getY(i) - 34 * dt;
        if (y < 0) { y = 28 + R() * 4; a.setX(i, (R() - 0.5) * 70); a.setZ(i, (R() - 0.5) * 70); }
        a.setY(i, y);
      }
      a.needsUpdate = true;
    }

    // Sturm: herabfallende Äste (Gefahr 7)
    if (w.state === 'storm' && !G.inTemple) {
      this.branchTimer = (this.branchTimer || 0) - dt;
      if (this.branchTimer <= 0) {
        this.branchTimer = 1.1 + R() * 1.2;
        const ang = R() * Math.PI * 2, rad = 5 + R() * 12;
        const x = player.pos.x + Math.cos(ang) * rad, z = player.pos.z + Math.sin(ang) * rad;
        const branch = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.2, 2.6, 5),
          new THREE.MeshLambertMaterial({ color: 0x5a4632 }));
        branch.position.set(x, heightAt(x, z) + 16, z);
        branch.rotation.set(R() * 3, R() * 3, R() * 3);
        this.scene.add(branch);
        this.branches.push({ mesh: branch, vy: 0, landed: 0, hitDone: false });
      }
    }
    for (let i = this.branches.length - 1; i >= 0; i--) {
      const b = this.branches[i];
      if (b.landed > 0) {
        b.landed -= dt;
        if (b.landed <= 0) { this.scene.remove(b.mesh); this.branches.splice(i, 1); }
        continue;
      }
      b.vy -= 20 * dt; b.mesh.position.y += b.vy * dt;
      const gh = heightAt(b.mesh.position.x, b.mesh.position.z);
      if (b.mesh.position.y <= gh + 0.2) {
        b.mesh.position.y = gh + 0.2; b.landed = 3.5;
        if (!b.hitDone && dist2(b.mesh.position.x, b.mesh.position.z, player.pos.x, player.pos.z) < 1.8) {
          player.damage(20, 'Astschlag'); b.hitDone = true;
        }
      }
    }

    // Insektenschwarm
    if (this.swarm && !G.inTemple) {
      const s = this.swarm, d = dist2(s.pos.x, s.pos.z, player.pos.x, player.pos.z);
      s.pts.rotation.y += dt * 2;
      const torchSafe = player.torchLit;
      if (d < 5 && !torchSafe) {
        player.damage(3.5 * dt, 'Insekten');
        s.pts.material.color.setHex(0x8a1f10);
        if (Math.random() < dt) G.msg('Der Schwarm attackiert dich! (Fackel vertreibt ihn)', 'warn');
      } else {
        s.pts.material.color.setHex(0x2a2410);
      }
    }

    // Ressourcen-Respawn
    for (const r of this.resources) {
      if (!r.alive) {
        r.respawn -= dt;
        if (r.respawn <= 0) { r.alive = true; r.mesh.visible = true; }
      }
    }

    // Lagerfeuer-Flackern
    for (const f of this.campfires) {
      f.light.intensity = 10 + Math.sin(G.time * 11) * 2 + R() * 2;
      f.flame.scale.y = 1 + Math.sin(G.time * 13) * 0.15;
    }

    // Staub driftet um den Spieler
    if (this.dust && !G.inTemple) {
      this.dust.position.set(player.pos.x, heightAt(player.pos.x, player.pos.z), player.pos.z);
      this.dust.rotation.y += dt * 0.02;
    }
    // Bodennebel driftet langsam
    if (this.mist && !G.inTemple) {
      for (const mRec of this.mist) {
        mRec.mesh.position.x += Math.sin(G.time * 0.1 + mRec.phase) * dt * mRec.speed;
        mRec.mesh.position.z += Math.cos(G.time * 0.08 + mRec.phase) * dt * mRec.speed;
        mRec.mesh.material.opacity = (0.14 + Math.sin(G.time * 0.25 + mRec.phase) * 0.05) * (this.weather.state === 'storm' ? 1.5 : 1);
      }
    }
    // Glühsporen tanzen um den Spieler
    if (this.fireflies && !G.inTemple) {
      this.fireflies.position.set(player.pos.x, heightAt(player.pos.x, player.pos.z), player.pos.z);
      this.fireflies.rotation.y += dt * 0.05;
      this.fireflies.material.opacity = 0.55 + Math.sin(G.time * 2.2) * 0.3;
    }
    // Weiche Barriere: weit abseits des Pfads wird das Unterholz undurchdringlich
    if (!G.inTemple) {
      // Einmaliger Hinweis auf den fällbaren Riesenbaum am Fluss
      if (!this.fellHint && bridge.state === 'stand' &&
          Math.abs(player.pos.z - riverZ(player.pos.x)) < 22) {
        this.fellHint = true;
        G.msg('Goldener Schimmer am Westufer: Ein Riesenbaum wartet – mit [E] fällen, der Stamm wird zur Furt-Brücke!', 'lore');
      }
      const pd = pathDist(player.pos.x, player.pos.z);
      if (pd > 78) {
        const np = nearestTrailPoint(player.pos.x, player.pos.z);
        const pull = Math.min(10, (pd - 78) * 0.35);
        player.vel.x += ((np.x - player.pos.x) / pd) * pull * dt * 4;
        player.vel.z += ((np.z - player.pos.z) / pd) * pull * dt * 4;
        player.vel.x *= 1 - Math.min(0.9, dt * 2.2);
        player.vel.z *= 1 - Math.min(0.9, dt * 2.2);
        this.boundaryMsgT = (this.boundaryMsgT || 0) - dt;
        if (this.boundaryMsgT <= 0) {
          this.boundaryMsgT = 8;
          G.msg('Das Unterholz wird undurchdringlich – folge dem Trampelpfad!', 'warn');
        }
      }
    }
    // Rauch der Absturzstelle
    if (this.smoke) {
      const a = this.smoke.geometry.attributes.position;
      for (let i = 0; i < a.count; i++) {
        let y = a.getY(i) + dt * (1.2 + (i % 5) * 0.3);
        if (y > 9) { y = 0; a.setX(i, (R() - 0.5) * 1.5); a.setZ(i, (R() - 0.5) * 1.5); }
        a.setY(i, y);
      }
      a.needsUpdate = true;
    }

    // ---- Fällbarer Baum: Fall-Animation → Drift mit der Strömung → Brücke ----
    const f = this.fell;
    if (f && bridge.state === 'stand') f.spores.rotation.y += dt * 0.8; // Schimmer kreist
    if (f && bridge.state === 'falling') {
      f.t += dt;
      const k = Math.min(1, f.t / 1.7);
      f.group.rotation.x = -Math.PI / 2 * k * k; // kippt nach Norden (-z) ins Wasser
      f.group.position.y = lerp(f.baseY, 0.8, k * k); // sinkt beim Kippen aufs Wasser
      if (k >= 1) {
        bridge.state = 'drifting';
        f.crown.scale.setScalar(0.7); // Laub bricht beim Aufprall ab
        this.splash(f.group.position.x, riverZ(f.group.position.x), 30);
        G.shake = Math.max(G.shake, 0.3);
        G.msg('Krachend schlägt der Stamm ins Wasser und treibt ostwärts …');
      }
    } else if (f && bridge.state === 'drifting') {
      f.group.position.x += 9 * dt; // Strömung trägt den Stamm zur Furt
      f.group.position.z = FELL.z + (riverZ(f.group.position.x) - riverZ(FELL.x));
      f.group.position.y = lerp(f.group.position.y, 0.8, Math.min(1, dt * 2));
      f.group.rotation.z = Math.sin(G.time * 1.7) * 0.03; // leichtes Schaukeln
      if (f.group.position.x >= FORD_X) {
        f.group.position.x = FORD_X;
        f.group.position.y = 1.05; // Stamm klemmt bündig zwischen den Ufern
        f.group.rotation.z = 0;
        bridge.state = 'settled';
        bridge.walkable = true;
        bridge.z0 = f.group.position.z - FELL.len;
        bridge.z1 = f.group.position.z + 1.5;
        this.splash(FORD_X, riverZ(FORD_X), 40);
        G.shake = Math.max(G.shake, 0.35);
        G.msg('Der Baumstamm liegt quer über der Furt – die Brücke ist begehbar!', 'good');
      }
    }
    // Gischt-Partikel aktualisieren
    for (let i = this.splashes.length - 1; i >= 0; i--) {
      const s = this.splashes[i];
      s.t -= dt;
      const a = s.pts.geometry.attributes.position;
      for (let j = 0; j < s.vel.length; j++) {
        s.vel[j].y -= 9 * dt;
        a.setX(j, a.getX(j) + s.vel[j].x * dt);
        a.setY(j, a.getY(j) + s.vel[j].y * dt);
        a.setZ(j, a.getZ(j) + s.vel[j].z * dt);
      }
      a.needsUpdate = true;
      s.pts.material.opacity = Math.max(0, s.t);
      if (s.t <= 0) { this.scene.remove(s.pts); this.splashes.splice(i, 1); }
    }
  },
};
