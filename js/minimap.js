// ============================================================
// minimap.js – Echtzeit-Minimap (Canvas-Overlay) mit Basis-
// Karten für Dschungel & Tempel und dynamischen Markern
// ============================================================
import { G } from './utils.js';
import { World, TEMPLE_DOOR, TRAIL } from './world.js';
import { Temple, IX } from './temple.js';

const W = 200, H = 196;

// Projektionen (Norden = -z = oben)
const S_J = W / 410;                                  // Dschungel: x∈[-205,205], z∈[-195,205]
const projJ = (x, z) => [(x + 205) * S_J, (z + 195) * S_J];
const S_T = H / 195;                                  // Tempel: lx∈[-20,20], z∈[-185,10]
const projT = (x, z) => [W / 2 + (x - IX) * S_T, (z + 185) * S_T];

export class MiniMap {
  constructor(canvas, labelEl) {
    this.ctx = canvas.getContext('2d');
    this.labelEl = labelEl;
    this.baseJungle = this.buildJungleBase();
    this.baseTemple = this.buildTempleBase();
  }

  // ---------- Dschungel-Basiskarte (einmal gerendert) ----------
  buildJungleBase() {
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(W, H);
    for (let py = 0; py < H; py++) {
      for (let px = 0; px < W; px++) {
        const x = px / S_J - 205, z = py / S_J - 195;
        const h = World.heightAt(x, z);
        const w = World.waterAt(x, z);
        let r, g, b;
        if (w?.type === 'river') { r = 42; g = 90; b = 114; }
        else if (w?.type === 'swamp') { r = 66; g = 79; b = 42; }
        else if (w?.type === 'quicksand') { r = 168; g = 152; b = 100; }
        else if (h > 4.6) { r = 111; g = 111; b = 104; }             // Fels/Plateau
        else if (h > 3.4) { r = 92; g = 106; b = 78; }               // Kamm
        else if (h < -0.3) { r = 106; g = 104; b = 76; }             // Flussbett-Ufer
        else {
          const t = ((x * 13 + z * 7) % 9 + 9) % 9 / 9;              // leichte Variation
          r = 44 + t * 14; g = 88 + t * 16; b = 36 + t * 10;
        }
        const i = (py * W + px) * 4;
        img.data[i] = r; img.data[i + 1] = g; img.data[i + 2] = b; img.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    // Trampelpfad einzeichnen
    ctx.strokeStyle = 'rgba(214,186,122,0.85)';
    ctx.lineWidth = 2; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.beginPath();
    TRAIL.forEach(([x, z], i) => {
      const [px, py] = projJ(x, z);
      i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
    });
    ctx.stroke();
    return c;
  }

  // ---------- Tempel-Basiskarte aus den Raum-Böden ----------
  buildTempleBase() {
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#0d0b09';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#6b6152';
    for (const f of Temple.floors) {
      if (f.circle) {
        const [px, py] = projT(f.circle.cx, f.circle.cz);
        ctx.beginPath();
        ctx.arc(px, py, f.circle.r * S_T, 0, Math.PI * 2);
        ctx.fill();
      } else {
        const [x0, y0] = projT(f.x0, f.z0);
        const [x1, y1] = projT(f.x1, f.z1);
        ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
      }
    }
    // Abgrund & Gruben dunkel
    ctx.fillStyle = '#141110';
    const ch = Temple.chasm;
    if (ch) {
      const [x0, y0] = projT(ch.x0, ch.z0);
      const [x1, y1] = projT(ch.x1, ch.z1);
      ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    }
    // Unterirdischer Fluss
    const rv = Temple.riverRect;
    if (rv) {
      ctx.fillStyle = '#2a5a72';
      const [x0, y0] = projT(rv.x0, rv.z0);
      const [x1, y1] = projT(rv.x1, rv.z1);
      ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    }
    return c;
  }

  // ---------- Projektion je nach Gebiet ----------
  proj(x, z, inTemple) { return inTemple ? projT(x, z) : projJ(x, z); }

  // ---------- Pro-Frame-Rendering ----------
  draw(player, waypoint, inTemple, time) {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(inTemple ? this.baseTemple : this.baseJungle, 0, 0);

    // ---- Landmarken ----
    if (!inTemple) {
      // Tempeltor
      const [tx, ty] = projJ(TEMPLE_DOOR.x, TEMPLE_DOOR.z);
      ctx.fillStyle = '#ffd76e';
      ctx.fillRect(tx - 4, ty - 4, 8, 8);
      ctx.strokeStyle = '#7a5a10'; ctx.strokeRect(tx - 4, ty - 4, 8, 8);
      // Lagerfeuer-Checkpoints
      for (const f of World.campfires) {
        const [px, py] = projJ(f.pos.x, f.pos.z);
        ctx.fillStyle = '#ff8c2a';
        ctx.beginPath(); ctx.arc(px, py, 3, 0, Math.PI * 2); ctx.fill();
      }
      // Baumstamm-Brücke über der Furt (nach Fällung)
      if (World.bridge && World.bridge.walkable) {
        const [bx, by0] = projJ(World.bridge.x, World.bridge.z0);
        const [, by1] = projJ(World.bridge.x, World.bridge.z1);
        ctx.strokeStyle = '#8a5a2a'; ctx.lineWidth = 3; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(bx, by0); ctx.lineTo(bx, by1); ctx.stroke();
      } else if (World.fell) {
        // Riesenbaum (fällbar) bzw. treibender Stamm
        const [mx, my] = projJ(World.fell.group.position.x, World.fell.group.position.z);
        ctx.fillStyle = World.bridge.state === 'stand' ? '#ffe89a' : '#c98a3a';
        ctx.beginPath(); ctx.arc(mx, my, 3, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.stroke();
      }
    } else {
      // Altäre & Ausgang
      for (const o of G.interactables) {
        if (o.area !== 'temple') continue;
        const altar = o.id.startsWith('altar_');
        const exit = o.id === 'exitTemple';
        if (!altar && !exit) continue;
        const [px, py] = projT(o.pos.x, o.pos.z);
        ctx.fillStyle = exit ? '#8fd8ff' : '#ffd76e';
        ctx.beginPath(); ctx.arc(px, py, 2.6, 0, Math.PI * 2); ctx.fill();
      }
    }

    // ---- Wegpunkt (pulsierender Marker) ----
    if (waypoint) {
      const [wx, wy] = this.proj(waypoint.x, waypoint.z, inTemple);
      const pulse = 1 + Math.sin(time * 5) * 0.3;
      ctx.save();
      ctx.translate(wx, wy);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = 'rgba(255,215,110,0.95)';
      ctx.fillRect(-4 * pulse, -4 * pulse, 8 * pulse, 8 * pulse);
      ctx.strokeStyle = 'rgba(120,85,15,0.9)';
      ctx.strokeRect(-4 * pulse, -4 * pulse, 8 * pulse, 8 * pulse);
      ctx.restore();
      if (this.labelEl) this.labelEl.textContent = '◈ ZIEL: ' + (waypoint.label || 'Wegpunkt');
    } else if (this.labelEl) {
      this.labelEl.textContent = '';
    }

    // ---- Spieler (Orientierungspfeil) ----
    const [px, py] = this.proj(player.pos.x, player.pos.z, inTemple);
    const fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw); // Blickrichtung in (x,z)
    const ang = Math.atan2(fx, -fz);                              // …als Screen-Winkel (oben = 0)
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(ang);
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = 'rgba(0,0,0,0.7)';
    ctx.beginPath();
    ctx.moveTo(0, -6); ctx.lineTo(4, 5); ctx.lineTo(0, 2.4); ctx.lineTo(-4, 5);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.restore();

    // ---- Norden-Indikator ----
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.font = 'bold 10px sans-serif';
    ctx.fillText('N', 6, 12);
    ctx.beginPath(); ctx.moveTo(9.5, 15); ctx.lineTo(12, 21); ctx.lineTo(7, 21);
    ctx.closePath(); ctx.fill();
  }
}
