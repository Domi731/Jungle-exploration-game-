// ============================================================
// entities.js – KI-Gegner mit State-Machine
// (Patrol → Alert → Chase → Attack) für Dschungel & Tempel
// ============================================================
import * as THREE from 'three';
import { mulberry32, clamp, dist2, G } from './utils.js';

const R = mulberry32(99);

// Standard-Gegner: exakt 2 Macheten-Treffer
// (Basis-Machete 20 → 20+20=40; geschärft 30 → 30+30=60 ≥ 40, erster Treffer überlebt)
const STD_HP = 40;

// ============================================================
// Basis-Gegner
// ============================================================
class Enemy {
  constructor(o) {
    Object.assign(this, {
      type: 'enemy', hp: 50, speed: 3, dmg: 10, detect: 14, detectSneak: 7,
      attackRange: 2.1, attackCd: 1.3, area: 'jungle',
      waypoints: [], alertTime: 0.8,
    }, o);
    this.state = this.waypoints.length ? 'patrol' : 'idle';
    this.wpIndex = 0; this.cd = 0; this.dead = false;
    this.vel = new THREE.Vector3();
    this.pos = this.mesh.position;
    this.home = this.pos.clone();
    this.flash = 0;
  }
  get distToPlayer() { return dist2(this.pos.x, this.pos.z, G.player.pos.x, G.player.pos.z); }

  takeDamage(n) {
    if (this.dead) return;
    this.hp -= n; this.flash = 0.15;
    if (this.hp <= 0) this.die();
    else if (this.state === 'patrol' || this.state === 'idle') this.enterAlert();
  }
  die() {
    this.dead = true; G.kills++;
    G.msg(this.deathMsg || 'Gegner besiegt.', 'good');
    // Versinken/Verblassen
    this.deathT = 1.2;
  }
  enterAlert() { this.state = 'alert'; this.alertT = this.alertTime; }

  moveToward(tx, tz, dt, speed = this.speed) {
    const dx = tx - this.pos.x, dz = tz - this.pos.z;
    const d = Math.hypot(dx, dz) || 1;
    this.pos.x += (dx / d) * speed * dt;
    this.pos.z += (dz / d) * speed * dt;
    this.mesh.rotation.y = Math.atan2(dx, dz);
  }

  baseUpdate(dt) {
    const p = G.player;
    if (this.dead) {
      this.deathT -= dt;
      this.mesh.position.y -= dt * 0.8;
      this.mesh.rotation.z += dt;
      if (this.deathT <= 0) { G.scene.remove(this.mesh); this.removed = true; }
      return;
    }
    if (this.flash > 0) {
      this.flash -= dt;
      this.mesh.traverse(c => { if (c.material?.emissive) c.material.emissive.setHex(0xaa2222); });
    } else {
      this.mesh.traverse(c => { if (c.material?.emissive && c.userData.baseEmissive === undefined) c.material.emissive.setHex(0x000000); });
    }
    this.cd -= dt;
    if (this.area === 'jungle' && G.inTemple) return;
    if (this.area === 'temple' && !G.inTemple) return;
    if (this.distToPlayer > 95) return;
    this.think(dt, p);
    this.snapToGround();
  }
  snapToGround() {
    const gh = this.groundY !== undefined ? this.groundY : G.heightAt(this.pos.x, this.pos.z);
    this.pos.y = gh;
  }
  tryAttack(p) {
    if (this.cd <= 0 && this.distToPlayer < this.attackRange) {
      this.cd = this.attackCd;
      p.damage(this.dmg, this.attackLabel || this.type);
      return true;
    }
    return false;
  }
  think(dt, p) {
    // Standard-FSM
    const seen = this.distToPlayer < (p.sneaking ? this.detectSneak : this.detect) && !p.deadFlag;
    switch (this.state) {
      case 'idle':
        if (seen) this.enterAlert();
        break;
      case 'patrol': {
        const wp = this.waypoints[this.wpIndex];
        this.moveToward(wp[0], wp[1], dt, this.speed * 0.55);
        if (dist2(this.pos.x, this.pos.z, wp[0], wp[1]) < 1.2)
          this.wpIndex = (this.wpIndex + 1) % this.waypoints.length;
        if (seen) this.enterAlert();
        break;
      }
      case 'alert':
        this.alertT -= dt;
        this.mesh.rotation.y = Math.atan2(p.pos.x - this.pos.x, p.pos.z - this.pos.z);
        if (this.alertT <= 0) this.state = seen ? 'chase' : (this.waypoints.length ? 'patrol' : 'idle');
        break;
      case 'chase':
        if (this.distToPlayer > this.detect * 2.2) { this.state = this.waypoints.length ? 'patrol' : 'idle'; break; }
        this.moveToward(p.pos.x, p.pos.z, dt, this.speed);
        if (this.tryAttack(p)) this.state = 'attack';
        break;
      case 'attack':
        this.mesh.rotation.y = Math.atan2(p.pos.x - this.pos.x, p.pos.z - this.pos.z);
        if (this.cd <= 0) this.state = 'chase';
        break;
    }
  }
}

// ============================================================
// Mesh-Builder (Primitive Figuren)
// ============================================================
function humanoid(bodyC, headC, scale = 1) {
  const g = new THREE.Group();
  const mat = new THREE.MeshLambertMaterial({ color: bodyC });
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.7, 1.1, 0.4), mat); body.position.y = 1.15;
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.42, 0.42), new THREE.MeshLambertMaterial({ color: headC })); head.position.y = 2.0;
  const legL = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.75, 0.26), mat); legL.position.set(-0.2, 0.38, 0);
  const legR = legL.clone(); legR.position.x = 0.2;
  g.add(body, head, legL, legR);
  g.scale.setScalar(scale);
  g.traverse(c => { if (c.isMesh) c.castShadow = true; });
  return g;
}
function quadruped(bodyC, scale = 1) {
  const g = new THREE.Group();
  const mat = new THREE.MeshLambertMaterial({ color: bodyC });
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.55, 1.5), mat); body.position.y = 0.75;
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.42, 0.5), mat); head.position.set(0, 0.95, 0.95);
  g.add(body, head);
  for (const [x, z] of [[-0.22, 0.5], [0.22, 0.5], [-0.22, -0.5], [0.22, -0.5]]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.6, 0.16), mat);
    leg.position.set(x, 0.3, z); g.add(leg);
  }
  g.scale.setScalar(scale);
  g.traverse(c => { if (c.isMesh) c.castShadow = true; });
  return g;
}

// ============================================================
// Gegner-Fabriken
// ============================================================
function makeJaguar(x, z, waypoints) {
  const mesh = quadruped(0xc98a3a, 1.15);
  // Rosetten-Andeutung: dunkle Punkte übers Material
  mesh.position.set(x, 0, z);
  return new Enemy({
    type: 'jaguar', mesh, hp: STD_HP, speed: 7.2, dmg: 14, detect: 17, detectSneak: 7.5,
    attackCd: 1.35, waypoints, attackLabel: 'Jaguar',
    deathMsg: 'Der Jaguar ist erlegt.',
  });
}
function makeGuardian(x, z, waypoints) {
  const mesh = humanoid(0x6b4f35, 0x8a6a4a, 1.05);
  const spear = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 2.2, 5),
    new THREE.MeshLambertMaterial({ color: 0x9a7a4a }));
  spear.position.set(0.45, 1.3, 0); mesh.add(spear);
  mesh.position.set(x, 0, z);
  return new Enemy({
    type: 'guardian', mesh, hp: STD_HP, speed: 4.6, dmg: 12, detect: 16, detectSneak: 7,
    waypoints, attackLabel: 'Wächter-Speer',
    deathMsg: 'Der Wächter geht zu Boden.',
  });
}
function makeSnake(x, z) {
  const g = new THREE.Group();
  const mat = new THREE.MeshLambertMaterial({ color: 0x4a7a2a });
  for (let i = 0; i < 5; i++) {
    const s = new THREE.Mesh(new THREE.SphereGeometry(0.16 - i * 0.018, 6, 5), mat);
    s.position.set(Math.sin(i * 0.9) * 0.22, 0.12, i * 0.22);
    g.add(s);
  }
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.14, 6, 5), new THREE.MeshLambertMaterial({ color: 0x5a8a30 }));
  head.position.set(0, 0.2, -0.2); g.add(head);
  g.position.set(x, 0, z);
  g.visible = false; // versteckt im Unterholz
  return new Enemy({
    type: 'snake', mesh: g, hp: STD_HP, speed: 0, dmg: 10, detect: 0, detectSneak: 0,
    attackLabel: 'Giftschlange', deathMsg: 'Die Schlange ist erledigt.',
  });
}
function makeCroc(x, z, waypoints, groundY = -2.5) {
  const g = new THREE.Group();
  const mat = new THREE.MeshLambertMaterial({ color: 0x3a5a30 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.5, 2.6), mat); body.position.y = 0.3;
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.35, 1.0), mat); head.position.set(0, 0.3, 1.6);
  const tail = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.3, 1.3), mat); tail.position.set(0, 0.28, -1.8);
  g.add(body, head, tail);
  g.position.set(x, groundY, z);
  const e = new Enemy({
    type: 'croc', mesh: g, hp: STD_HP, speed: 3.4, dmg: 16, detect: 9, detectSneak: 9,
    waypoints, attackRange: 2.6, attackLabel: 'Krokodil',
    deathMsg: 'Das Krokodil versinkt im Wasser.',
  });
  e.groundY = groundY;
  e.think = function (dt, p) {
    // greift nur schwimmende Spieler an
    if (!p.swimming) {
      if (this.waypoints.length) {
        const wp = this.waypoints[this.wpIndex];
        this.moveToward(wp[0], wp[1], dt, this.speed * 0.5);
        if (dist2(this.pos.x, this.pos.z, wp[0], wp[1]) < 1) this.wpIndex = (this.wpIndex + 1) % this.waypoints.length;
      }
      return;
    }
    Enemy.prototype.think.call(this, dt, p);
  };
  return e;
}
function makeSkeleton(x, z, roomZ0, roomZ1) {
  const mesh = humanoid(0xb9b2a0, 0xd8d2c0, 1);
  mesh.position.set(x, 0, z);
  const e = new Enemy({
    type: 'skeleton', mesh, hp: STD_HP, speed: 3.6, dmg: 11, detect: 13, detectSneak: 8,
    area: 'temple', attackLabel: 'Knochenklinge',
    deathMsg: 'Das Skelett zerfällt zu Staub.',
  });
  e.state = 'dormant';
  e.think = function (dt, p) {
    if (this.state === 'dormant') {
      if (p.pos.z < roomZ0 && p.pos.z > roomZ1) { this.state = 'chase'; G.msg('Die Wächter-Skelette erwachen!', 'warn'); }
      return;
    }
    Enemy.prototype.think.call(this, dt, p);
  };
  return e;
}
function makeStatue(x, z) {
  const g = new THREE.Group();
  const mat = new THREE.MeshLambertMaterial({ color: 0x8a8070 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(1.2, 2.2, 0.9), mat); body.position.y = 1.5;
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.8, 0.8), mat); head.position.y = 3.0;
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0x332211 });
  const e1 = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.1, 0.05), eyeMat); e1.position.set(-0.2, 3.1, 0.41);
  const e2 = e1.clone(); e2.position.x = 0.2;
  g.add(body, head, e1, e2);
  g.position.set(x, 0, z);
  g.traverse(c => { if (c.isMesh) c.castShadow = true; });
  const e = new Enemy({
    type: 'statue', mesh: g, hp: STD_HP, speed: 2.6, dmg: 18, detect: 30, detectSneak: 30,
    area: 'temple', attackCd: 1.8, attackLabel: 'Steinfaust',
    deathMsg: 'Die Statue zerbricht!',
  });
  e.state = 'dormant';
  e.eyeMat = eyeMat;
  e.activate = function () { this.state = 'chase'; this.eyeMat.color.setHex(0xff3311); G.msg('Die Statue erwacht – Lichtreflexion fehlgeschlagen!', 'warn'); };
  e.think = function (dt, p) { if (this.state !== 'dormant') Enemy.prototype.think.call(this, dt, p); };
  return e;
}

// ---------- Endboss: Der uralte Wächter ----------
function makeBoss(x, z) {
  const g = new THREE.Group();
  const mat = new THREE.MeshLambertMaterial({ color: 0x55483c });
  const gold = new THREE.MeshLambertMaterial({ color: 0xc9a24a, emissive: 0x221503 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(2.0, 2.8, 1.4), mat); body.position.y = 2.4;
  const head = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.0, 1.0), mat); head.position.y = 4.4;
  const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.6, 0.5, 8), gold); crown.position.y = 5.1;
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0x44ff66 });
  const e1 = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.12, 0.06), eyeMat); e1.position.set(-0.28, 4.5, 0.52);
  const e2 = e1.clone(); e2.position.x = 0.28;
  const armL = new THREE.Mesh(new THREE.BoxGeometry(0.55, 2.2, 0.55), mat); armL.position.set(-1.35, 2.6, 0);
  const armR = armL.clone(); armR.position.x = 1.35;
  g.add(body, head, crown, e1, e2, armL, armR);
  g.traverse(c => { if (c.isMesh) c.castShadow = true; });
  g.position.set(x, 0, z);

  const e = new Enemy({
    type: 'boss', mesh: g, hp: 300, speed: 3.2, dmg: 22, detect: 40, detectSneak: 40,
    area: 'temple', attackCd: 2.0, attackRange: 3.4, attackLabel: 'Wächter-Faust',
    deathMsg: 'Der uralte Wächter stürzt – das Artefakt ist frei!',
  });
  e.state = 'dormant';
  e.phase = 1; e.eyeMat = eyeMat;
  e.telegraph = null; e.shockwaves = [];

  e.activate = function () {
    if (this.state !== 'dormant') return;
    this.state = 'chase';
    G.msg('DER URALTE WÄCHTER ERWACHT!', 'warn');
    G.shake = 0.6;
  };

  e.think = function (dt, p) {
    if (this.state === 'dormant') return;
    // Phasenwechsel bei HP-Schwellen
    if (this.phase === 1 && this.hp <= 200) { this.phase = 2; this.speed = 4.2; this.eyeMat.color.setHex(0xffaa22); G.msg('Der Wächter wird schneller – Phase 2!', 'warn'); }
    if (this.phase === 2 && this.hp <= 100) { this.phase = 3; this.speed = 5.2; this.eyeMat.color.setHex(0xff2211); G.msg('Der Wächter rast – Phase 3!', 'warn'); }

    // Schockwellen ab Phase 2
    if (this.phase >= 2) {
      this.shockCd = (this.shockCd || 6) - dt;
      if (this.shockCd <= 0 && this.distToPlayer > 5) {
        this.shockCd = this.phase === 3 ? 4 : 6.5;
        this.spawnShockwave();
      }
    }
    // Telegrafierter Slam-Angriff
    if (this.telegraph) {
      this.telegraph.t -= dt;
      const tg = this.telegraph;
      tg.ring.scale.setScalar(1 + (0.8 - tg.t) * 4);
      tg.ring.material.opacity = 0.25 + tg.t * 0.5;
      if (tg.t <= 0) {
        G.scene.remove(tg.ring);
        G.shake = Math.max(G.shake, 0.5);
        if (dist2(p.pos.x, p.pos.z, tg.x, tg.z) < 4.6) p.damage(18, 'Erschütterungs-Slam');
        this.telegraph = null;
      }
      return;
    }
    if (this.distToPlayer < 4.4 && this.cd <= 0) {
      // Slam telegraphen
      this.cd = this.attackCd * (this.phase === 3 ? 0.6 : 1);
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.5, 4.6, 24),
        new THREE.MeshBasicMaterial({ color: 0xff4422, transparent: true, opacity: 0.6, side: THREE.DoubleSide }));
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(p.pos.x, G.heightAt(p.pos.x, p.pos.z) + 0.15, p.pos.z);
      G.scene.add(ring);
      this.telegraph = { t: 0.8, ring, x: p.pos.x, z: p.pos.z };
      return;
    }
    Enemy.prototype.think.call(this, dt, p);
  };

  e.spawnShockwave = function () {
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.8, 1.3, 28),
      new THREE.MeshBasicMaterial({ color: 0xffaa33, transparent: true, opacity: 0.8, side: THREE.DoubleSide }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(this.pos.x, 0.2, this.pos.z);
    G.scene.add(ring);
    this.shockwaves.push({ ring, r: 1, hit: false });
  };

  const baseUpdate = e.baseUpdate;
  e.update = function (dt) {
    baseUpdate.call(this, dt);
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const s = this.shockwaves[i];
      s.r += dt * 9;
      s.ring.scale.setScalar(s.r);
      s.ring.material.opacity = Math.max(0, 0.8 - s.r / 14);
      const d = dist2(G.player.pos.x, G.player.pos.z, this.pos.x, this.pos.z);
      if (!s.hit && Math.abs(d - s.r) < 1.1) { s.hit = true; G.player.damage(14, 'Schockwelle'); }
      if (s.r > 15) { G.scene.remove(s.ring); this.shockwaves.splice(i, 1); }
    }
  };
  return e;
}

// ============================================================
// Manager
// ============================================================
export const Entities = {
  list: [],
  add(e) { this.list.push(e); G.scene.add(e.mesh); return e; },
  update(dt) {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const e = this.list[i];
      e.update ? e.update(dt) : e.baseUpdate(dt);
      if (e.removed) this.list.splice(i, 1);
    }
  },
  clear() { this.list.length = 0; },

  // ---------- Dschungel-Besatzung ----------
  populateJungle() {
    // Gefahr 3: Jaguar zwischen Fluss und Kamm
    this.add(makeJaguar(-10, -5, [[-18, -8], [8, -12], [16, 6], [-6, 10]]));
    // Gefahr 9: Wächter-Patrouille am Tempel-Pass
    this.add(makeGuardian(-8, -70, [[-8, -70], [8, -70], [8, -60], [-8, -60]]));
    this.add(makeGuardian(6, -64, [[6, -64], [-6, -76], [-12, -62]]));
    // Gefahr 4: Giftschlangen im Unterholz
    this.add(makeSnake(-14, 78));
    this.add(makeSnake(26, 40));
    this.add(makeSnake(-30, 22));
  },
  // ---------- Tempel-Besatzung ----------
  populateTemple(IX) {
    // Gefahr 7 (Tempel): Krokodile im unterirdischen Fluss (lokale Koordinaten)
    this.add(makeCroc(IX - 3, -115, [[IX - 4, -115], [IX + 4, -115]], -2.5));
    this.add(makeCroc(IX + 2, -113.5, [[IX + 4, -113.5], [IX - 4, -113.5]], -2.5));
    // Gefahr 8: Wach-Skelette an der Schlüsselkreuzung
    this.add(makeSkeleton(IX - 3, -129, -122, -136));
    this.add(makeSkeleton(IX + 3, -131, -122, -136));
    // Gefahr 6: Spiegel-Wächter-Statue (wird bei Fehlreflexion aktiviert)
    this.statue = this.add(makeStatue(IX + 4, -100));
    // Gefahr 10: Endboss
    this.boss = this.add(makeBoss(IX, -168));
  },
};
