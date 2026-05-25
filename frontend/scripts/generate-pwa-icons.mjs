// Generate Whysper PWA icons as PNGs with no native deps (pure Node).
// Rerun with: `node scripts/generate-pwa-icons.mjs`.
//
// Output: public/icon-192.png, public/icon-512.png, public/apple-touch-icon.png
//
// Design: full-bleed purple→blue gradient with a centered white "W" rendered
// from four thick line-segments. The W sits in the central ~50% of the canvas
// so the same artwork survives Android maskable cropping and iOS rounding.

import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = join(__dirname, '..', 'public');

// Brand: matches the Login gradient (purple-700 → blue-600).
const GRADIENT_FROM = [0x6d, 0x28, 0xd9]; // purple-700
const GRADIENT_TO   = [0x25, 0x63, 0xeb]; // blue-600
const FG            = [0xff, 0xff, 0xff];

// W vertices in unit space [0..1]. Top apex Y is lower-number (PNG y-down).
const W_POINTS = [
  [0.22, 0.34], // A — top-left
  [0.38, 0.68], // B — bottom valley left
  [0.50, 0.46], // C — middle peak
  [0.62, 0.68], // D — bottom valley right
  [0.78, 0.34]  // E — top-right
];
const W_STROKE = 0.085; // stroke thickness in unit space

function lerp(a, b, t) { return a + (b - a) * t; }
function lerpRgb(c1, c2, t) {
  return [Math.round(lerp(c1[0], c2[0], t)), Math.round(lerp(c1[1], c2[1], t)), Math.round(lerp(c1[2], c2[2], t))];
}

// Build the 4 stroke quads (convex, axis of each is the segment direction).
function strokeQuads() {
  const quads = [];
  for (let i = 0; i < W_POINTS.length - 1; i++) {
    const [x1, y1] = W_POINTS[i];
    const [x2, y2] = W_POINTS[i + 1];
    const dx = x2 - x1, dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    // Perpendicular unit vector, scaled to half stroke width.
    const nx = (-dy / len) * (W_STROKE / 2);
    const ny = ( dx / len) * (W_STROKE / 2);
    quads.push([
      [x1 + nx, y1 + ny],
      [x2 + nx, y2 + ny],
      [x2 - nx, y2 - ny],
      [x1 - nx, y1 - ny],
    ]);
  }
  // Disk caps at every vertex fill the joins and round off the apex points.
  return quads;
}

function pointInQuad(px, py, q) {
  // Convex 4-gon: pixel is inside iff cross-product sign is consistent across all 4 edges.
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const [x1, y1] = q[i];
    const [x2, y2] = q[(i + 1) % 4];
    const c = (x2 - x1) * (py - y1) - (y2 - y1) * (px - x1);
    if (c === 0) continue;
    if (sign === 0) sign = c > 0 ? 1 : -1;
    else if ((c > 0 ? 1 : -1) !== sign) return false;
  }
  return true;
}

function pointInDisk(px, py, cx, cy, r) {
  const dx = px - cx, dy = py - cy;
  return dx * dx + dy * dy <= r * r;
}

// 2x supersampling so the W has smooth diagonals at the small icon sizes.
function isFg(ux, uy, quads) {
  for (const q of quads) if (pointInQuad(ux, uy, q)) return true;
  const r = W_STROKE / 2;
  for (const [cx, cy] of W_POINTS) if (pointInDisk(ux, uy, cx, cy, r)) return true;
  return false;
}

function renderIcon(size) {
  const quads = strokeQuads();
  const px = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // 2×2 supersample → coverage fraction in [0..1].
      let cov = 0;
      for (let sy = 0; sy < 2; sy++) {
        for (let sx = 0; sx < 2; sx++) {
          const ux = (x + (sx + 0.5) / 2) / size;
          const uy = (y + (sy + 0.5) / 2) / size;
          if (isFg(ux, uy, quads)) cov++;
        }
      }
      cov /= 4;
      const ux = (x + 0.5) / size, uy = (y + 0.5) / size;
      const bg = lerpRgb(GRADIENT_FROM, GRADIENT_TO, Math.max(0, Math.min(1, (ux + uy) / 2)));
      const rOut = Math.round(lerp(bg[0], FG[0], cov));
      const gOut = Math.round(lerp(bg[1], FG[1], cov));
      const bOut = Math.round(lerp(bg[2], FG[2], cov));
      const off = (y * size + x) * 4;
      px[off    ] = rOut;
      px[off + 1] = gOut;
      px[off + 2] = bOut;
      px[off + 3] = 0xff;
    }
  }
  return encodePng(size, size, px);
}

// --- Minimal PNG encoder (RGBA, 8-bit, no filter) ----------------------------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;   // bit depth
  ihdr[9] = 6;   // RGBA
  ihdr[10] = 0;  // compression
  ihdr[11] = 0;  // filter
  ihdr[12] = 0;  // interlace

  // Add per-scanline filter byte (0 = None).
  const raw = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const idat = deflateSync(raw, { level: 9 });

  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

// --- Main --------------------------------------------------------------------

const targets = [
  { size: 192, name: 'icon-192.png' },
  { size: 512, name: 'icon-512.png' },
  { size: 180, name: 'apple-touch-icon.png' },
];

for (const { size, name } of targets) {
  const out = join(PUBLIC_DIR, name);
  writeFileSync(out, renderIcon(size));
  console.log(`wrote ${out} (${size}x${size})`);
}
