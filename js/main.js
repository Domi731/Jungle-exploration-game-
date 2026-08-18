// ============================================================
// main.js – Spiel-Loop, Input, Gebiets-Übergänge, HUD,
// Checkpoints, objectives, Score
// ============================================================
import * as THREE from 'three';
import { G, CHECKPOINTS, dist2, clamp } from './utils.js';
import { World, TEMPLE_DOOR, FORD_X } from './world.js';
import { Entities } from './entities.js';
import { Player, RECIPES } from './player.js';
import { Temple, IX } from './temple.js';
import { MiniMap } from './minimap.js';

// ---------- DOM ----------
const dom = {
  hud: document.getElementById('hud'),
  hp: document.querySelector('#hp .fill'), sta: document.querySelector('#sta .fill'),
  hun: document.querySelector('#hun .fill'), br: document.querySelector('#br .fill'),
  brWrap: document.getElementById('br'),
  torch: document.querySelector('#torchbar .fill'), torchWrap: document.getElementById('torchbar'),
  objective: document.getElementById('objective'), timer: document.getElementById('timer'),
  invrows: document.getElementById('invrows'),
  prompt: document.getElementById('prompt'), messages: document.getElementById('messages'),
  minimap: document.getElementById('minimap'), minimapWrap: document.getElementById('minimapWrap'),
  wpLabel: document.getElementById('wpLabel'),
  dmgFlash: document.getElementById('dmgFlash'), poisonTint: document.getElementById('poisonTint'),
  gasTint: document.getElementById('gasTint'), fade: document.getElementById('fade'),
  intro: document.getElementById('intro'), craft: document.getElementById('craft'),
  recipes: document.getElementById('recipes'), dead: document.getElementById('dead'),
  score: document.getElementById('score'), endTitle: document.getElementById('endTitle'),
  endText: document.getElementById('endText'), scoreRows: document.getElementById('scoreRows'),
};

// ---------- Renderer / Szene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.getElementById('app').appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x8fb396);
scene.fog = new THREE.FogExp2(0x8fb396, 0.012); // dichter Dschungel-Dunst
const camera = new THREE.PerspectiveCamera(66, innerWidth / innerHeight, 0.1, 400);

// ---------- Licht (gedämpft unter dem Blätterdach) ----------
const hemi = new THREE.HemisphereLight(0xcfe8b8, 0x22331a, 0.72);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffe8b0, 1.6);
sun.position.set(60, 90, 40);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
sun.shadow.camera.left = sun.shadow.camera.bottom = -60;
sun.shadow.camera.right = sun.shadow.camera.top = 60;
sun.shadow.camera.far = 250;
scene.add(sun); scene.add(sun.target);
const templeAmbient = new THREE.AmbientLight(0xa89878, 1.5); // Fullbright im Tempel
templeAmbient.visible = false;
scene.add(templeAmbient);

G.scene = scene; G.camera = camera; G.renderer = renderer;
Temple.dom = dom;

// ---------- Module initialisieren ----------
World.init(scene);
Temple.init(scene);
Player.init(scene, camera, dom);
G.player = Player;
G.entities = Entities;
Entities.populateJungle();
Entities.populateTemple(IX);

// ---------- Höhen-/Wasser-Dispatch zwischen den Gebieten ----------
G.heightAt = (x, z) => (G.inTemple ? Temple.groundAt(x, z) : World.heightAt(x, z));
const waterAt = (x, z) => (G.inTemple ? Temple.waterAt(x, z) : World.waterAt(x, z));
function resolveColliders(pos, r) {
  if (G.inTemple) { Temple.resolveWalls(pos, r); return; }
  for (const c of World.colliders) {
    const dx = pos.x - c.x, dz = pos.z - c.z;
    const d = Math.hypot(dx, dz);
    const minD = c.r + r;
    if (d < minD && d > 0.001) {
      pos.x = c.x + (dx / d) * minD;
      pos.z = c.z + (dz / d) * minD;
    }
  }
}

// ---------- Input ----------
const keys = {};
const input = {
  forward: false, back: false, left: false, right: false,
  sprint: false, sneak: false, jump: false,
  moveDir(maxSpd) {
    const f = (this.forward ? 1 : 0) - (this.back ? 1 : 0);
    const s = (this.right ? 1 : 0) - (this.left ? 1 : 0);
    if (!f && !s) return new THREE.Vector3();
    const yaw = Player.yaw;
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    const v = new THREE.Vector3(fx * f + rx * s, 0, fz * f + rz * s);
    return v.normalize().multiplyScalar(maxSpd);
  },
};
addEventListener('keydown', e => {
  keys[e.code] = true;
  if (G.state !== 'play') return;
  if (e.code === 'KeyE') tryInteract();
  if (e.code === 'KeyF') Player.attack();
  if (e.code === 'KeyT') Player.toggleTorch();
  if (e.code === 'KeyQ') Player.eatPlant();
  if (e.code === 'KeyX') Player.useAntidote();
  if (e.code === 'KeyN') { navVisible = !navVisible; G.msg(navVisible ? 'Navigation eingeblendet.' : 'Navigation ausgeblendet.'); }
  if (e.code === 'Tab') { e.preventDefault(); toggleCraft(); }
});
addEventListener('keyup', e => keys[e.code] = false);

renderer.domElement.addEventListener('click', () => {
  if (G.state === 'play' && !G.paused && document.pointerLockElement !== renderer.domElement)
    renderer.domElement.requestPointerLock();
});
addEventListener('mousedown', e => {
  if (G.state === 'play' && !G.paused && document.pointerLockElement === renderer.domElement && e.button === 0)
    Player.attack();
});
addEventListener('mousemove', e => {
  if (document.pointerLockElement !== renderer.domElement || G.paused) return;
  Player.yaw -= e.movementX * 0.0026;
  Player.pitch = clamp(Player.pitch + e.movementY * 0.0022, -0.25, 1.15);
});

// ---------- Interaktion ----------
function nearestInteractable() {
  let best = null, bd = 1e9;
  for (const o of G.interactables) {
    if (!o.enabled) continue;
    if (o.area === 'temple' && !G.inTemple) continue;
    if (o.area === 'jungle' && G.inTemple) continue;
    const d = dist2(o.pos.x, o.pos.z, Player.pos.x, Player.pos.z);
    if (d < o.r && d < bd) { bd = d; best = o; }
  }
  return best;
}
function tryInteract() {
  const o = nearestInteractable();
  if (o) o.use();
}

// ---------- Crafting-Menü ----------
function toggleCraft(force) {
  const open = force !== undefined ? force : dom.craft.style.display === 'none';
  dom.craft.style.display = open ? 'flex' : 'none';
  G.paused = open;
  if (open) document.exitPointerLock();
  if (open) renderRecipes();
}
function renderRecipes() {
  dom.recipes.innerHTML = '';
  for (const r of RECIPES) {
    const div = document.createElement('div');
    div.className = 'recipe';
    const cost = Object.entries(r.cost).map(([k, v]) => `${v}× ${ { wood: 'Holz', vine: 'Liane', plant: 'Pflanze', stone: 'Stein' }[k]}`).join(', ');
    const can = Player.canCraft(r);
    div.innerHTML = `<div><b>${r.name}</b><div class="cost">${cost} — ${r.desc}</div></div>`;
    const btn = document.createElement('button');
    btn.textContent = 'Herstellen';
    btn.disabled = !can;
    btn.onclick = () => { Player.craft(r.id); renderRecipes(); };
    div.appendChild(btn);
    dom.recipes.appendChild(div);
  }
}

// ---------- Gebiets-Übergänge ----------
function fadeTransition(fn) {
  dom.fade.style.opacity = 1;
  setTimeout(() => { fn(); setTimeout(() => dom.fade.style.opacity = 0, 120); }, 480);
}
G.enterTemple = () => fadeTransition(() => {
  G.inTemple = true;
  // Spawn in der Eingangshalle vor der Korridor-Öffnung, sicher über dem Boden
  const sx = IX + 0, sz = -5;
  Player.pos.set(sx, Temple.groundAt(sx, sz) + 1.5, sz); Player.vel.set(0, 0, 0);
  Player.yaw = 0; // Blick in den Tempel (-z)
  sun.visible = false; hemi.intensity = 0.4;
  templeAmbient.visible = true;
  scene.fog = new THREE.FogExp2(0x0b0908, 0.03);
  scene.background.set(0x0b0908);
  Temple.active = true;
  setMilestone('enteredTemple');
  G.msg('Die Luft ist kalt und stickig. Irgendwo tropft Wasser …', 'lore');
});
G.exitTemple = () => fadeTransition(() => {
  G.inTemple = false;
  Player.pos.copy(TEMPLE_DOOR).add(new THREE.Vector3(0, 0.5, 3));
  Player.vel.set(0, 0, 0);
  sun.visible = true; hemi.intensity = 0.72;
  templeAmbient.visible = false;
  scene.fog = new THREE.FogExp2(0x8fb396, 0.012);
  scene.background.set(0x8fb396);
});

// ---------- Checkpoints / Respawn ----------
G.saveAtCheckpoint = id => Player.saveAt(id);
G.respawnAt = cp => {
  fadeTransition(() => {
    if (cp.area === 'temple' && !G.inTemple) {
      G.inTemple = true; sun.visible = false; hemi.intensity = 0.4;
      templeAmbient.visible = true;
      scene.fog = new THREE.FogExp2(0x0b0908, 0.03); scene.background.set(0x0b0908);
    } else if (cp.area === 'jungle' && G.inTemple) {
      G.inTemple = false; sun.visible = true; hemi.intensity = 0.72;
      templeAmbient.visible = false;
      scene.fog = new THREE.FogExp2(0x8fb396, 0.012); scene.background.set(0x8fb396);
    }
    const px = (cp.area === 'temple' ? IX : 0) + cp.pos[0], pz = cp.pos[1];
    const gy = cp.area === 'temple' ? Temple.groundAt(px, pz) : World.heightAt(px, pz);
    Player.pos.set(px, gy + 1.5, pz);
    Player.vel.set(0, 0, 0);
    if (Temple.escape?.active) Temple.escape.t = 90; // faire Chance nach Tod in der Flucht
    dom.dead.style.display = 'none';
    renderer.domElement.requestPointerLock();
  });
};
document.getElementById('respawnBtn').onclick = () => Player.respawn();

// ---------- Objectives ----------
const OBJECTIVES = [
  ['crossRiver', 'Überquere den reißenden Fluss (Furt im Osten) und dringe nach Norden vor.'],
  ['enteredTemple', 'Erkunde den Tempel. Der Weg führt durch die Eingangshalle.'],
  ['artifact', 'NIMM DAS ARTEFAKT!'],
  ['escape', 'DER TEMPEL STÜRZT EIN – lauf zurück zum Eingang!'],
];
function setObjective(txt) { dom.objective.textContent = txt; }
function setMilestone(id) {
  if (G.milestones[id]) return;
  G.milestones[id] = true;
  updateObjective();
}
function updateObjective() {
  if (Temple.escape?.active) { setObjective('DER TEMPEL STÜRZT EIN – lauf zurück zum Eingang!'); return; }
  if (G.milestones.artifact) { setObjective('Bring das Artefakt zum Ausgang!'); return; }
  if (G.milestones.enteredTemple) { setObjective('Erkunde den Tempel: Rätsel, Fallen und der Wächter erwarten dich.'); return; }
  if (G.milestones.crossRiver) { setObjective('Folge dem Pfad nach Norden zum verlorenen Tempel. Vorsicht: Wächter!'); return; }
  setObjective('Überquere den reißenden Fluss (Furt im Osten) und dringe nach Norden vor.');
}

// ---------- Ende / Score ----------
G.finishGame = success => {
  if (G.state === 'end') return;
  G.state = 'end';
  document.exitPointerLock();
  const timeLeft = Temple.escape ? Math.max(0, Temple.escape.t) : 0;
  const totalTime = Math.round(G.time);
  const base = success ? 1000 : 0;
  const hpBonus = Math.round(Player.stats.hp) * 6;
  const secBonus = G.secrets * 300;
  const timeBonus = Math.round(timeLeft) * 8;
  const deathPenalty = G.deaths * 150;
  const total = Math.max(0, base + hpBonus + secBonus + timeBonus - deathPenalty);
  dom.endTitle.textContent = success ? 'ENTKOMMEN!' : 'GESCHEITERT';
  dom.endText.textContent = success
    ? 'Mit dem Artefakt in der Hand stolperst du ins Freie – hinter dir versinkt der Tempel im Staub der Jahrhunderte.'
    : 'Der Tempel wurde dein Grab.';
  dom.scoreRows.innerHTML =
    `<tr><td>Basis (Artefakt geborgen)</td><td>${base}</td></tr>` +
    `<tr><td>Gesundheit (${Math.round(Player.stats.hp)} × 6)</td><td>${hpBonus}</td></tr>` +
    `<tr><td>Geheimnisse (${G.secrets}/${G.totalSecrets} × 300)</td><td>${secBonus}</td></tr>` +
    `<tr><td>Fluchtzeit-Bonus (${Math.round(timeLeft)}s × 8)</td><td>${timeBonus}</td></tr>` +
    `<tr><td>Tode (${G.deaths} × −150)</td><td>−${deathPenalty}</td></tr>` +
    `<tr><td>Spielzeit</td><td>${Math.floor(totalTime / 60)}:${String(totalTime % 60).padStart(2, '0')} min</td></tr>` +
    `<tr class="total"><td>GESAMT</td><td>${total}</td></tr>`;
  dom.score.style.display = 'flex';
};

// ---------- Nachrichten in die HUD-Queue ----------
function flushMessages() {
  while (G.msgQueue.length) {
    const m = G.msgQueue.shift();
    const div = document.createElement('div');
    div.className = 'msg ' + m.cls;
    div.textContent = m.text;
    dom.messages.appendChild(div);
    setTimeout(() => div.remove(), 5200);
  }
}

// ---------- Intro ----------
document.getElementById('startBtn').onclick = () => {
  dom.intro.style.display = 'none';
  dom.hud.style.display = 'block';
  G.state = 'play';
  renderer.domElement.requestPointerLock();
  G.msg('Du bist gestrandet. Nur deine Machete ist dir geblieben.', 'lore');
  G.msg('Sammle Ressourcen und finde einen Weg über den Fluss nach Norden.');
  updateObjective();
};
addEventListener('keydown', e => { if (e.code === 'Escape' && G.paused) toggleCraft(false); });

// ---------- Schlangen-Zonen (Zufallsbegegnungen im Unterholz) ----------
function updateSnakeZones(dt) {
  if (G.inTemple) return;
  for (const zn of World.snakeZones) {
    zn.cd -= dt;
    const speed = Math.hypot(Player.vel.x, Player.vel.z);
    if (zn.cd <= 0 && dist2(zn.x, zn.z, Player.pos.x, Player.pos.z) < zn.r && speed > (Player.sneaking ? 4 : 2.2)) {
      zn.cd = 4.5;
      Player.damage(10, 'Giftschlange');
      Player.addPoison(2.2, 7);
      G.msg('Eine Giftschlange schießt aus dem Unterholz hervor!', 'warn');
      const snake = Entities.list.find(e => e.type === 'snake' && dist2(e.pos.x, e.pos.z, zn.x, zn.z) < 3);
      if (snake) snake.mesh.visible = true;
    }
  }
}

// ============================================================
// Navigation: Wegpunkt-System, 3D-Pfeil, Minimap
// ============================================================
const miniMap = new MiniMap(dom.minimap, dom.wpLabel);
let navVisible = true;
let navWP = null;

// Dynamischer Wegpunkt: folgt dem Spielfortschritt und wird
// automatisch neu bestimmt, sobald ein Zwischenziel erreicht
// oder ein neues Objective entdeckt wurde.
function currentWaypoint() {
  const p = Player.pos;
  if (Temple.escape?.active) return { x: IX, z: 4, label: 'AUSGANG – LAUF!' };
  if (G.milestones.artifact) return { x: IX, z: 4, label: 'Ausgang' };
  if (!G.milestones.enteredTemple) {
    const b = World.bridge;
    if (b.state === 'falling' || b.state === 'drifting')
      return { x: FORD_X, z: 25, label: 'Baumstamm treibt zur Furt …' };
    if (b.walkable && p.z > 12) return { x: FORD_X, z: 25, label: 'Furt-Brücke' };
    if (p.z > 26) return { x: 35, z: 20, label: 'Furt' };
    if (p.z > -62) return { x: 0, z: -75, label: 'Gebirgspass' };
    return { x: TEMPLE_DOOR.x, z: TEMPLE_DOOR.z, label: 'Tempeltor' };
  }
  // Tempel: nächstes noch nicht erreichtes Zwischenziel (-z = vorwärts)
  const steps = [
    { z: -13, label: 'Korridor der Pfeile' },
    { z: -26, label: 'Fallgruben-Raum' },
    { z: -38, label: 'Schlucht-Brücke' },
    { z: -57, label: 'Felsblock-Korridor' },
    { z: -77, label: 'Rätselkammer' },
    { z: -98, label: 'Spiegel-Raum' },
    { z: -114, label: 'Unterirdischer Fluss' },
    { z: -129, label: 'Skelett-Halle' },
    { z: -141, x: IX + 3.7, label: 'Kletterschacht' },
    { z: -152, label: 'Vor der Gruft' },
    { z: -170, label: 'Wächter-Kammer' },
  ];
  for (const s of steps) if (s.z < p.z - 3) return { x: s.x ?? IX, z: s.z, label: s.label };
  if (Entities.boss && !Entities.boss.dead) return { x: IX, z: -168, label: 'Der Wächter' };
  return { x: IX, z: -175, label: 'Artefakt' };
}

// Schwebender 3D-Richtungspfeil über dem Spieler
const navArrow = new THREE.Group();
{
  const mat = new THREE.MeshBasicMaterial({ color: 0xffd76e, transparent: true, opacity: 0.85, depthTest: false });
  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.26, 0.85, 4), mat);
  cone.rotation.x = Math.PI / 2; cone.position.z = 0.35;
  const tail = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.05, 0.5), mat);
  tail.position.z = -0.25;
  navArrow.add(cone, tail);
  navArrow.renderOrder = 999;
  scene.add(navArrow);
}
function updateNavigation(dt) {
  navWP = G.state === 'play' ? currentWaypoint() : null;
  // 3D-Pfeil
  const show = navVisible && navWP && G.state === 'play' && !G.paused;
  if (!show) { navArrow.visible = false; }
  else {
    const dx = navWP.x - Player.pos.x, dz = navWP.z - Player.pos.z;
    const d = Math.hypot(dx, dz);
    navArrow.visible = d > 9;
    if (navArrow.visible) {
      const targetAng = Math.atan2(dx, dz);
      let diff = targetAng - navArrow.rotation.y;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      navArrow.rotation.y += diff * Math.min(1, dt * 5);
      navArrow.position.set(Player.pos.x, Player.pos.y + 3.25 + Math.sin(G.time * 2) * 0.15, Player.pos.z);
    }
  }
  // Minimap + Ziel-Label
  dom.minimapWrap.style.display = navVisible ? 'block' : 'none';
  if (navVisible) miniMap.draw(Player, navWP, G.inTemple, G.time);
}

// ---------- Main-Loop ----------
const clock = new THREE.Clock();
let hudTimer = 0;
function loop() {
  requestAnimationFrame(loop);
  const dt = Math.min(clock.getDelta(), 0.05);

  if (G.state === 'play' && !G.paused) {
    G.time += dt;
    // Input zusammenfassen
    input.forward = !!keys['KeyW']; input.back = !!keys['KeyS'];
    input.left = !!keys['KeyA']; input.right = !!keys['KeyD'];
    input.sprint = !!keys['ShiftLeft'] || !!keys['ShiftRight'];
    input.sneak = !!keys['KeyC'] || !!keys['ControlLeft'];
    input.jump = !!keys['Space'];

    const env = { waterAt, resolveColliders, stormy: World.weather.state === 'storm', bounds: G.inTemple ? Temple.bounds : null };
    Player.update(dt, input, env);
    Entities.update(dt);
    if (!G.inTemple) World.update(dt, Player);
    if (G.inTemple) Temple.update(dt, Player);
    updateSnakeZones(dt);

    // Fluss überquert?
    if (!G.milestones.crossRiver && Player.pos.z < 8) setMilestone('crossRiver');

    // Kamera: Sonne folgt dem Spieler (Shadow-Kamera klein halten)
    if (!G.inTemple) {
      sun.position.set(Player.pos.x + 60, 90, Player.pos.z + 40);
      sun.target.position.set(Player.pos.x, 0, Player.pos.z);
    }

    // Interaktions-Prompt
    const o = nearestInteractable();
    if (o) { dom.prompt.style.display = 'block'; dom.prompt.innerHTML = '<b>[E]</b> ' + o.label; }
    else dom.prompt.style.display = 'none';

    updateNavigation(dt);

    // Flucht-Timer
    if (Temple.escape?.active) {
      dom.timer.style.display = 'block';
      dom.timer.textContent = Math.ceil(Temple.escape.t) + 's';
    } else dom.timer.style.display = 'none';

    flushMessages();
    Player.updateHUD(dom);
  }

  renderer.render(scene, camera);
}
loop();

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
