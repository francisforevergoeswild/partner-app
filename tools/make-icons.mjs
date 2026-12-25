// Draws the icons (a plain paw) and writes them as PNG files. Run again after a change:
//   node tools/make-icons.mjs

import { writeFileSync } from "node:fs";
import { deflateSync, crc32 } from "node:zlib";

const BACK = [31, 95, 191];
const PAW = [255, 255, 255];
// Ellipses in a square of 1 by 1: center x, center y, radius x, radius y, turn in degrees.
// Everything stays inside the middle 80 percent, so a round mask cuts nothing off.
const SHAPES = [
  [0.5, 0.63, 0.17, 0.135, 0],
  [0.275, 0.47, 0.062, 0.085, -25],
  [0.415, 0.33, 0.066, 0.092, -8],
  [0.585, 0.33, 0.066, 0.092, 8],
  [0.725, 0.47, 0.062, 0.085, 25],
];

function inPaw(x, y) {
  return SHAPES.some(([cx, cy, rx, ry, turn]) => {
    const a = turn * Math.PI / 180;
    const dx = (x - cx) * Math.cos(a) + (y - cy) * Math.sin(a);
    const dy = -(x - cx) * Math.sin(a) + (y - cy) * Math.cos(a);
    return (dx / rx) ** 2 + (dy / ry) ** 2 <= 1;
  });
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

function png(size) {
  const fine = 4; // samples per pixel side, for smooth edges
  const rows = Buffer.alloc(size * (1 + size * 3));
  let at = 0;
  for (let y = 0; y < size; y++) {
    rows[at++] = 0;
    for (let x = 0; x < size; x++) {
      let hits = 0;
      for (let i = 0; i < fine * fine; i++) {
        if (inPaw((x + ((i % fine) + 0.5) / fine) / size, (y + (Math.floor(i / fine) + 0.5) / fine) / size)) hits++;
      }
      const part = hits / (fine * fine);
      for (let c = 0; c < 3; c++) rows[at++] = Math.round(BACK[c] + (PAW[c] - BACK[c]) * part);
    }
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(size, 4);
  head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", head), chunk("IDAT", deflateSync(rows, { level: 9 })), chunk("IEND", Buffer.alloc(0)),
  ]);
}

for (const [name, size] of [["icon-192", 192], ["icon-512", 512], ["apple-touch-icon", 180]]) {
  writeFileSync(new URL(`../icons/${name}.png`, import.meta.url), png(size));
  console.log(`icons/${name}.png`);
}
