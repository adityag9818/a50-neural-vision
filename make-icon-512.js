// Generates icon-512.png from the same identity as icon-192.png: a dark navy
// field with a cyan ring, a blue ring and a white pupil, each with the thin
// dark outline and radial falloff measured from icon-192.png.
// No dependencies: the PNG is encoded by hand with node:zlib.
import fs from 'node:fs';
import zlib from 'node:zlib';

const SIZE = 512;
const REF = 192; // reference grid of icon-192.png
const SCALE = SIZE / REF;
const SAMPLES = 4; // supersampling per axis, for clean edges at 512px

const hex = value => [1, 3, 5].map(i => parseInt(value.slice(i, i + 2), 16));
const solid = color => () => color;
const gradient = stops => {
  const points = stops.map(([at, color]) => [at, hex(color)]);
  return radius => {
    if (radius <= points[0][0]) return points[0][1];
    if (radius >= points[points.length - 1][0]) return points[points.length - 1][1];
    for (let i = 1; i < points.length; i++) {
      const [from, fromColor] = points[i - 1];
      const [to, toColor] = points[i];
      if (radius <= to) {
        const t = (radius - from) / (to - from);
        return [0, 1, 2].map(c => Math.round(fromColor[c] + (toColor[c] - fromColor[c]) * t));
      }
    }
    return points[points.length - 1][1];
  };
};

// Radii are expressed in icon-192.png pixels so both icons share one geometry.
const layers = [
  { from: 0, to: Infinity, color: solid(hex('#050b18')) },
  { from: 50.5, to: 51.5, color: solid(hex('#04020e')) },
  { from: 51.5, to: 58.5, color: gradient([
    [52, '#1ba0b7'], [53, '#24defa'], [54, '#22d1eb'], [55, '#22d3ee'],
    [56, '#22d1eb'], [57, '#24defa'], [58, '#1ba0b7']
  ]) },
  { from: 58.5, to: 59.5, color: solid(hex('#04020e')) },
  { from: 25.5, to: 26.5, color: solid(hex('#03060e')) },
  { from: 26.5, to: 33.5, color: gradient([
    [27, '#2d63be'], [28, '#3e88ff'], [29, '#3a81f3'], [30, '#3b82f6'],
    [31, '#3a81f3'], [32, '#3e88ff'], [33, '#2d63bc']
  ]) },
  { from: 33.5, to: 34.5, color: solid(hex('#03060e')) },
  { from: 0, to: 11.5, color: gradient([
    [0, '#e6f1ff'], [9, '#e3eefc'], [11, '#f2fdff']
  ]) },
  { from: 11.5, to: 12.7, color: solid(hex('#00010e')) }
];

function colorAt(radius) {
  for (let i = layers.length - 1; i >= 0; i--) {
    const layer = layers[i];
    if (radius >= layer.from && radius < layer.to) return layer.color(radius);
  }
  return layers[0].color(radius);
}

const pixels = Buffer.alloc(SIZE * SIZE * 3);
const centre = SIZE / 2;
for (let y = 0; y < SIZE; y++) {
  for (let x = 0; x < SIZE; x++) {
    let r = 0, g = 0, b = 0;
    for (let sy = 0; sy < SAMPLES; sy++) {
      for (let sx = 0; sx < SAMPLES; sx++) {
        const dx = x + (sx + 0.5) / SAMPLES - centre;
        const dy = y + (sy + 0.5) / SAMPLES - centre;
        const color = colorAt(Math.hypot(dx, dy) / SCALE);
        r += color[0];
        g += color[1];
        b += color[2];
      }
    }
    const count = SAMPLES * SAMPLES;
    const i = (y * SIZE + x) * 3;
    pixels[i] = Math.round(r / count);
    pixels[i + 1] = Math.round(g / count);
    pixels[i + 2] = Math.round(b / count);
  }
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 2; // truecolour
const raw = Buffer.alloc(SIZE * (SIZE * 3 + 1));
for (let y = 0; y < SIZE; y++) {
  raw[y * (SIZE * 3 + 1)] = 0; // filter: none
  pixels.copy(raw, y * (SIZE * 3 + 1) + 1, y * SIZE * 3, (y + 1) * SIZE * 3);
}
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0))
]);

fs.writeFileSync('icon-512.png', png);
console.log(`Wrote icon-512.png (${SIZE}x${SIZE}, ${png.length} bytes).`);
