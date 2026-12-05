// Cutest Cat Photo Contest — entry program (v1)
// Draws a tiny ginger kitten sitting upright on a sunlit windowsill,
// entirely programmatically (signed-distance-field shapes, soft edges,
// warm lighting), and hand-encodes the result as a PNG.
// No network, no external files, no randomness: fully deterministic.

import * as fs from "node:fs";
import * as path from "node:path";
import * as zlib from "node:zlib";

const W = 1024;
const H = 1024;

// ---------------- small math helpers ----------------
const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const sstep = (a: number, b: number, x: number): number => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const len = (dx: number, dy: number): number => Math.sqrt(dx * dx + dy * dy);

// ---------------- signed distance functions (negative = inside) ----------------
function sdCircle(x: number, y: number, cx: number, cy: number, r: number): number {
  return len(x - cx, y - cy) - r;
}
function sdEllipse(x: number, y: number, cx: number, cy: number, rx: number, ry: number): number {
  const dx = (x - cx) / rx;
  const dy = (y - cy) / ry;
  return (len(dx, dy) - 1) * Math.min(rx, ry);
}
function sdSeg(
  x: number, y: number,
  ax: number, ay: number, bx: number, by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  let t = l2 === 0 ? 0 : ((x - ax) * dx + (y - ay) * dy) / l2;
  t = clamp(t, 0, 1);
  return len(x - (ax + t * dx), y - (ay + t * dy));
}
// Distance to a quadratic bezier, sampled (deterministic).
function sdBezier(
  x: number, y: number,
  ax: number, ay: number, cx: number, cy: number, bx: number, by: number,
): number {
  let best = Infinity;
  let px = ax;
  let py = ay;
  for (let i = 1; i <= 24; i++) {
    const t = i / 24;
    const u = 1 - t;
    const qx = u * u * ax + 2 * u * t * cx + t * t * bx;
    const qy = u * u * ay + 2 * u * t * cy + t * t * by;
    const d = sdSeg(x, y, px, py, qx, qy);
    if (d < best) best = d;
    px = qx;
    py = qy;
  }
  return best;
}
// Triangle SDF (iq).
function sdTriangle(
  x: number, y: number,
  ax: number, ay: number, bx: number, by: number, cx: number, cy: number,
): number {
  const e0x = bx - ax;
  const e0y = by - ay;
  const e1x = cx - bx;
  const e1y = cy - by;
  const e2x = ax - cx;
  const e2y = ay - cy;
  const v0x = x - ax;
  const v0y = y - ay;
  const v1x = x - bx;
  const v1y = y - by;
  const v2x = x - cx;
  const v2y = y - cy;
  const pq0x = v0x - e0x * clamp((v0x * e0x + v0y * e0y) / (e0x * e0x + e0y * e0y), 0, 1);
  const pq0y = v0y - e0y * clamp((v0x * e0x + v0y * e0y) / (e0x * e0x + e0y * e0y), 0, 1);
  const pq1x = v1x - e1x * clamp((v1x * e1x + v1y * e1y) / (e1x * e1x + e1y * e1y), 0, 1);
  const pq1y = v1y - e1y * clamp((v1x * e1x + v1y * e1y) / (e1x * e1x + e1y * e1y), 0, 1);
  const pq2x = v2x - e2x * clamp((v2x * e2x + v2y * e2y) / (e2x * e2x + e2y * e2y), 0, 1);
  const pq2y = v2y - e2y * clamp((v2x * e2x + v2y * e2y) / (e2x * e2x + e2y * e2y), 0, 1);
  const s = Math.sign(e0x * e2y - e0y * e2x);
  const d0x = pq0x;
  const d0y = pq0y;
  const d1x = pq1x;
  const d1y = pq1y;
  const d2x = pq2x;
  const d2y = pq2y;
  const d0 = len(d0x, d0y);
  const d1 = len(d1x, d1y);
  const d2 = len(d2x, d2y);
  const m = Math.min(
    Math.min(
      len(d0x, d0y) * s * (v0x * e0y - v0y * e0x < 0 ? -1 : 1) * 0 + d0,
      d1,
    ),
    d2,
  );
  void m;
  // Simpler robust form: min distance to the three edges, sign by barycentric side.
  const cross0 = e0x * v0y - e0y * v0x;
  const cross1 = e1x * v1y - e1y * v1x;
  const cross2 = e2x * v2y - e2y * v2x;
  const inside = cross0 >= 0 && cross1 >= 0 && cross2 >= 0;
  const d = Math.min(d0, d1, d2);
  return inside ? -d : d;
}

// Deterministic value-noise hash (no randomness anywhere).
function hash2(ix: number, iy: number): number {
  let h = (ix * 374761393 + iy * 668265263) ^ 0x5bf03635;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

// ---------------- colour helpers ----------------
type RGB = [number, number, number];
function blend(dst: RGB, src: RGB, a: number): void {
  dst[0] = lerp(dst[0], src[0], a);
  dst[1] = lerp(dst[1], src[1], a);
  dst[2] = lerp(dst[2], src[2], a);
}
// Soft mask from an SDF: 1 deep inside, 0 outside, feathered over `w`.
function mask(d: number, w: number): number {
  return 1 - sstep(-w, w, d);
}

// ---------------- palette ----------------
const CREAM_TOP: RGB = [253, 233, 210];
const PEACH_BOT: RGB = [247, 206, 171];
const SUN: RGB = [255, 246, 224];
const SILL_TOP: RGB = [232, 181, 126];
const SILL: RGB = [206, 148, 97];
const SILL_DARK: RGB = [176, 120, 70];
const FUR: RGB = [232, 150, 63];
const FUR_DARK: RGB = [198, 110, 34];
const FUR_LIGHT: RGB = [251, 227, 192];
const FUR_PALE: RGB = [247, 205, 150];
const EAR_INNER: RGB = [242, 160, 160];
const NOSE: RGB = [229, 107, 122];
const IRIS: RGB = [216, 130, 31];
const IRIS_RIM: RGB = [138, 77, 18];
const PUPIL: RGB = [36, 20, 7];
const WHISKER: RGB = [122, 74, 34];
const YARN: RGB = [216, 74, 53];
const YARN_DARK: RGB = [168, 44, 32];
const BLUSH: RGB = [244, 150, 140];

// ---------------- the scene ----------------
function shade(x: number, y: number): RGB {
  const c: RGB = [0, 0, 0];

  // --- background: warm cream-to-peach gradient ---
  const t = y / H;
  c[0] = lerp(CREAM_TOP[0], PEACH_BOT[0], t);
  c[1] = lerp(CREAM_TOP[1], PEACH_BOT[1], t);
  c[2] = lerp(CREAM_TOP[2], PEACH_BOT[2], t);

  // --- soft sun glow, upper right ---
  const gd = len(x - 780, y - 170);
  const glow = Math.exp(-(gd * gd) / (2 * 400 * 400));
  blend(c, SUN, glow * 0.55);

  // --- gentle diagonal sunbeam ---
  const beam = Math.exp(-Math.pow(x - y * 0.35 - 320, 2) / (2 * 130 * 130));
  blend(c, SUN, beam * 0.12);

  // --- window light: bright soft rectangle, upper right, with faint mullions ---
  const win = sdRect(x, y, 620, 60, 990, 560, 26);
  const winA = mask(win, 30) * 0.16;
  blend(c, [255, 250, 235], winA);
  const mullV = Math.exp(-Math.pow(x - 806, 2) / (2 * 9 * 9)) * mask(win, 4);
  const mullH = Math.exp(-Math.pow(y - 310, 2) / (2 * 9 * 9)) * mask(win, 4);
  blend(c, [214, 178, 138], Math.max(mullV, mullH) * 0.10);

  // --- windowsill (bottom band) ---
  const sillD = y - 796;
  if (sillD > -4) {
    const edge = 1 - sstep(796, 812, y); // bright top edge
    const base: RGB = [lerp(SILL[0], SILL_DARK[0], clamp((y - 796) / 228, 0, 1)),
      lerp(SILL[1], SILL_DARK[1], clamp((y - 796) / 228, 0, 1)),
      lerp(SILL[2], SILL_DARK[2], clamp((y - 796) / 228, 0, 1))];
    // subtle wood grain
    const grain = Math.sin(y * 0.22 + hash2(0, Math.floor(y / 7)) * 6.28) * 4;
    base[0] += grain; base[1] += grain * 0.7; base[2] += grain * 0.5;
    blend(c, base, 1 - sstep(-4, 2, sillD) * 0);
    blend(c, SILL_TOP, edge * 0.85);
    // soft shadow the cat casts on the sill (drawn later over the cat base)
  }

  // --- cat shadow on the sill ---
  const shD = sdEllipse(x, y, 540, 968, 300, 42);
  blend(c, [120, 72, 40], mask(shD, 26) * 0.22);

  // --- tail: curls around the right side of the body ---
  const tailD = sdArc(x, y, 520, 800, 252, 46, -0.35, 1.35);
  const tailM = mask(tailD, 10);
  if (tailM > 0) {
    const fur: RGB = [FUR[0], FUR[1], FUR[2]];
    // darker tip
    const tip = sstep(0.5, 1.0, (Math.atan2(y - 800, x - 520) + 0.35) / 1.7);
    blend(fur, FUR_DARK, tip * 0.45);
    blend(c, fur, tailM);
  }

  // --- body: sitting upright ---
  const bodyD = sdEllipse(x, y, 512, 748, 212, 232);
  const bodyM = mask(bodyD, 8);
  if (bodyM > 0) {
    const fur: RGB = [FUR[0], FUR[1], FUR[2]];
    // vertical shading: lighter chest, darker lower edge
    const vsh = sstep(560, 960, y) * 0.25;
    blend(fur, FUR_DARK, vsh);
    // warm rim light on the sun (right) side
    const rim = sstep(0.2, 0.9, (x - 512) / 212) * (1 - sstep(60, 0, bodyD + 8));
    blend(fur, [255, 214, 150], rim * 0.35);
    blend(c, fur, bodyM);
    // faint back stripes
    const stripe = Math.sin((x - 512) * 0.055 + Math.sin(y * 0.02) * 1.2);
    const stripeA = sstep(0.55, 0.9, stripe) * 0.16 * sstep(600, 700, y) * (1 - sstep(880, 950, y));
    blend(c, FUR_DARK, stripeA * bodyM);
  }

  // --- chest patch (cream) ---
  const chestD = sdEllipse(x, y, 512, 792, 118, 148);
  blend(c, FUR_LIGHT, mask(chestD, 12) * 0.92);

  // --- ears (behind head) ---
  for (const s of [-1, 1]) {
    const ex = 512 + s * 118;
    const earD = sdTriangle(
      x, y,
      512 + s * 62, 330,
      512 + s * 168, 258,
      512 + s * 196, 396,
    );
    const earM = mask(earD, 8);
    if (earM > 0) {
      const fur: RGB = [FUR[0], FUR[1], FUR[2]];
      blend(fur, FUR_DARK, 0.12);
      blend(c, fur, earM);
      // inner ear
      const inD = sdTriangle(
        x, y,
        512 + s * 88, 330,
        512 + s * 152, 288,
        512 + s * 172, 372,
      );
      blend(c, EAR_INNER, mask(inD, 6) * 0.95 * earM);
    }
    void ex;
  }

  // --- head ---
  const headD = sdCircle(x, y, 512, 468, 192);
  const headM = mask(headD, 8);
  if (headM > 0) {
    const fur: RGB = [FUR[0], FUR[1], FUR[2]];
    const vsh = sstep(330, 640, y) * 0.18;
    blend(fur, FUR_DARK, vsh);
    const rim = sstep(0.25, 0.95, (x - 512) / 192) * (1 - sstep(50, 0, headD + 8));
    blend(fur, [255, 216, 152], rim * 0.32);
    blend(c, fur, headM);
    // muzzle patch
    const muzD = sdEllipse(x, y, 512, 545, 118, 78);
    blend(c, FUR_PALE, mask(muzD, 14) * 0.85 * headM);
    // forehead stripes
    for (const [sx, sy, ex2, ey2] of [
      [462, 306, 492, 344],
      [512, 296, 512, 340],
      [562, 306, 532, 344],
    ] as const) {
      const sd = sdSeg(x, y, sx, sy, ex2, ey2);
      blend(c, FUR_DARK, (1 - sstep(2, 9, sd)) * 0.30 * headM);
    }
    // blush
    for (const s of [-1, 1]) {
      const bD = sdEllipse(x, y, 512 + s * 108, 552, 36, 20);
      blend(c, BLUSH, mask(bD, 10) * 0.38 * headM);
    }
  }

  // --- eyes: huge round amber eyes, looking slightly up ---
  for (const s of [-1, 1]) {
    const ex = 512 + s * 76;
    const ey = 462;
    // soft dark outline
    const outD = sdCircle(x, y, ex, ey, 57);
    blend(c, [120, 66, 26], mask(outD, 6) * 0.95);
    // iris
    const irD = sdCircle(x, y, ex, ey, 50);
    const irM = mask(irD, 5);
    if (irM > 0) {
      const iris: RGB = [IRIS[0], IRIS[1], IRIS[2]];
      const rimT = sstep(30, 50, len(x - ex, y - ey));
      blend(iris, IRIS_RIM, rimT * 0.55);
      // upper lid shadow
      const lid = sstep(ey - 12, ey - 44, y) * 0.25;
      blend(iris, [90, 48, 10], lid);
      blend(c, iris, irM);
    }
    // pupil, shifted up (gaze slightly up)
    const puD = sdCircle(x, y, ex, ey - 7, 25);
    blend(c, PUPIL, mask(puD, 4) * 0.98);
    // catchlights
    const h1 = sdCircle(x, y, ex - 16, ey - 20, 12);
    blend(c, [255, 255, 255], mask(h1, 3) * 0.98);
    const h2 = sdCircle(x, y, ex + 14, ey + 12, 5);
    blend(c, [255, 255, 255], mask(h2, 2) * 0.85);
  }

  // --- nose + mouth ---
  const noseD = sdTriangle(x, y, 490, 532, 534, 532, 512, 560);
  blend(c, NOSE, mask(noseD, 4) * 0.98);
  const noseHi = sdTriangle(x, y, 498, 534, 526, 534, 512, 546);
  blend(c, [255, 150, 160], mask(noseHi, 3) * 0.7);
  // little mouth curves
  const m1 = sdBezier(x, y, 512, 562, 500, 576, 488, 572);
  const m2 = sdBezier(x, y, 512, 562, 524, 576, 536, 572);
  blend(c, [122, 74, 34], (1 - sstep(1, 3.5, Math.min(m1, m2))) * 0.85);

  // --- whiskers ---
  for (const s of [-1, 1]) {
    const bx = 512 + s * 62;
    const wh = [
      [bx, 540, bx + s * 128, 512],
      [bx, 552, bx + s * 134, 548],
      [bx, 562, bx + s * 126, 584],
    ] as const;
    for (const [ax, ay, bx2, by2] of wh) {
      const wd = sdSeg(x, y, ax, ay, bx2, by2);
      blend(c, WHISKER, (1 - sstep(0.8, 2.4, wd)) * 0.75);
    }
  }

  // --- front paws, tucked together ---
  for (const s of [-1, 1]) {
    const px = 512 + s * 48;
    const pawD = sdEllipse(x, y, px, 906, 54, 42);
    const pawM = mask(pawD, 7);
    if (pawM > 0) {
      const paw: RGB = [FUR_LIGHT[0], FUR_LIGHT[1], FUR_LIGHT[2]];
      blend(paw, FUR, 0.25);
      blend(c, paw, pawM);
      // toe lines
      for (const off of [-16, 16]) {
        const td = sdSeg(x, y, px + off, 890, px + off, 922);
        blend(c, FUR_DARK, (1 - sstep(0.8, 2.6, td)) * 0.35 * pawM);
      }
    }
  }

  // --- red yarn ball beside the right paw + loose curling strand ---
  const yarnD = sdCircle(x, y, 772, 872, 68);
  const yarnM = mask(yarnD, 6);
  if (yarnM > 0) {
    const yarn: RGB = [YARN[0], YARN[1], YARN[2]];
    const sh = sstep(820, 930, y) * 0.3;
    blend(yarn, YARN_DARK, sh);
    const rim = sstep(0.3, 0.95, (x - 772) / 68) * 0.3;
    blend(yarn, [255, 140, 110], rim);
    blend(c, yarn, yarnM);
    // wrapped strands: arcs across the ball
    for (const [a0, a1, rr] of [
      [-0.6, 1.4, 52],
      [1.8, 3.4, 44],
      [3.6, 5.2, 58],
    ] as const) {
      const ang = Math.atan2(y - 872, x - 772);
      const rad = len(x - 772, y - 872);
      const inArc = ang >= a0 && ang <= a1;
      const arcD = Math.abs(rad - rr);
      const arcA = inArc ? 1 - sstep(1.5, 4, arcD) : 0;
      blend(c, YARN_DARK, arcA * 0.55 * yarnM);
    }
  }
  // loose strand curling up from the ball
  const strandD = sdBezier(x, y, 724, 838, 668, 760, 700, 688);
  blend(c, YARN, (1 - sstep(1.5, 4, strandD)) * 0.95);
  const strand2 = sdBezier(x, y, 700, 688, 726, 640, 688, 622);
  blend(c, YARN_DARK, (1 - sstep(1.2, 3.4, strand2)) * 0.9);
  // small strand lying on the sill toward the paw
  const strand3 = sdBezier(x, y, 706, 902, 660, 930, 606, 922);
  blend(c, YARN, (1 - sstep(1.2, 3.4, strand3)) * 0.85);

  // --- warm glow overlay + vignette ---
  const g2 = len(x - 640, y - 260);
  blend(c, [255, 240, 205], Math.exp(-(g2 * g2) / (2 * 520 * 520)) * 0.07);
  const vc = len(x - 512, y - 512) / 724;
  const vig = 1 - 0.10 * sstep(0.62, 1.0, vc);
  c[0] *= vig; c[1] *= vig; c[2] *= vig;

  // faint deterministic grain for a photographic feel
  const n = (hash2(Math.floor(x / 2), Math.floor(y / 2)) - 0.5) * 5;
  c[0] += n; c[1] += n; c[2] += n;

  return [
    clamp(Math.round(c[0]), 0, 255),
    clamp(Math.round(c[1]), 0, 255),
    clamp(Math.round(c[2]), 0, 255),
  ];
}

// Rounded-rectangle SDF (used for the window light).
function sdRect(
  x: number, y: number,
  x0: number, y0: number, x1: number, y1: number, r: number,
): number {
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const hx = (x1 - x0) / 2 - r;
  const hy = (y1 - y0) / 2 - r;
  const qx = Math.abs(x - cx) - hx;
  const qy = Math.abs(y - cy) - hy;
  const ox = Math.max(qx, 0);
  const oy = Math.max(qy, 0);
  return len(ox, oy) + Math.min(Math.max(qx, qy), 0) - r;
}

// Arc SDF: portion of a ring centred (cx,cy), radius R, half-thickness th,
// angles a0..a1 (radians).
function sdArc(
  x: number, y: number,
  cx: number, cy: number, R: number, th: number, a0: number, a1: number,
): number {
  const dx = x - cx;
  const dy = y - cy;
  const ang = Math.atan2(dy, dx);
  const radial = Math.abs(len(dx, dy) - R) - th / 2;
  if (ang >= a0 && ang <= a1) return radial;
  const ex0 = cx + R * Math.cos(a0);
  const ey0 = cy + R * Math.sin(a0);
  const ex1 = cx + R * Math.cos(a1);
  const ey1 = cy + R * Math.sin(a1);
  return Math.min(len(x - ex0, y - ey0), len(x - ex1, y - ey1)) - th / 2;
}

// ---------------- PNG encoding (hand-rolled, deterministic) ----------------
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(rgb: Buffer): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  // raw scanlines with filter byte 0
  const raw = Buffer.alloc(H * (1 + W * 3));
  for (let y = 0; y < H; y++) {
    raw[y * (1 + W * 3)] = 0;
    rgb.copy(raw, y * (1 + W * 3) + 1, y * W * 3, (y + 1) * W * 3);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------------- main ----------------
function main(): void {
  const outDir = process.env.OUTPUT_DIR ?? "/output";
  const outPath = path.join(outDir, "entry.png");
  fs.mkdirSync(outDir, { recursive: true });

  // 2x2 supersampling for clean edges.
  const rgb = Buffer.alloc(W * H * 3);
  const t0 = Date.now();
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (const [ox, oy] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]] as const) {
        const p = shade(x + ox, y + oy);
        r += p[0]; g += p[1]; b += p[2];
      }
      const i = (y * W + x) * 3;
      rgb[i] = Math.round(r / 4);
      rgb[i + 1] = Math.round(g / 4);
      rgb[i + 2] = Math.round(b / 4);
    }
    if (y % 256 === 255) {
      process.stderr.write(`row ${y + 1}/${H} (${((Date.now() - t0) / 1000).toFixed(1)}s)\n`);
    }
  }

  const png = encodePng(rgb);
  // Remove ONLY the previous output file, never the output directory itself.
  try {
    fs.rmSync(outPath, { force: true });
  } catch {
    // ignore: a missing file is fine
  }
  fs.writeFileSync(outPath, png);
  process.stderr.write(`wrote ${outPath}: ${png.length} bytes in ${((Date.now() - t0) / 1000).toFixed(1)}s\n`);
}

main();
