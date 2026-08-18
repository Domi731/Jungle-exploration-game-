// ============================================================
// utils.js – Noise, RNG, Mathe-Helfer, globaler Spielzustand G
// ============================================================
import * as THREE from 'three';

// ---- deterministischer RNG (mulberry32) ----
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- hash-basiertes 2D-Wertrauschen ----
function hash2(ix, iy, seed) {
  let n = ix * 374761393 + iy * 668265263 + seed * 144665;
  n = (n ^ (n >> 13)) * 1274126177;
  n = n ^ (n >> 16);
  return ((n >>> 0) % 100000) / 100000;
}
const smooth = t => t * t * (3 - 2 * t);

export class Noise2 {
  constructor(seed = 1) { this.seed = seed; }
  get(x, y) {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = smooth(x - ix), fy = smooth(y - iy);
    const a = hash2(ix, iy, this.seed), b = hash2(ix + 1, iy, this.seed);
    const c = hash2(ix, iy + 1, this.seed), d = hash2(ix + 1, iy + 1, this.seed);
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  }
  fbm(x, y, oct = 4, lac = 2, gain = 0.5) {
    let amp = 1, f = 1, sum = 0, norm = 0;
    for (let i = 0; i < oct; i++) {
      sum += amp * this.get(x * f, y * f);
      norm += amp; amp *= gain; f *= lac;
    }
    return sum / norm;
  }
}

// ---- Mathe ----
export const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
export const dist2 = (ax, az, bx, bz) => Math.hypot(ax - bx, az - bz);

// ---- Prozedurale Canvas-Textur ----
export function canvasTexture(size, draw) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ============================================================
// G – zentraler, von allen Modulen geteilter Spielzustand
// ============================================================
export const G = {
  state: 'intro',          // intro | play | dead | end
  paused: false,           // Crafting-Menü offen
  inTemple: false,
  time: 0,                 // Spielzeit (s)
  startTime: 0,
  checkpoint: 'start',
  secrets: 0,
  totalSecrets: 3,
  deaths: 0,
  kills: 0,
  milestones: {},          // Fortschritts-Flags für objectives
  scene: null, camera: null, renderer: null,
  heightAt: (x, z) => 0,   // wird von main.js gesetzt (Dschungel/Tempel-Dispatch)
  shake: 0,                // Kamera-Shake-Stärke
  msgQueue: [],

  // registriert ein Interaktionsobjekt {id,pos,r,label,area,enabled,use}
  interactables: [],
  climbVolumes: [],        // {x,z,r,y0,y1} – Ranken/Leitern
};

G.msg = function (text, cls = '') { this.msgQueue.push({ text, cls }); };

// Checkpoint-Definitionen (Positionen + Gebiet)
export const CHECKPOINTS = {
  start:      { pos: [0, 122],      area: 'jungle', label: 'Absturzstelle' },
  ford:       { pos: [35, 4],       area: 'jungle', label: 'Lager an der Furt' },
  entry:      { pos: [3, 1.5],      area: 'temple', label: 'Eingangs-Altar' },
  mid:        { pos: [0, -88],      area: 'temple', label: 'Altar der Prüfungen' },
  preboss:    { pos: [4, -123],     area: 'temple', label: 'Altar vor der Gruft' },
};

// Save/Load via localStorage
const SAVE_KEY = 'jungle-temple-save';
export function writeSave(data) {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(data)); } catch (e) { /* privat Modus etc. */ }
}
export function readSave() {
  try { return JSON.parse(localStorage.getItem(SAVE_KEY)); } catch (e) { return null; }
}
