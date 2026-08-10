// Procedurally draws the app icon (a gruvbox 米字格 — the cross-and-diagonal
// practice grid Chinese characters are written into) and writes an .icns.
// Done in code rather than shipping a binary asset so the icon can be tweaked
// by editing colors here — no image editor and no npm dependency.

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { execFileSync } = require('child_process');

const hex = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

const BG_TOP = hex('#32302f');
const BG_BOT = hex('#1d2021');
const GRID   = hex('#fb4934');   // the printed grid is traditionally red
const STROKE = hex('#ebdbb2');
const ACCENT = hex('#fabd2f');
const KNOWN  = hex('#b8bb26');

// Geometry in 0..1 units of the icon square.
const PAD = 0.055, R = 0.20;
const G0 = 0.235, G1 = 0.765;        // practice-grid box
const GW = 0.011;                    // grid line half-width
const SW = 0.030;                    // brush stroke half-width

// Distance from point (x,y) to the segment (ax,ay)-(bx,by).
function distSeg(x, y, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
}

function inRoundRect(x, y, x0, y0, x1, y1, r) {
  const cx = Math.min(Math.max(x, x0 + r), x1 - r);
  const cy = Math.min(Math.max(y, y0 + r), y1 - r);
  const dx = x - cx, dy = y - cy;
  return dx * dx + dy * dy <= r * r;
}

// 三 — "three", for the three languages, drawn in the three status colors so
// the strokes double as the coverage bars the app is made of. Its real stroke
// proportions (short middle, long base) are what keep it reading as a character
// rather than as a generic bar chart.
const MID = (G0 + G1) / 2;
const X0 = G0 + 0.070, X1 = G1 - 0.070;
const SPAN = X1 - X0;
const STROKES = [
  [MID - 0.125, 0.82, STROKE],
  [MID + 0.005, 0.56, ACCENT],
  [MID + 0.135, 1.00, KNOWN],
].map(([y, frac, color]) => [X0, y, X0 + SPAN * frac, y, color]);

// Returns [r,g,b,a] at a point in 0..1 space.
function sample(x, y) {
  if (!inRoundRect(x, y, PAD, PAD, 1 - PAD, 1 - PAD, R)) return [0, 0, 0, 0];

  const t = (y - PAD) / (1 - 2 * PAD);
  const bg = BG_TOP.map((c, i) => Math.round(c + (BG_BOT[i] - c) * t));

  const inBox = x >= G0 && x <= G1 && y >= G0 && y <= G1;

  // Brush strokes sit on top of the grid.
  for (const [ax, ay, bx, by, color] of STROKES) {
    if (distSeg(x, y, ax, ay, bx, by) < SW) return [...color, 255];
  }

  if (inBox) {
    // Solid border of the box.
    const onBorder = x < G0 + GW * 2 || x > G1 - GW * 2 || y < G0 + GW * 2 || y > G1 - GW * 2;
    if (onBorder) return [...ACCENT, 255];

    // Dashed cross and diagonals. `phase` runs along each line so the dashes
    // stay evenly spaced regardless of direction.
    const dash = p => (Math.floor(p / 0.038) % 2 === 0);
    if (Math.abs(x - MID) < GW && dash(y)) return [...GRID, 255];
    if (Math.abs(y - MID) < GW && dash(x)) return [...GRID, 255];
    if (Math.abs((y - G0) - (x - G0)) < GW * 1.4 && dash(x)) return [...GRID, 255];
    if (Math.abs((y - G0) - (G1 - x)) < GW * 1.4 && dash(x)) return [...GRID, 255];
  }

  return [...bg, 255];
}

function render(size) {
  const SS = 3;                                  // supersampling for antialiasing
  const buf = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const [sr, sg, sb, sa] = sample((px + (sx + 0.5) / SS) / size, (py + (sy + 0.5) / SS) / size);
          r += sr * sa; g += sg * sa; b += sb * sa; a += sa;
        }
      }
      const o = (py * size + px) * 4;
      if (a > 0) { buf[o] = r / a; buf[o + 1] = g / a; buf[o + 2] = b / a; }
      buf[o + 3] = a / (SS * SS);
    }
  }
  return buf;
}

function png(size, rgba) {
  // Raw scanlines, each prefixed with filter type 0.
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }

  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32 ? zlib.crc32(body) : crc32(body));
    return Buffer.concat([len, body, crc]);
  };

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;    // bit depth
  ihdr[9] = 6;    // color type: RGBA

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// Fallback for Node versions without zlib.crc32.
let table = null;
function crc32(buf) {
  if (!table) {
    table = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c;
    }
  }
  let c = -1;
  for (const byte of buf) c = table[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

// Builds an .icns at `out`. Returns out.
module.exports = function makeIcon(out) {
  const set = fs.mkdtempSync(path.join(os.tmpdir(), 'lang-icon-')) + '/icon.iconset';
  fs.mkdirSync(set);
  for (const base of [16, 32, 128, 256, 512]) {
    fs.writeFileSync(path.join(set, `icon_${base}x${base}.png`), png(base, render(base)));
    fs.writeFileSync(path.join(set, `icon_${base}x${base}@2x.png`), png(base * 2, render(base * 2)));
  }
  execFileSync('iconutil', ['-c', 'icns', set, '-o', out]);
  fs.rmSync(path.dirname(set), { recursive: true, force: true });
  return out;
};

if (require.main === module) module.exports(process.argv[2] || 'appicon.icns');
