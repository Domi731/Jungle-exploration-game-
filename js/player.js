// ============================================================
// player.js – Third-Person-Controller, Survival-Stats,
// Inventar/Crafting, Fackel, Machete, Interaktion
// ============================================================
import * as THREE from 'three';
import { clamp, lerp, dist2, G, CHECKPOINTS, writeSave } from './utils.js';

const RECIPES = [
  { id: 'antidote', name: 'Gegengift', cost: { plant: 2 }, desc: 'Heilt Giftwirkung sofort.' },
  { id: 'bandage', name: 'Verband', cost: { plant: 1, vine: 1 }, desc: 'Heilt sofort 35 HP.' },
  { id: 'torchoil', name: 'Fackel-Öl', cost: { wood: 1, vine: 1 }, desc: '+50 Fackel-Brenndauer.' },
  { id: 'machete2', name: 'Machete schärfen', cost: { stone: 2, wood: 1 }, desc: 'Dauerhaft +50% Schaden.', once: true },
];
const ITEM_NAMES = {
  wood: 'Holz', vine: 'Lianen', plant: 'Pflanzen', stone: 'Steine',
  antidote: 'Gegengift',
};

export const Player = {
  // ---------- Zustand ----------
  stats: { hp: 100, sta: 100, hun: 100, breath: 100 },
  inv: { wood: 0, vine: 0, plant: 0, stone: 0, antidote: 0 },
  torchFuel: 80, torchLit: false,
  macheteLvl: 1,
  sneaking: false, sprinting: false, swimming: false, climbing: false, diving: false,
  poison: { dps: 0, t: 0 },
  deadFlag: false,
  attackCd: 0, attackAnim: 0,
  yaw: 0, pitch: 0.35,               // Kamera: Blick Richtung Tempel (-z)
  fallStartY: null,

  // ----------------------------------------------------------
  init(scene, camera, dom) {
    this.scene = scene; this.camera = camera; this.dom = dom;
    this.pos = new THREE.Vector3(0, 2, 122);
    this.vel = new THREE.Vector3();
    this.buildMesh(scene);
    this.torchLight = new THREE.PointLight(0xff9a3c, 0, 13, 1.6);
    this.torchLight.position.set(0.4, 1.6, 0);
    this.mesh.add(this.torchLight);
  },

  buildMesh(scene) {
    const g = new THREE.Group();
    const skin = new THREE.MeshLambertMaterial({ color: 0xc98f6b });
    const cloth = new THREE.MeshLambertMaterial({ color: 0x5a6b4a });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, 0.95, 8), cloth); body.position.y = 1.05;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 8), skin); head.position.y = 1.78;
    const legL = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.7, 6), cloth); legL.position.set(-0.14, 0.35, 0);
    const legR = legL.clone(); legR.position.x = 0.14;
    // Macheten-Arm
    this.armR = new THREE.Group(); this.armR.position.set(0.36, 1.35, 0);
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.55, 6), skin);
    arm.position.y = -0.25;
    this.machete = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.62, 0.16),
      new THREE.MeshLambertMaterial({ color: 0x9aa4ad }));
    this.machete.position.set(0, -0.6, 0.1);
    this.armR.add(arm, this.machete);
    // Fackel-Arm
    this.armL = new THREE.Group(); this.armL.position.set(-0.36, 1.35, 0);
    const arm2 = arm.clone();
    this.torchStick = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 0.7, 5),
      new THREE.MeshLambertMaterial({ color: 0x4a3625 }));
    this.torchStick.position.y = -0.55;
    this.torchFlame = new THREE.Mesh(new THREE.SphereGeometry(0.11, 6, 5),
      new THREE.MeshBasicMaterial({ color: 0xffb347 }));
    this.torchFlame.position.y = -0.92; this.torchFlame.visible = false;
    this.armL.add(arm2, this.torchStick, this.torchFlame);
    g.add(body, head, legL, legR, this.armR, this.armL);
    g.traverse(c => { if (c.isMesh) c.castShadow = true; });
    scene.add(g);
    this.mesh = g; this.legL = legL; this.legR = legR;
  },

  // ----------------------------------------------------------
  addItem(id, n) { this.inv[id] = (this.inv[id] || 0) + n; },

  damage(n, src) {
    if (this.deadFlag || G.state !== 'play') return;
    this.stats.hp -= n;
    if (n > 1) {
      this.dom.dmgFlash.style.opacity = 1;
      setTimeout(() => this.dom.dmgFlash.style.opacity = 0, 90);
      G.shake = Math.max(G.shake, Math.min(0.45, 0.1 + n * 0.015));
    }
    if (this.stats.hp <= 0) { this.stats.hp = 0; this.die(src); }
  },
  heal(n) { this.stats.hp = clamp(this.stats.hp + n, 0, 100); },
  addPoison(dps, dur) {
    this.poison.dps = Math.max(this.poison.dps, dps);
    this.poison.t = Math.max(this.poison.t, dur);
  },
  die(src) {
    this.deadFlag = true; G.state = 'dead'; G.deaths++;
    G.msg('Getötet von: ' + (src || 'Unbekannt'), 'warn');
    document.exitPointerLock();
    this.dom.dead.style.display = 'flex';
  },

  // ---------- Checkpoint ----------
  saveAt(cpId) {
    G.checkpoint = cpId;
    writeSave({
      cp: cpId, inv: { ...this.inv }, torchFuel: this.torchFuel,
      macheteLvl: this.macheteLvl, secrets: G.secrets, time: G.time,
    });
    G.msg('Am Rastplatz gespeichert: ' + CHECKPOINTS[cpId].label, 'good');
    this.heal(40);
    this.poison = { dps: 0, t: 0 };
  },
  respawn() {
    const cp = CHECKPOINTS[G.checkpoint] || CHECKPOINTS.start;
    this.deadFlag = false; G.state = 'play';
    this.stats = { hp: 85, sta: 100, hun: Math.max(60, this.stats.hun), breath: 100 };
    this.poison = { dps: 0, t: 0 };
    G.respawnAt(cp);
  },

  // ----------------------------------------------------------
  update(dt, input, env) {
    const st = this.stats;
    this.attackCd -= dt; this.attackAnim = Math.max(0, this.attackAnim - dt * 4);

    // ---- Survival-Ticks ----
    st.hun = clamp(st.hun - dt * 0.32, 0, 100);
    if (st.hun <= 0) this.damage(1.2 * dt, 'Hunger');
    if (this.poison.t > 0) {
      this.poison.t -= dt;
      this.damage(this.poison.dps * dt, 'Gift');
      this.dom.poisonTint.style.opacity = 1;
      if (this.poison.t <= 0) { this.poison.dps = 0; this.dom.poisonTint.style.opacity = 0; }
    }
    if (this.torchLit) {
      this.torchFuel -= dt * 1.7;
      if (this.torchFuel <= 0) { this.torchFuel = 0; this.toggleTorch(false); G.msg('Die Fackel ist erloschen!', 'warn'); }
    }

    // ---- Zustand: Klettern ----
    this.updateClimb(dt, input, env);
    // ---- Zustand: Schwimmen ----
    const water = env.waterAt(this.pos.x, this.pos.z);
    const depth = water ? water.y - G.heightAt(this.pos.x, this.pos.z) : 0;
    this.swimming = !!water && depth > 1.25 && !this.climbing;
    this.diving = this.swimming && input.sneak;

    if (this.swimming) this.updateSwim(dt, input, water);
    else if (!this.climbing) this.updateWalk(dt, input, env);

    // ---- Atem ----
    const headY = this.pos.y + 1.7;
    if (this.diving && water && headY < water.y) {
      st.breath = clamp(st.breath - dt * 9, 0, 100);
      if (st.breath <= 0) this.damage(8 * dt, 'Ertrinken');
    } else {
      st.breath = clamp(st.breath + dt * 22, 0, 100);
    }

    // ---- Ausdauer-Regen ----
    if (!this.sprinting) st.sta = clamp(st.sta + dt * 11, 0, 100);

    // ---- Mesh-Animation ----
    this.mesh.position.copy(this.pos);
    const speed = Math.hypot(this.vel.x, this.vel.z);
    if (speed > 0.4 && !this.swimming) {
      const t = G.time * (this.sprinting ? 13 : 9);
      this.legL.rotation.x = Math.sin(t) * 0.7;
      this.legR.rotation.x = -Math.sin(t) * 0.7;
      const targetRot = Math.atan2(this.vel.x, this.vel.z);
      let d = targetRot - this.mesh.rotation.y;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      this.mesh.rotation.y += d * Math.min(1, dt * 12);
    } else {
      this.legL.rotation.x *= 0.8; this.legR.rotation.x *= 0.8;
    }
    this.armR.rotation.x = -this.attackAnim * 2.2;
    this.mesh.scale.y = this.sneaking && !this.swimming ? 0.82 : 1;

    // ---- Fackel-Licht ----
    this.torchLight.intensity = this.torchLit ? 16 + Math.sin(G.time * 17) * 3 + Math.random() * 2 : 0;
    this.torchFlame.visible = this.torchLit;

    // ---- Kamera (Third-Person Orbit) ----
    this.updateCamera(dt);
  },

  // ---------- Laufen/Sprinten/Schleichen ----------
  updateWalk(dt, input, env) {
    this.sneaking = input.sneak;
    this.sprinting = input.sprint && !this.sneaking && this.stats.sta > 1 && input.forward;
    if (this.sprinting) this.stats.sta = clamp(this.stats.sta - dt * 13, 0, 100);

    const maxSpd = this.sprinting ? 8 : this.sneaking ? 2.3 : 4.8;
    const accel = env.stormy ? 26 : 46; // Tropensturm: rutschig
    const wish = input.moveDir(maxSpd);
    this.vel.x += (wish.x - this.vel.x) * Math.min(1, accel * dt / maxSpd);
    this.vel.z += (wish.z - this.vel.z) * Math.min(1, accel * dt / maxSpd);

    // Wassertempo (Furt/Sumpf: watend)
    const water = env.waterAt(this.pos.x, this.pos.z);
    if (water && water.type !== 'quicksand') { this.vel.x *= 0.6; this.vel.z *= 0.6; }

    // Gravitation & Sprung
    this.vel.y -= 22 * dt;
    if (input.jump && this.grounded && this.stats.sta >= 12) {
      this.vel.y = 7.6; this.stats.sta -= 12; this.grounded = false;
    }

    // Treibsand (Gefahr 5)
    if (water?.type === 'quicksand') {
      this.vel.x *= 0.4; this.vel.z *= 0.4;
      const sink = G.heightAt(this.pos.x, this.pos.z);
      this.pos.y = Math.max(sink - 1.5, this.pos.y - dt * 0.55);
      if (this.pos.y < sink - 1.0) {
        this.damage(4.5 * dt, 'Treibsand');
        if (Math.random() < dt * 0.5) G.msg('Der Treibsand zieht dich hinab – beweg dich!', 'warn');
      }
    }

    // Horizontale Bewegung + Kollisionen
    const nx = this.pos.x + this.vel.x * dt;
    const nz = this.pos.z + this.vel.z * dt;
    const curH = G.heightAt(this.pos.x, this.pos.z);
    const newH = G.heightAt(nx, nz);
    // Steigungsgrenze: zu steil → blockiert (Klippen!), außer kletternd
    if (newH - this.pos.y > 1.15 && !this.groundedJumpOk(newH)) {
      this.vel.x *= 0.2; this.vel.z *= 0.2;
    } else {
      this.pos.x = nx; this.pos.z = nz;
      env.resolveColliders(this.pos, 0.45);
    }
    // Vertikal
    this.pos.y += this.vel.y * dt;
    const gh = G.heightAt(this.pos.x, this.pos.z);
    if (this.pos.y <= gh) {
      // Fallschaden
      if (this.fallStartY !== null && this.fallStartY - gh > 7.5) {
        this.damage((this.fallStartY - gh - 7.5) * 7, 'Sturz');
      }
      this.pos.y = gh; this.vel.y = 0; this.grounded = true; this.fallStartY = null;
    } else {
      this.grounded = false;
      if (this.fallStartY === null && this.vel.y < 0) this.fallStartY = this.pos.y - this.vel.y * dt;
    }
    // Weltgrenzen (im Tempel gelten die Innenraum-Bounds, nicht die Dschungelgrenzen)
    if (env.bounds) {
      this.pos.x = clamp(this.pos.x, env.bounds.x0, env.bounds.x1);
      this.pos.z = clamp(this.pos.z, env.bounds.z0, env.bounds.z1);
    } else {
      this.pos.x = clamp(this.pos.x, -205, 205);
      this.pos.z = clamp(this.pos.z, -195, 205);
    }
  },
  groundedJumpOk() { return false; },

  // ---------- Schwimmen/Tauchen ----------
  updateSwim(dt, input, water) {
    this.grounded = false; this.fallStartY = null;
    const wish = input.moveDir(2.6);
    this.vel.x += (wish.x - this.vel.x) * Math.min(1, dt * 4);
    this.vel.z += (wish.z - this.vel.z) * Math.min(1, dt * 4);
    if (water.push) { this.vel.x += water.push.x * dt * 2.2; } // Strömung!
    // Auftrieb / Tauchen
    const surfaceY = water.y - 0.85;
    const targetY = this.diving ? G.heightAt(this.pos.x, this.pos.z) + 0.4 : surfaceY;
    this.vel.y += (targetY - this.pos.y) * dt * (this.diving ? 14 : 8);
    this.vel.y *= 0.9;
    this.pos.add(this.vel.clone().multiplyScalar(dt));
    if (water.type === 'swamp' && !this.diving) {
      // Giftiger Sumpf (Gefahr 2)
      this.damage(2.6 * dt, 'Giftsumpf');
      this.addPoison(1.5, 3);
    }
  },

  // ---------- Klettern an Ranken/Vorsprüngen ----------
  updateClimb(dt, input, env) {
    if (this.climbing) {
      const v = this.climbVol;
      this.vel.set(0, 0, 0);
      if (input.forward) this.pos.y += 2.4 * dt;
      if (input.back) this.pos.y -= 2.4 * dt;
      this.pos.y = clamp(this.pos.y, v.y0, v.y1);
      if (input.jump) { this.climbing = false; this.vel.y = 5; return; }
      if (this.pos.y >= v.y1 - 0.05) { this.climbing = false; this.vel.y = 3; }
      if (this.pos.y <= v.y0 + 0.05 && !input.forward) this.climbing = false;
      if (dist2(this.pos.x, this.pos.z, v.x, v.z) > v.r * 1.8) this.climbing = false;
      return;
    }
    if (!this.grounded && this.vel.y < 1) return;
    if (!input.forward) return;
    for (const v of G.climbVolumes) {
      if (dist2(this.pos.x, this.pos.z, v.x, v.z) < v.r && this.pos.y >= v.y0 - 0.5 && this.pos.y < v.y1) {
        this.climbing = true; this.climbVol = v; this.vel.set(0, 0, 0);
        this.pos.x += (v.x - this.pos.x) * 0.5; this.pos.z += (v.z - this.pos.z) * 0.5;
        G.msg('Klettern… (W/S, Leertaste zum Abspringen)');
        return;
      }
    }
  },

  // ---------- Macheten-Angriff ----------
  attack() {
    if (this.attackCd > 0 || this.deadFlag) return;
    this.attackCd = 0.55; this.attackAnim = 1;
    const dmg = this.macheteLvl > 1 ? 30 : 20;
    const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
    let hit = false;
    for (const e of G.entities.list) {
      if (e.dead || e.state === 'dormant') continue;
      if (e.area === 'jungle' && G.inTemple) continue;
      if (e.area === 'temple' && !G.inTemple) continue;
      const dx = e.pos.x - this.pos.x, dz = e.pos.z - this.pos.z;
      const d = Math.hypot(dx, dz);
      if (d < 2.6 && (dx * fx + dz * fz) / (d || 1) > 0.25) {
        e.takeDamage(dmg); hit = true;
      }
    }
    if (!hit && !G.inTemple) G.shake = Math.max(G.shake, 0.03);
  },

  // ---------- Fackel ----------
  toggleTorch(force) {
    const next = force !== undefined ? force : !this.torchLit;
    if (next && this.torchFuel <= 0) { G.msg('Kein Fackel-Öl übrig!', 'warn'); return; }
    this.torchLit = next;
  },

  // ---------- Quick-Use ----------
  eatPlant() {
    if (this.inv.plant <= 0) { G.msg('Keine Pflanzen im Inventar.', 'warn'); return; }
    this.inv.plant--;
    this.stats.hun = clamp(this.stats.hun + 26, 0, 100);
    this.heal(5);
    G.msg('Pflanze gegessen (+Hunger, +5 HP)', 'good');
  },
  useAntidote() {
    if (this.inv.antidote <= 0) { G.msg('Kein Gegengift! (Crafting: 2 Pflanzen)', 'warn'); return; }
    if (this.poison.t <= 0) { G.msg('Du bist nicht vergiftet.'); return; }
    this.inv.antidote--;
    this.poison = { dps: 0, t: 0 };
    this.dom.poisonTint.style.opacity = 0;
    G.msg('Gegengift eingenommen – das Gift ist geheilt.', 'good');
  },

  // ---------- Crafting ----------
  canCraft(r) {
    if (r.once && r.id === 'machete2' && this.macheteLvl > 1) return false;
    return Object.entries(r.cost).every(([k, v]) => this.inv[k] >= v);
  },
  craft(id) {
    const r = RECIPES.find(x => x.id === id);
    if (!r || !this.canCraft(r)) return;
    for (const [k, v] of Object.entries(r.cost)) this.inv[k] -= v;
    if (id === 'antidote') { this.inv.antidote++; G.msg('Gegengift hergestellt.', 'good'); }
    if (id === 'bandage') { this.heal(35); G.msg('Verband angelegt (+35 HP).', 'good'); }
    if (id === 'torchoil') { this.torchFuel = clamp(this.torchFuel + 50, 0, 160); G.msg('Fackel-Öl aufgefüllt.', 'good'); }
    if (id === 'machete2') { this.macheteLvl = 2; G.msg('Die Machete ist rasiermesserscharf! (+Schaden)', 'good'); }
  },

  // ---------- Kamera ----------
  updateCamera(dt) {
    const dist = 5.6;
    const ox = Math.sin(this.yaw) * Math.cos(this.pitch);
    const oz = Math.cos(this.yaw) * Math.cos(this.pitch);
    const oy = Math.sin(this.pitch);
    const eyeY = this.pos.y + 1.7;
    // Kamera-Kollision: Orbit-Strahl abtasten und Abstand verkürzen,
    // damit die Kamera nicht in Terrain/Hänge eintaucht (Clipping).
    let d = dist;
    for (let i = 1; i <= 5; i++) {
      const t = dist * i / 5;
      const gh = G.heightAt(this.pos.x + ox * t, this.pos.z + oz * t) + 0.35;
      if (eyeY + oy * t < gh) d = Math.min(d, t - 0.6);
    }
    d = clamp(d, 1.2, dist);
    // Abstand glätten → kein Poppen/Ruckeln an Hängen
    this.camDist = this.camDist === undefined ? d : lerp(this.camDist, d, Math.min(1, dt * 12));
    const cd = this.camDist;
    const cx = this.pos.x + ox * cd;
    const cz = this.pos.z + oz * cd;
    const cy = eyeY + oy * cd;
    this.camera.position.set(cx, Math.max(cy, G.heightAt(cx, cz) + 0.4), cz);
    this.camera.lookAt(this.pos.x, this.pos.y + 1.6, this.pos.z);
    // Shake: sanfte Sinus-Schwingung statt Weißes Rauschen → kein Flackern
    if (G.shake > 0.01) {
      const s = G.shake * 0.5;
      this.camera.position.x += Math.sin(G.time * 61) * s;
      this.camera.position.y += Math.sin(G.time * 47 + 1.7) * s * 0.8;
      G.shake = Math.max(0, G.shake - dt * 1.4);
    }
  },

  // ---------- UI ----------
  updateHUD(dom) {
    const st = this.stats;
    dom.hp.style.width = st.hp + '%';
    dom.sta.style.width = st.sta + '%';
    dom.hun.style.width = st.hun + '%';
    dom.br.style.width = st.breath + '%';
    dom.brWrap.style.display = (this.swimming || st.breath < 99) ? 'block' : 'none';
    dom.torchWrap.style.display = this.torchLit || this.torchFuel < 80 ? 'block' : 'none';
    dom.torch.style.width = clamp(this.torchFuel / 1.6, 0, 100) + '%';
    dom.invrows.innerHTML =
      Object.entries(this.inv).filter(([, v]) => v > 0)
        .map(([k, v]) => `<div class="row"><span>${ITEM_NAMES[k]}</span><span>${v}</span></div>`).join('')
      + `<div class="row"><span>Fackel-Öl</span><span>${Math.ceil(this.torchFuel)}s</span></div>`
      + `<div class="row"><span>Machete</span><span>${this.macheteLvl > 1 ? 'scharf' : 'normal'}</span></div>`;
  },
};

export { RECIPES };
