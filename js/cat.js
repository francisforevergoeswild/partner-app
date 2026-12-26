// Draws a cat as an SVG string, like a quick marker doodle in the margin of a notebook.
//
// No imports and no page needed: it runs in the app, in Node tests and on the preview page.
// Every line below was placed by hand. A small "pen" then draws it the way a hand would: the
// width changes, the line drifts a little, it overshoots corners, and the color sits a bit
// beside the outline. Nothing is random: the same look always gives the same drawing.
//
// The outline uses currentColor, so it follows the text color of the page. Lines that lie on
// fur (eyes, mouth, chin) pick dark ink or chalk by the color under them instead, so a black
// cat on light paper and a white cat on dark paper both keep their face.

// ---------------------------------------------------------------- what a cat can look like

const FUR = [
  ["white", "White", "#fdf8ee"],
  ["cream", "Cream", "#f7deb2"],
  ["ginger", "Ginger", "#f5a553"],
  ["rust", "Rust", "#d06a2f"],
  ["brown", "Brown", "#b07c52"],
  ["chocolate", "Chocolate", "#63443a"],
  ["grey", "Grey", "#abaebb"],
  ["black", "Black", "#403d4b"],
  ["pink", "Pink", "#f7abc0"],
  ["lilac", "Lilac", "#c3abe6"],
  ["sky", "Sky", "#9fcdf0"],
  ["mint", "Mint", "#a9dcb9"],
];

const EYES = [
  ["ink", "Ink", "#2b2733"],
  ["green", "Green", "#86bd5f"],
  ["amber", "Amber", "#f4b32f"],
  ["blue", "Blue", "#6cb4e8"],
  ["copper", "Copper", "#d9793a"],
  ["violet", "Violet", "#a487dd"],
];

const colors = (list) => list.map(([value, name, color]) => ({ value, name, color }));
const names = (list) => list.map(([value, name]) => ({ value, name }));

export const CHOICES = freeze({
  fur: { name: "Fur color", type: "color", options: colors(FUR) },
  pattern: {
    name: "Pattern", type: "choice", options: names([
      ["plain", "Plain"], ["tabby", "Tabby stripes"], ["spots", "Spots"], ["patches", "Patches"],
      ["tuxedo", "Tuxedo"], ["points", "Points"], ["socks", "Socks"],
    ]),
  },
  patternColor: { name: "Pattern color", type: "color", options: colors(FUR) },
  eyes: {
    name: "Eyes", type: "choice",
    options: names([["dots", "Dots"], ["round", "Round"], ["sleepy", "Sleepy"], ["sparkle", "Sparkle"]]),
  },
  eyeColor: { name: "Eye color", type: "color", options: colors(EYES) },
  ears: { name: "Ears", type: "choice", options: names([["pointy", "Pointy"], ["round", "Round"], ["folded", "Folded"]]) },
  tail: { name: "Tail", type: "choice", options: names([["long", "Long"], ["fluffy", "Fluffy"], ["short", "Short"]]) },
  cheeks: { name: "Cheeks", type: "switch", options: names([[true, "Rosy cheeks"], [false, "No cheeks"]]) },
  accessory: {
    name: "Something to wear", type: "choice", options: names([
      ["none", "Nothing"], ["bow", "Bow"], ["collar", "Collar with a bell"], ["scarf", "Scarf"],
      ["flower", "Flower"], ["hat", "Tiny hat"],
    ]),
  },
});

export const DEFAULT_LOOK = freeze({
  fur: "ginger", pattern: "tabby", patternColor: "rust", eyes: "dots", eyeColor: "ink",
  ears: "pointy", tail: "long", cheeks: true, accessory: "none",
});

function freeze(thing) {
  for (const value of Object.values(thing)) if (typeof value === "object") freeze(value);
  return Object.freeze(thing);
}

// A look arrives from the other person's phone, so nothing in it is trusted. Only the option
// names above and plain hex colors get through. Everything else becomes the default.
const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

export function cleanLook(anything) {
  const look = {};
  for (const key of Object.keys(CHOICES)) {
    look[key] = DEFAULT_LOOK[key];
    try {
      const value = anything[key];
      if (CHOICES[key].options.some((option) => option.value === value)) look[key] = value;
      else if (CHOICES[key].type === "color" && typeof value === "string" && HEX.test(value)) look[key] = value.toLowerCase();
    } catch { /* not an object, or one that fights back: keep the default */ }
  }
  return look;
}

// ---------------------------------------------------------------- color

const INK = "#2b2733";
const CHALK = "#fbf4e4";
const GAP = 4.2; // how far pale fur stays away from the middle of the line

function parts(hex) {
  const long = hex.length === 4 ? hex.replace(/[0-9a-f]/gi, "$&$&") : hex;
  return [1, 3, 5].map((i) => parseInt(long.slice(i, i + 2), 16));
}

// How light a color looks, 0 to 1.
function light(hex) {
  const [r, g, b] = parts(hex).map((n) => {
    const c = n / 255;
    return c <= 0.04 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const [x, y] = [light(a), light(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const hexOf = (rgb) => `#${rgb.map((n) => Math.round(n).toString(16).padStart(2, "0")).join("")}`;

// The color of one thin layer of the same marker.
const firstLayer = (hex) => hexOf(parts(hex).map((n) => mix(n, 252, 0.6)));

// Two markers over each other, "k" says how much of the second one.
const blend = (a, b, k) => hexOf(parts(a).map((n, i) => mix(n, parts(b)[i], k)));

// Fur so light that a chalk line next to it would be lost on a dark page.
const isPale = (color) => contrast(CHALK, color) < 1.45;
const gapOf = (color, k = 1) => (isPale(color) ? GAP * k : 0);

const inkOn = (color) => (contrast(INK, color) >= 2.7 ? INK : CHALK);

// ---------------------------------------------------------------- the pen

// Points are written as "x y, x y". A "!" after a point makes a sharp corner. A "+" makes a
// sharp corner where the pen shoots past before it turns.
function at(text) {
  return text.split(",").map((pair) => {
    const [x, y] = pair.trim().split(/\s+/);
    return { x: parseFloat(x), y: parseFloat(y), corner: /[!+]$/.test(y), past: y.endsWith("+") };
  });
}

function move(points, { x = 0, y = 0, turn = 0, sx = 1, sy = sx }) {
  const [cos, sin] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)];
  return points.map((p) => ({
    ...p, x: x + p.x * sx * cos - p.y * sy * sin, y: y + p.x * sx * sin + p.y * sy * cos,
  }));
}

const far = (a, b) => Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2);
const mix = (a, b, t) => a + (b - a) * t;

// A smooth line through the points, as many small steps.
function curve(points, closed = false) {
  const n = points.length;
  const out = [];
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    const before = a.corner || (!closed && i === 0) ? null : points[(i - 1 + n) % n];
    const after = b.corner || (!closed && i === n - 2) ? null : points[(i + 2) % n];
    const long = far(a, b) || 0.01;
    const lean = (p, q, r, k) => {
      const [d1, d2] = [far(p, q) || 0.01, far(q, r) || 0.01];
      return long * (((q[k] - p[k]) / d1) * d2 + ((r[k] - q[k]) / d2) * d1) / (d1 + d2);
    };
    const steps = Math.max(2, Math.ceil(long / 5));
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      const p = {};
      for (const k of ["x", "y"]) {
        const m1 = before ? lean(before, a, b, k) : b[k] - a[k];
        const m2 = after ? lean(a, b, after, k) : b[k] - a[k];
        p[k] = (2 * t ** 3 - 3 * t ** 2 + 1) * a[k] + (t ** 3 - 2 * t ** 2 + t) * m1
          + (3 * t ** 2 - 2 * t ** 3) * b[k] + (t ** 3 - t ** 2) * m2;
      }
      if (s === 0) { p.corner = a.corner; p.past = a.past; }
      out.push(p);
    }
  }
  if (!closed) out.push({ ...points[n - 1], corner: false });
  return out;
}

// Smooth ups and downs between -1 and 1, always the same for the same seed.
function hash(n) {
  n = Math.imul(n ^ (n >>> 15), 0x2c1b3c6d);
  n = Math.imul(n ^ (n >>> 12), 0x297a2d39);
  return ((n ^ (n >>> 15)) >>> 0) / 2147483647.5 - 1;
}
function drift(seed, x) {
  const i = Math.floor(x);
  const f = x - i;
  return mix(hash(seed * 7919 + i), hash(seed * 7919 + i + 1), f * f * (3 - 2 * f));
}
const seedOf = (points) => Math.round(points[0].x * 13 + points[0].y * 31 + points.at(-1).x * 7 + points.at(-1).y * 3 + points.length);

function normal(points, i, closed) {
  const n = points.length;
  const a = points[closed ? (i - 1 + n) % n : Math.max(0, i - 1)];
  const b = points[closed ? (i + 1) % n : Math.min(n - 1, i + 1)];
  const long = far(a, b) || 1;
  return { x: (b.y - a.y) / long, y: (a.x - b.x) / long };
}

// The hand is not steady.
function wobble(points, amount, seed, closed = false) {
  let along = 0;
  let total = 0;
  if (closed) points.forEach((p, i) => { total += far(p, points[(i + 1) % points.length]); });
  return points.map((p, i) => {
    if (i) along += far(p, points[i - 1]);
    const shake = (s) => 0.72 * drift(seed, s / 21) + 0.28 * drift(seed + 5, s / 7);
    const near = closed ? Math.max(0, 1 - (total - along) / 20) : 0;
    const d = amount * mix(shake(along), shake(0), near);
    const side = normal(points, i, closed);
    return { ...p, x: p.x + side.x * d, y: p.y + side.y * d };
  });
}

// Paths are written in tenths of a unit, relative to the last point, to keep the drawing small.
const ten = (n) => Math.round(n * 10);
const short = (n) => String(n / 10).replace(/^(-?)0\./, "$1.");
const pair = (x, y) => short(x) + (y < 0 ? "" : " ") + short(y);

// A closed, smooth path. Corners stay sharp.
function closedPath(points) {
  const dots = points.map((p) => ({ x: ten(p.x), y: ten(p.y), corner: p.corner }));
  const half = (a, b) => ({ x: Math.round((a.x + b.x) / 2), y: Math.round((a.y + b.y) / 2) });
  let pen = half(dots.at(-1), dots[0]);
  let bend = null;
  let d = `M${pair(pen.x, pen.y)}`;
  const by = (to) => pair(to.x - pen.x, to.y - pen.y);
  dots.forEach((p, i) => {
    const next = dots[(i + 1) % dots.length];
    let to = half(p, next);
    if (p.corner) {
      d += `l${by(p)}`;
      pen = p;
      d += `l${by(to)}`;
      bend = null;
    } else if (!bend) {
      d += `q${by(p)} ${by(to)}`;
      bend = p;
    } else {
      // "t" mirrors the last bend. Aiming from the mirrored point keeps rounding from adding up.
      bend = { x: 2 * pen.x - bend.x, y: 2 * pen.y - bend.y };
      to = half(bend, next);
      d += `t${by(to)}`;
    }
    pen = to;
  });
  return `${d}Z`;
}

// An open path through all points, one after the other.
function openPath(points) {
  const dots = points.map((p) => ({ x: ten(p.x), y: ten(p.y) }));
  return dots.map((p, i) => (i ? `l${pair(p.x - dots[i - 1].x, p.y - dots[i - 1].y)}` : `M${pair(p.x, p.y)}`)).join("");
}

// One pull of the marker, as a shape with a changing width and round ends.
function strokePath(points, widths) {
  const [one, two] = [[], []];
  points.forEach((p, i) => {
    const side = normal(points, i, false);
    const w = widths[i] / 2;
    one.push({ x: p.x + side.x * w, y: p.y + side.y * w });
    two.push({ x: p.x - side.x * w, y: p.y - side.y * w });
  });
  const cap = (i, forward) => {
    const side = normal(points, i, false);
    const w = (widths[i] / 2) * forward;
    return [-0.7, 0, 0.7].map((k) => ({
      x: points[i].x - side.y * w * Math.sqrt(1 - k * k) - side.x * w * k,
      y: points[i].y + side.x * w * Math.sqrt(1 - k * k) - side.y * w * k,
    }));
  };
  return closedPath([...one, ...cap(points.length - 1, 1), ...two.reverse(), ...cap(0, -1)]);
}

function inside(p, shape) {
  let hit = false;
  for (let i = 0, j = shape.length - 1; i < shape.length; j = i++) {
    const [a, b] = [shape[i], shape[j]];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) hit = !hit;
  }
  return hit;
}

// Pulls everything that sticks out of a shape back to its edge. This keeps patterns on the cat
// without a clip path, whose id would clash when two cats are on one page.
function keepIn(points, shape) {
  return points.map((p) => {
    if (inside(p, shape)) return p;
    let best = p;
    let least = Infinity;
    shape.forEach((a, i) => {
      const b = shape[(i + 1) % shape.length];
      const long = (b.x - a.x) ** 2 + (b.y - a.y) ** 2 || 1;
      const t = Math.min(1, Math.max(0, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / long));
      const q = { x: mix(a.x, b.x, t), y: mix(a.y, b.y, t) };
      if (far(p, q) < least) { least = far(p, q); best = q; }
    });
    return { ...p, x: best.x, y: best.y };
  });
}

// An uneven blob, never a circle.
function blob(x, y, rx, ry = rx, turn = 0, rough = 0.13) {
  const seed = Math.round(x * 17 + y * 5 + rx * 3);
  const points = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + hash(seed + i) * 0.12;
    const k = 1 + hash(seed + 40 + i) * rough;
    points.push({ x: Math.cos(a) * rx * k, y: Math.sin(a) * ry * k });
  }
  return move(points, { x, y, turn });
}

// A tube around a center line: tails, legs, scarves. Starts open, ends round.
function tube(center, widthAt, from = 0, to = 1) {
  const last = center.length - 1;
  const [a, b] = [Math.round(from * last), Math.round(to * last)];
  const [one, two] = [[], []];
  for (let i = a; i <= b; i++) {
    const side = normal(center, i, false);
    const w = widthAt(i / last) / 2;
    one.push({ x: center[i].x + side.x * w, y: center[i].y + side.y * w });
    two.push({ x: center[i].x - side.x * w, y: center[i].y - side.y * w });
  }
  const side = normal(center, b, false);
  const w = widthAt(b / last) / 2;
  const tip = [-0.75, 0, 0.75].map((k) => ({
    x: center[b].x - side.y * w * Math.sqrt(1 - k * k) - side.x * w * k,
    y: center[b].y + side.x * w * Math.sqrt(1 - k * k) - side.y * w * k,
  }));
  return [...one, ...tip, ...two.reverse()];
}

// The same shape with its edge pulled in, by the same bit everywhere.
function inset(shape, by) {
  const twice = shape.reduce((sum, a, i) => {
    const b = shape[(i + 1) % shape.length];
    return sum + a.x * b.y - b.x * a.y;
  }, 0);
  const d = twice > 0 ? -by : by;
  return shape.map((p, i) => {
    const side = normal(shape, i, true);
    return { ...p, x: p.x + side.x * d, y: p.y + side.y * d };
  });
}

// The same shape, a bit smaller around its middle.
function shrink(shape, k, tall = k) {
  const x = shape.reduce((sum, p) => sum + p.x, 0) / shape.length;
  const y = shape.reduce((sum, p) => sum + p.y, 0) / shape.length;
  return shape.map((p) => ({ ...p, x: mix(x, p.x, k), y: mix(y, p.y, tall) }));
}

// Coloring in: quick strokes back and forth across a shape, that stop a little too early or a
// little too late. Gives back the path of the strokes, to be drawn with a round marker tip.
function scribble(shape, { tip, turn, seed }) {
  const flat = move(shape, { turn: -turn });
  const ys = flat.map((p) => p.y);
  const xs = flat.map((p) => p.x);
  const [top, bottom, left, right] = [Math.min(...ys), Math.max(...ys), Math.min(...xs), Math.max(...xs)];
  const room = tip * 0.4;
  let d = "";
  let row = 0;
  for (let y = top + room; y < bottom; y += tip * (0.74 + 0.08 * hash(seed + row)), row++) {
    let from = null;
    const edges = [];
    flat.forEach((a, i) => {
      const b = flat[(i + 1) % flat.length];
      if (a.y > y !== b.y > y) edges.push(((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x);
    });
    const close = flat.filter((p) => Math.abs(p.y - y) <= room);
    const roomy = (p) => edges.filter((x) => x > p.x).length % 2 === 1 && close.every((q) => far(p, q) > room);
    // Back and forth: every other stroke leans the other way, which leaves thin wedges of paper.
    const lean = tip * (row % 2 ? 0.23 : -0.23) * (1 + 0.8 * hash(seed + row * 7));
    const late = (side) => 2.6 * drift(seed + side, row / 2.2) + 1.2 * hash(seed + row * 3 + side) - 0.6;
    for (let x = left; x <= right + 3; x += 2.5) {
      const hit = roomy({ x, y });
      if (hit && from === null) from = x;
      if (hit || from === null) continue;
      const [a, b] = [from - 1.2 - late(1), x - 1.2 + late(2)];
      const [p, q, s] = move([{ x: a, y: y + lean }, { x: (a + b) / 2, y: y - 1 }, { x: b, y: y - lean }], { turn })
        .map((one) => [ten(one.x), ten(one.y)]);
      d += `M${pair(...p)}q${pair(q[0] - p[0], q[1] - p[1])} ${pair(s[0] - p[0], s[1] - p[1])}`;
      from = null;
    }
  }
  return d;
}

// The sheet of paper the drawing is made on. "own" holds the small habits of this one cat.
function sheet(paper, own) {
  const layers = [];
  const spill = (dx, dy) => move([{ x: dx, y: dy }], { turn: own.spill })[0];
  const put = (color, d) => {
    const last = layers.at(-1);
    if (last && last.color === color) last.d += d;
    else layers.push({ color, d });
  };
  const self = {
    // Flat marker color, put down fast: a bit beside the outline.
    // Pale fur stops short of the line instead. The bit of page that stays free between the two is
    // what keeps a chalk outline readable around a white cat on a dark page.
    color(points, color, { dx = 2.4, dy = 1.9, shake = 1.7, base = false, gap = 0 } = {}) {
      if (base) put(paper ?? color, closedPath(points));
      if (gap) return put(color, closedPath(wobble(inset(points, gap), shake * 0.5, seedOf(points) + own.seed, true)));
      put(color, closedPath(move(wobble(points, shake, seedOf(points) + own.seed + 3, true), spill(dx, dy))));
    },
    // The same, for big shapes: colored in with visible strokes. "base" puts paper under them, and a
    // pale first layer, so the gaps look like marker and not like holes. "core" stays solid, so
    // no gap runs through a face.
    fill(points, color, { tip = 10.5, turn = -40, dx = 1.2, dy = 1, base = false, core, gap = 0 } = {}) {
      const seed = seedOf(points) + own.seed;
      if (base && paper) put(paper, closedPath(points));
      if (base) put(firstLayer(color), closedPath(wobble(gap ? inset(points, gap) : shrink(points, 0.93), gap ? 1 : 2, seed + 1, true)));
      if (core) put(color, closedPath(core));
      const d = scribble(gap ? inset(points, gap + 1.5) : move(points, spill(dx, dy)), { tip, turn: turn + own.lean, seed });
      if (d) layers.push({ raw: `<path fill="none" stroke="${color}" stroke-width="${tip}" stroke-linecap="round" d="${d}"/>` });
    },
    // One line of ink. "on" lists the furry shapes under it, the topmost first.
    line(points, { w = 4, shake = 1.7, on = [], color = "currentColor", soft = false } = {}) {
      const seed = seedOf(points) + own.seed;
      const hand = wobble(points, shake, seed);
      const sums = [0];
      for (let i = 1; i < hand.length; i++) sums.push(sums[i - 1] + far(hand[i], hand[i - 1]));
      const total = sums.at(-1);
      const widths = sums.map((s) => {
        const press = Math.min(1, 0.8 + s / 25) * Math.min(1, 0.55 + (total - s) / (soft ? total * 0.9 : 22));
        return w * press * (1 + 0.24 * drift(seed + 9, s / 15));
      });
      const inks = hand.map((p) => {
        const under = on.find(({ shape }) => inside(p, shape));
        return under ? inkOn(under.color) : color;
      });
      let start = 0;
      for (let i = 1; i < hand.length; i++) {
        const end = i === hand.length - 1;
        if (!end && !hand[i].corner && inks[i] === inks[start]) continue;
        const run = hand.slice(start, i + 1);
        const wide = widths.slice(start, i + 1);
        if (hand[i].past) {
          const [a, b] = [run.at(-2), run.at(-1)];
          const k = 3.6 / (far(a, b) || 1);
          run.push({ x: b.x + (b.x - a.x) * k, y: b.y + (b.y - a.y) * k });
          wide.push(wide.at(-1) * 0.7);
        }
        put(inks[start], strokePath(run, wide));
        start = i;
      }
    },
    raw(text) { layers.push({ raw: text }); },
    // Parts that can move on their own get a group with a name, so the page can animate them.
    group(name, draw) {
      self.raw(`<g class="${name}">`);
      const result = draw();
      self.raw("</g>");
      return result;
    },
    toString: () => layers.map((p) => p.raw ?? `<path fill="${p.color}" d="${p.d}"/>`).join(""),
  };
  return self;
}

// ---------------------------------------------------------------- the head

// Written around the middle of the face. Every pose uses this head, turned and moved.
// "line" is the ear as the pen draws it, "root" is where it goes on inside the head, without a line.
const EARS = {
  pointy: [
    { line: "-51 -21, -54 -42, -50 -64+, -36 -53, -21 -40", root: "-25 -29, -41 -19", inner: ["-45 -33, -45 -53!, -40 -35!, -38 -47!, -32 -41"] },
    { line: "16 -42, 29 -55, 45 -67+, 51 -46, 53 -23", root: "43 -18, 24 -29", inner: ["30 -46, 39 -57!, 36 -43!, 43 -53!, 43 -36"] },
  ],
  round: [
    { line: "-51 -21, -55 -34, -54 -46, -48 -54, -40 -54, -31 -47, -21 -40", root: "-25 -29, -41 -19", inner: ["-46 -32, -45 -46!, -40 -34!, -38 -44!, -33 -38"] },
    { line: "16 -42, 25 -50, 34 -58, 44 -60, 52 -53, 55 -39, 53 -23", root: "43 -18, 24 -29", inner: ["31 -44, 38 -51!, 37 -40!, 44 -49!, 45 -34"] },
  ],
  folded: [
    { line: "-50 -22, -50 -38, -42 -46, -22 -41", root: "-25 -29, -41 -19", flap: "-51 -33, -52 -20, -45 -13+, -32 -26, -23 -41" },
    { line: "17 -43, 38 -49, 49 -41, 52 -23", root: "43 -18, 24 -29", flap: "18 -42, 30 -28, 45 -14+, 52 -22, 51 -36" },
  ],
};
const CROWN = "-24 -39, -10 -43, 4 -44, 19 -42";
const FACE = "53 -24, 61 -5, 60 14, 49 30, 26 39, -2 41, -29 38, -50 28, -61 11, -60 -8, -50 -24, -44 -31";
const SKULL = "61 -5, 60 14, 49 30, 26 39, -2 41, -29 38, -50 28, -61 11, -60 -8, -50 -24, -38 -35, -23 -40, -10 -43, 4 -44, 18 -42, 36 -36, 53 -24";

const MOUTHS = {
  happy: "-10 13, -7 18, -2 18, 0.5 12.5!, 4 18.5, 9 18, 11.5 12",
  worried: "-8 19, -4 15, 0 17.5, 5 15, 9 18.5",
};

// The lower half of the ears is always colored in well, so they sit on the head without a seam.
const EAR_FOOT = ["-49 -24, -51 -38, -43 -47, -32 -46, -22 -40, -25 -29, -41 -19", "18 -42, 30 -50, 41 -53, 50 -42, 53 -25, 43 -18, 24 -29"];

// Leans an ear to the side and makes it a little taller or shorter. Its foot stays on the head.
function lean(points, [from, to], [side, up]) {
  const long = far(from, to);
  return points.map((p) => {
    const high = ((to.y - from.y) * (p.x - from.x) - (to.x - from.x) * (p.y - from.y)) / long;
    return high > 0 ? { ...p, x: p.x + high * side, y: p.y - high * up } : p;
  });
}

function drawEars(page, look, pose, { put, skull, below }) {
  const { fur, mark } = look.colors;
  EARS[look.ears].forEach((ear, i) => {
    const own = look.own.ears[i];
    const foot = at(ear.line);
    const place = (text) => move(lean(at(text), [foot[0], foot.at(-1)], own), pose.spot);
    const color = look.pattern === "points" || (look.pattern === "patches" && i === 1) ? mark : fur;
    const gap = gapOf(color);
    const shape = curve(place(`${ear.line}, ${ear.root}`), true);
    const top = curve(place(ear.line), true);
    page.fill(gap ? top : inset(top, 1.6), color, {
      base: true, tip: 8.5, dx: 0, dy: 0, gap, core: keepIn(curve(place(EAR_FOOT[i]), true), inset(shape, gap || 1.6)),
    });
    // Inside: one lazy scribble.
    for (const text of ear.inner ?? []) page.line(curve(place(text)), { w: 4.6, color: "#ef8fa0", shake: 0.5 });
    page.line(curve(place(ear.line)), { on: below });
    if (!ear.flap) return;
    const flap = curve(place(ear.flap));
    page.color(flap, color, { dx: 0.8, dy: 0.6, shake: 0.6, gap: gap / 2 });
    page.line(flap, { w: 3.8, on: [{ shape: skull, color: inkOn(fur) === INK ? fur : color }, { shape, color }, ...below] });
  });
}

function drawHead(page, look, pose, below) {
  const { spot, mood = "happy" } = pose;
  const { fur, mark } = look.colors;
  const put = (text) => move(at(text), spot);
  const dot = (x, y, rx, ry) => curve(move(blob(x, y, rx, ry, 0, 0.08), spot), true);
  const shape = curve(put(SKULL), true);
  const head = { shape, color: fur };
  const on = [head, ...below];
  const small = { dx: 0.8, dy: 0.6, shake: 0.6 };
  const [gap, markGap] = [gapOf(fur), gapOf(mark)];
  const room = markGap ? inset(shape, markGap) : shape;

  page.fill(shape, fur, { base: true, core: dot(0, 12, 44, 27), gap });

  // What lies under the eyes and the mouth decides their ink.
  const under = { left: fur, right: fur, mouth: fur };
  const paint = (points, tip, color = mark) => {
    const patch = keepIn(curve(points, true), room);
    if (tip) page.fill(patch, color, { tip, turn: -62, dx: 0.8, dy: 0.6, core: wobble(patch, 2, 7, true) });
    else page.color(patch, color);
    on.unshift({ shape: patch, color });
  };
  const stripe = (text, w = 6) => page.line(keepIn(curve(put(text)), room), { w, color: mark, soft: true });

  if (look.pattern === "tabby") {
    stripe("-13 -41, -10 -33, -11 -25", 6);
    stripe("1 -43, 2 -31, 1 -20", 7);
    stripe("15 -42, 13 -34, 14 -27", 6);
    stripe("-62 -7, -53 -7, -45 -4", 5.5);
    stripe("-61 5, -53 5, -49 6", 5);
    stripe("62 -9, 53 -8, 47 -5", 5.5);
    stripe("62 3, 55 4, 50 5", 5);
  } else if (look.pattern === "spots") {
    paint(move(blob(-29, -26, 9.5, 7.5, 20), spot));
    paint(move(blob(12, -31, 7, 6), spot));
    paint(move(blob(50, -10, 6.5, 8.5), spot));
    paint(move(blob(-52, 2, 6, 5), spot));
    paint(move(blob(33, 30, 6, 4.5, -20), spot));
  } else if (look.pattern === "patches") {
    paint(put("2 -52, 6 -30, 5 -12, 13 4, 24 14, 40 11, 52 4, 70 -4, 66 -40, 52 -80, 20 -60"), 11);
    paint(put("-80 20, -58 18, -42 25, -31 35, -28 56, -70 56"), 9);
    under.right = mark;
  } else if (look.pattern === "tuxedo") {
    paint(put("-1 -31, 3 -14, 6 2, 13 12, 27 18, 32 28, 25 40, 8 48, -16 48, -31 38, -33 27, -26 18, -13 12, -7 2, -5 -14"), 9);
    under.mouth = mark;
  } else if (look.pattern === "points") {
    under.mouth = drawMask(paint, put, fur, mark);
  }

  if (look.cheeks) {
    for (const text of [
      "-50 20!, -45 12!, -44 21!, -38 12!, -37 21!, -32 13!", "31 19!, 36 11!, 38 20!, 43 10!, 45 19!, 50 11!",
    ]) page.raw(cheek(curve(put(text))));
  }

  page.group("cat-ears", () => drawEars(page, look, pose, { put, skull: shape, below }));
  page.line(curve(put(CROWN)), { on: below });
  page.line(curve(put(FACE)), { on: below });

  page.group("cat-eyes", () => drawEyes(page, look, pose, { put, dot, under }));

  page.color(dot(0.5, 9.5, 4, 2.7), "#ea7687", small);
  page.line(curve(put(MOUTHS[mood])), { w: 3.2, shake: 0.3, color: inkOn(under.mouth) });

  for (const [side, middle, list] of [
    [0, "-20 9", ["-45 8, -58 5, -73 5", "-46 14.5, -60 15, -74 19"]],
    [1, "20 9", ["45 6, 59 2, 74 1", "46 12, 60 12, 75 14", "44 18, 57 21, 70 27"]],
  ]) {
    const [{ x, y }] = at(middle);
    for (const text of list) {
      const own = move(move(at(text), { x: -x, y: -y }), { x, y, turn: look.own.whiskers[side] });
      const whisker = curve(move(own, spot));
      const root = on.find((one) => inside(whisker[0], one.shape)) ?? head;
      page.line(whisker, { w: 2.9, shake: 0.5, on: [{ shape, color: root.color }, ...below] });
    }
  }
  return head;
}

// The dark face of a Siamese: a soft wide smudge from the forehead to the chin, darker in the
// middle. Lighter than the ears, so the mouth on it stays a mouth.
function drawMask(paint, put, fur, mark) {
  const [soft, deep] = [blend(fur, mark, 0.4), blend(fur, mark, 0.62)];
  paint(put("-5 -17, 5 -17, 10 -6, 15 5, 28 9, 38 19, 34 33, 20 46, 0 50, -20 46, -35 34, -39 20, -29 10, -15 6, -10 -5"), 9, soft);
  paint(put("0 -8, 5 0, 11 8, 21 13, 25 22, 18 31, 0 34, -18 32, -25 23, -20 13, -10 8, -5 0"), 8, deep);
  return deep;
}

// The page can set --cat-cheeks to the person's accent color. The group is the fallback.
const cheek = (points) => `<g stroke="#f07f7f"><path fill="none" stroke="var(--cat-cheeks,#f07f7f)" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round" d="${openPath(points)}"/></g>`;

function drawEyes(page, look, { asleep, glance = 0 }, { put, dot, under }) {
  const tight = { dx: 0, dy: 0, shake: 0.4 };
  const auto = look.eyeColor === "ink";
  for (const [side, x, y] of [["left", -23, 3], ["right", 23, 1.5]]) {
    const fur = under[side];
    const ink = inkOn(fur);
    const cx = x + glance;
    const line = (text, w) => page.line(curve(put(text)), { w, shake: 0.3, color: ink });
    if (asleep) {
      line(`${cx - 9} ${y}, ${cx - 4} ${y + 5}, ${cx + 3} ${y + 5.5}, ${cx + 9} ${y + 0.5}`, 3.8);
      if (look.eyes === "sparkle") {
        const out = Math.sign(x);
        line(`${cx + out * 9} ${y}, ${cx + out * 13} ${y + 3}`, 2.8);
        line(`${cx + out * 5} ${y + 4}, ${cx + out * 8} ${y + 8}`, 2.8);
      }
      continue;
    }
    const color = auto ? ink : look.colors.eye;
    if (look.eyes === "dots") {
      if (!auto) page.color(dot(cx, y, 7.2, 8), ink, tight);
      page.color(dot(cx, y, auto ? 5.4 : 4.6, auto ? 6.8 : 5.5), color, tight);
    } else if (look.eyes === "round") {
      const white = auto ? "#fffdf6" : color;
      page.color(dot(cx, y, 12.3, 13), ink === CHALK && contrast(white, fur) > 2 ? white : ink, tight);
      page.color(dot(cx, y, 9.4, 10), white, tight);
      page.color(dot(cx + 0.6, y + 0.8, 5.8, 7.2), inkOn(white), tight);
      page.color(dot(cx - 1.6, y - 2.4, 2, 2.2), white, tight);
    } else if (look.eyes === "sleepy") {
      // Almost closed, like the slow blink of a cat that feels safe: a slice of eye with both ends
      // up, like a smile. A flat lid would make the cat look annoyed.
      const slice = (w, ends, lid, low) => curve(put(`${cx - w} ${y + ends}!, ${cx - w * 0.5} ${y + lid - 1}, ${cx + w * 0.5} ${y + lid - 0.8}, ${cx + w} ${y + ends}!, ${cx + w * 0.74} ${y + low - 3}, ${cx} ${y + low}, ${cx - w * 0.74} ${y + low - 3.2}`), true);
      page.color(slice(auto ? 10.5 : 11.5, -3, 4.8, auto ? 11 : 13.4), ink, tight);
      if (!auto) page.color(slice(8.3, 0.8, 6.4, 11), color, tight);
    } else {
      if (ink === CHALK) page.color(dot(cx, y, 12, 13.4), CHALK, tight);
      page.color(dot(cx, y, 10, 11.6), INK, tight);
      if (!auto) page.color(dot(cx + 0.5, y + 5.5, 7.4, 4.8), color, tight);
      page.color(dot(cx - 3, y - 4.4, 4.2, 4.6), CHALK, tight);
      page.color(dot(cx + 4.4, y + 2.6, 2.3, 2.5), CHALK, tight);
    }
  }
}

// ---------------------------------------------------------------- things to wear

function drawWear(page, look, pose, head, below) {
  const top = (text) => move(at(text), pose.spot);
  const plain = { dx: 1.2, dy: 1, shake: 0.8 };
  const shape = (points, color, options = {}) => {
    page.color(curve(points, true), color, { ...plain, base: true });
    page.line(curve([...points, points[0]]), { w: 3.6, shake: 0.6, on: [head, ...below], ...options });
  };
  if (look.accessory === "flower") {
    for (const [x, y] of [[33, -46], [43, -38], [39, -26], [27, -26], [23, -38]]) shape(move(blob(x, y, 7.2, 6.8), pose.spot), "#fff6e6", { on: [], color: INK, w: 3 });
    page.color(curve(move(blob(33, -35, 6, 5.6), pose.spot), true), "#f6b73c", plain);
    page.line(curve(top("28 -37, 31 -41, 37 -39, 38 -33, 33 -29, 28 -33")), { w: 2.8, color: INK, shake: 0.4 });
  }
  if (look.accessory === "hat") {
    shape(top("-13 -42!, -16 -58, -15 -70!, 0 -72, 13 -73!, 13 -58, 15 -44!"), "#5b7fd6");
    page.line(curve(top("-13 -48, 0 -49, 14 -50")), { w: 6, color: "#f6c945", shake: 0.5 });
    shape(top("-25 -41, -14 -45, 0 -44, 15 -47, 27 -44, 25 -39, 12 -38, -10 -35, -24 -36"), "#5b7fd6");
  }
}

function drawBow(page, look, pose, on) {
  if (look.accessory !== "bow") return;
  const neck = (text) => move(at(text), pose.neck);
  for (const points of [
    neck("1 7!, -10 -2, -24 -5, -28 6, -25 18, -11 14"), neck("1 7!, 12 0, 25 -4, 30 7, 26 19, 13 14"),
    move(blob(1, 7, 5.5, 6.5), pose.neck),
  ]) {
    page.color(curve(points, true), "#e8505b", { dx: 1.2, dy: 1, shake: 0.8, base: true });
    page.line(curve([...points, points[0]]), { w: 3.6, shake: 0.6, on });
  }
}

function drawCollar(page, look, pose, below) {
  if (look.accessory !== "collar" && look.accessory !== "scarf") return;
  const neck = (text) => move(at(text), pose.neck);
  const plain = { dx: 1, dy: 0.8, shake: 0.7, base: true };
  const ink = { w: 3.4, shake: 0.5, on: below };
  const scarf = look.accessory === "scarf";
  const color = scarf ? "#4f9d8f" : "#e8505b";
  const around = curve(neck("-32 -9, -19 4, 0 8, 19 4, 33 -10"));
  const band = tube(around, () => (scarf ? 15 : 8.5));
  page.color(band, color, plain);
  if (scarf) {
    const stripe = (text) => page.line(curve(neck(text)), { w: 4, color: "#f7e3b0", shake: 0.4 });
    stripe("-20 -2, -23 8");
    stripe("-4 1, -5 14");
    if (pose.asleep) stripe("13 0, 15 12"); // the end lies under the cat, where it would only cover the paws
    else {
      const end = neck("8 7!, 6 23, 8 36!, 24 37!, 25 21, 22 4!");
      page.color(curve(end, true), color, plain);
      stripe("8 28, 16 29, 24 28");
      page.line(curve(end), ink);
      for (const x of [10, 16, 22]) page.line(curve(neck(`${x} 37, ${x - 1} 42`)), { ...ink, w: 2.8 });
    }
  }
  page.line(band, ink);
  if (!scarf) {
    const bell = move(blob(1, 17, 8, 7.8), pose.neck);
    page.color(curve(bell, true), "#f6c945", plain);
    page.line(curve([...bell, bell[0]]), ink);
    page.line(curve(neck("-3 18, 5 18.5")), { w: 2.6, color: INK, shake: 0.2 });
  }
}

// The whole head with what sits on it, and then the bow under the chin.
function drawFace(page, look, pose, below) {
  const head = page.group("cat-head", () => {
    const drawn = drawHead(page, look, pose, below);
    drawWear(page, look, pose, drawn, below);
    return drawn;
  });
  drawBow(page, look, pose, [head, ...below]);
}

// ---------------------------------------------------------------- tails and legs

const PAINTED_PAWS = ["tuxedo", "points", "socks"];

const TAIL_WIDTH = {
  long: (t) => 14 - 2 * t,
  short: (t) => 17 - 3 * t,
  fluffy: (t) => 14 + 30 * t,
};

// The fluffy one is a big soft brush: thin where it grows out of the cat, wide and round at the end,
// with a few locks of hair that stand off. It is drawn once, around the spot where it grows, and
// every pose puts it where it needs it.
const BRUSH = {
  middle: "0 0, 18 -2, 31 -12, 36 -28, 35 -45, 29 -64",
  edge: "1 9, 19 10, 37 4, 49 -6, 56 -18!, 50 -17!, 55 -27, 57 -40, 56 -55!, 49 -50!, 47 -60, 40 -70, 29 -74, 20 -69, 17 -60, 9 -62!, 13 -51, 14 -41, 7 -42!, 12 -33, 13 -24, 9 -14, 0 -9",
  hairs: ["30 -22, 33 -31, 32 -39", "41 -33, 42 -42, 39 -50", "24 -45, 25 -53, 29 -59"],
};
// Asleep, the same brush lies on the floor around the cat. Bending the standing one squashed it, so
// this one has its own lines, already in the right spot.
const SLEEPING_BRUSH = {
  middle: "183 154, 190 168, 178 175, 160 173, 142 172, 122 174",
  edge: "180 143, 191 151, 196 165, 193 179, 180 189, 160 192, 140 191, 126 188, 113 191!, 116 184, 107 178!, 114 174, 113 166, 124 158, 137 154, 146 143!, 152 149, 163 148, 172 153, 177 160",
  hairs: ["166 161, 176 164, 183 172", "142 165, 152 162, 162 165", "133 178, 144 181, 156 179"],
};

function drawTail(page, look, pose, below = []) {
  const { fur, mark } = look.colors;
  const fluffy = look.tail === "fluffy";
  const brush = pose.tail.fluffy.edge ? pose.tail.fluffy : BRUSH;
  const place = (text) => curve(fluffy && brush === BRUSH ? move(at(text), pose.tail.fluffy) : at(text));
  const center = place(fluffy ? brush.middle : pose.tail[look.tail]);
  const width = TAIL_WIDTH[look.tail];
  const shape = fluffy ? place(brush.edge) : tube(center, width);
  const [gap, markGap] = [gapOf(fur, 0.8), gapOf(mark, 0.8)];
  const room = markGap ? inset(shape, markGap) : shape;
  const on = [{ shape, color: fur }];
  const paint = (points) => {
    const patch = keepIn(points, room);
    page.color(patch, mark, { shake: 0.8 });
    on.unshift({ shape: patch, color: mark });
  };
  page.group("cat-tail", () => {
    page.color(shape, fur, { gap });
    if (look.pattern === "tabby") {
      for (const t of look.tail === "short" ? [0.45, 0.8] : [0.35, 0.52, 0.7, 0.87]) {
        const i = Math.round(t * (center.length - 1));
        const side = normal(center, i, false);
        const w = width(t) / 2;
        const p = center[i];
        const from = { x: p.x + side.x * w, y: p.y + side.y * w };
        const to = { x: p.x - side.x * w * 0.5, y: p.y - side.y * w * 0.5 };
        const stripe = curve([from, { x: p.x + side.x * w * 0.2 - side.y * 1.5, y: p.y + side.y * w * 0.2 + side.x * 1.5 }, to]);
        page.line(fluffy ? keepIn(stripe, inset(shape, 3)) : stripe, { w: 5.5, color: mark, soft: true });
      }
    } else if (look.pattern === "spots") {
      for (const t of [0.45, 0.8]) {
        const p = center[Math.round(t * (center.length - 1))];
        paint(curve(blob(p.x, p.y, fluffy ? 7 : 4.5, fluffy ? 6 : 4), true));
      }
    } else if (look.pattern === "patches") paint(tube(center, width, 0.3, 0.68));
    else if (look.pattern === "tuxedo" || look.pattern === "socks") paint(tube(center, width, 0.74));
    else if (look.pattern === "points") paint(fluffy ? shape : tube(center, width, 0.2));
    if (fluffy && look.pattern !== "tabby") for (const text of brush.hairs) page.line(place(text), { w: 2.8, shake: 0.6, soft: true, on });
    // "trim" leaves out the start of the inner side, where the tail grows out of the back.
    page.line(shape.slice(0, shape.length - (pose.trim ?? 0)), { on: below });
  });
}

function drawLeg(page, look, center, width, { color = true, line = true, on = [] } = {}) {
  const { fur, mark } = look.colors;
  const middle = curve(at(center));
  const shape = tube(middle, () => width);
  const sock = PAINTED_PAWS.includes(look.pattern) && { shape: tube(middle, () => width, 0.58), color: mark };
  if (color) {
    page.color(shape, fur, { dx: 1.6, dy: 1.4, shake: 0.9, gap: gapOf(fur, 0.8) });
    if (sock) page.color(sock.shape, mark, { dx: 1, dy: 1, shake: 0.7, gap: gapOf(mark, 0.8) });
  }
  if (!line) return;
  page.line(shape, { on });
  // Two toes.
  const end = middle.length - 1;
  const side = normal(middle, end, false);
  for (const k of [-0.18, 0.2]) {
    const x = middle[end].x + side.x * width * k - side.y * width * 0.42;
    const y = middle[end].y + side.y * width * k + side.x * width * 0.42;
    const toe = [{ x: x + side.y * 5.5, y: y - side.x * 5.5 }, { x, y }];
    page.line(curve(toe), { w: 2.5, shake: 0.2, color: inkOn(sock ? mark : fur) });
  }
}

// ---------------------------------------------------------------- bodies

function drawBody(page, look, pose) {
  const { fur, mark } = look.colors;
  const { marks, folds = [] } = pose;
  const put = (text) => move(at(text), pose.shift ?? {});
  const shape = curve(put(pose.body), true);
  const on = [{ shape, color: fur }];
  const room = gapOf(mark) ? inset(shape, gapOf(mark)) : shape;
  const paint = (points, big) => {
    const patch = keepIn(curve(points, true), room);
    if (big) page.fill(patch, mark, { tip: 11, turn: -20, dx: 0.8, dy: 0.6, core: wobble(patch, 2, 7, true) });
    else page.color(patch, mark, { dx: 1.2, dy: 1, shake: 1.2 });
    on.unshift({ shape: patch, color: mark });
  };
  page.fill(shape, fur, { base: true, turn: -52, gap: gapOf(fur) });
  if (look.pattern === "tabby") {
    for (const text of marks.stripes) page.line(keepIn(curve(put(text)), room), { w: 6, color: mark, soft: true });
  } else if (look.pattern === "spots") {
    for (const [x, y, rx, ry, turn] of marks.spots) paint(move(blob(x, y, rx, ry, turn), pose.shift ?? {}));
  } else if (look.pattern === "patches") {
    for (const text of marks.patches) paint(put(text), true);
  } else if (look.pattern === "tuxedo") paint(put(marks.bib));
  let aroundPaws = on;
  if (PAINTED_PAWS.includes(look.pattern)) {
    // Light paws on a dark cat: the line around them is chalk all the way, with a bit of dark fur left
    // between the two paws. Picking the ink spot by spot made that line jump from ink to chalk and back.
    const light = inkOn(fur) === CHALK && inkOn(mark) === INK;
    if (light) aroundPaws = [{ shape: inset(shape, 2.6), color: fur }];
    for (const text of marks.paws ?? []) {
      if (light) page.color(keepIn(curve(shrink(put(text), 0.84, 1), true), shape), mark, { dx: 0, dy: 0, shake: 0.6 });
      else paint(put(text));
    }
    // A paw line is also the edge of the fur next to it, so dark ink wins when it reads on either.
    if (inkOn(fur) === INK) on.splice(0, on.length - 1);
  }
  for (const text of pose.lines) page.line(curve(put(text)));
  for (const text of folds) page.line(curve(put(text)), { w: 3.6, shake: 1.2, on: aroundPaws });
  return on;
}

// The body with what it wears around the neck.
function drawTrunk(page, look, pose) {
  return page.group("cat-body", () => {
    const body = drawBody(page, look, pose);
    drawCollar(page, look, pose, body);
    return body;
  });
}

const SITTING = {
  body: "74 108, 62 129, 53 150, 49 169, 54 184, 70 189, 96 190, 120 190, 138 187, 147 173, 143 152, 134 130, 122 108",
  lines: [
    "75 118, 64 130, 54 150, 49 169, 53 183, 66 189, 80 188",
    "121 118, 134 132, 143 153, 147 172, 140 186, 128 190, 113 188",
  ],
  folds: [
    "84 154, 80 168, 77 181, 81 190, 91 191, 97 184, 97 171",
    "98 184, 103 191, 113 191, 118 182, 115 168, 110 155",
  ],
  marks: {
    stripes: [
      "52 146, 60 147, 67 151", "49 159, 58 160, 64 163", "50 173, 57 173, 62 175",
      "143 145, 134 148, 128 152", "146 159, 138 161, 132 164", "147 172, 139 174, 134 176",
    ],
    spots: [[65, 146, 7.5, 6], [131, 139, 6, 7], [131, 166, 8.5, 7, 15], [62, 171, 5, 6], [98, 142, 5, 4.5]],
    patches: ["40 146, 58 142, 72 150, 78 166, 70 184, 60 198, 36 190", "108 100, 111 124, 121 140, 138 147, 156 138, 144 100"],
    bib: "78 112, 80 130, 84 146, 97 157, 111 146, 117 130, 119 112",
    paws: ["79 175, 88 171, 96 175, 97 185, 91 193, 81 192, 76 183", "98 177, 107 172, 116 175, 118 184, 113 193, 103 193, 98 186"],
  },
};

const POSES = {
  sit: {
    ...SITTING,
    spot: { x: 98, y: 80, turn: -3 },
    neck: { x: 98, y: 120, turn: -2 },
    tail: {
      long: "136 178, 156 186, 173 178, 178 160, 169 146, 166 132, 176 122",
      fluffy: { x: 138, y: 180, sx: 0.96, sy: 1 },
      short: "138 176, 152 172, 160 160",
    },
    draw(page, look) {
      drawTail(page, look, this);
      const body = drawTrunk(page, look, this);
      drawFace(page, look, this, body);
    },
  },

  // A loaf with its tail around it.
  sleep: {
    asleep: true,
    spot: { x: 72, y: 134, turn: -8, sx: 0.93 },
    neck: { x: 74, y: 168, turn: -6, sx: 0.86 },
    body: "42 186, 38 168, 50 146, 76 128, 106 118, 138 118, 164 131, 182 153, 186 174, 176 187, 140 190, 100 190, 66 190",
    lines: [
      "104 119, 128 115, 150 121, 172 138, 184 157",
      "44 166, 40 178, 47 188, 70 190, 98 190, 126 191, 154 190",
    ],
    folds: ["50 187, 53 179, 63 177, 71 180, 73 189", "78 189, 80 181, 90 178, 99 181, 101 190"],
    marks: {
      stripes: ["126 114, 124 125, 127 134", "144 118, 140 129, 142 138", "162 129, 155 139, 155 147", "177 145, 168 151, 165 158"],
      spots: [[151, 131, 8.5, 6.5, 20], [169, 153, 6.5, 8, -20], [128, 160, 6.5, 5.5], [148, 164, 5, 4.5]],
      patches: ["130 104, 130 124, 138 142, 156 154, 176 158, 196 160, 196 130, 168 108", "30 160, 48 164, 58 176, 54 196, 30 194"],
      bib: "54 154, 53 164, 60 171, 77 174, 93 171, 101 163, 100 154",
      paws: ["48 194, 51 180, 62 176, 71 180, 74 194", "77 194, 80 181, 90 177, 99 181, 102 194"],
    },
    tail: {
      long: "180 156, 185 172, 172 184, 146 182, 126 184, 111 179",
      fluffy: SLEEPING_BRUSH,
      short: "180 156, 185 171, 174 183, 158 181",
    },
    trim: 9,
    draw(page, look) {
      const body = drawTrunk(page, look, this);
      drawTail(page, look, this, body);
      drawFace(page, look, this, body);
      page.line(curve(at("136 97, 148 95!, 138 108!, 151 106")), { w: 3.8, shake: 0.4 });
      page.line(curve(at("154 70, 170 67!, 157 85!, 175 82")), { w: 4.4, shake: 0.5 });
    },
  },

  // Peeking out of a cardboard box.
  box: {
    spot: { x: 100, y: 76, turn: 3, sx: 0.94 },
    neck: { x: 99, y: 111, turn: 2, sx: 0.92 },
    body: "74 98, 66 116, 62 134, 62 150, 138 150, 139 134, 134 116, 126 98",
    lines: ["75 110, 66 122, 62 138", "125 110, 135 121, 139 138"],
    marks: {
      stripes: ["62 121, 70 123, 76 126", "139 120, 131 123, 125 126"],
      spots: [[73, 122, 6, 5], [126, 126, 6.5, 6]],
      patches: ["108 96, 110 114, 118 126, 120 150, 146 150, 146 100"],
      bib: "80 100, 80 118, 88 132, 100 138, 112 131, 119 118, 119 100",
    },
    tail: {
      long: "146 138, 166 124, 180 107, 183 88, 176 72, 183 57",
      fluffy: { x: 146, y: 128, sx: 0.84, sy: 1 },
      short: "148 134, 165 118, 175 100",
    },
    draw(page, look) {
      const lines = { w: 3.8, shake: 1.1 };
      drawTail(page, look, this);
      page.color(curve(at("33 135!, 47 113!, 156 111!, 168 133!"), true), "#b07f4b", { base: true });
      page.line(curve(at("45 113, 100 113, 158 110")), lines);
      for (const flap of ["33 135!, 47 113!, 24 117!, 8 142!", "168 133!, 156 111!, 180 116!, 192 141!"]) {
        page.color(curve(at(flap), true), "#edc993", { base: true });
        page.line(curve(at(`${flap}, ${flap.split(",")[0]}`)), lines);
      }
      const body = drawTrunk(page, look, this);
      drawFace(page, look, this, body);
      const front = curve(at("33 135!, 35 162, 38 189!, 100 191, 163 188!, 165 160, 168 133!, 100 134"), true);
      page.color(front, "#dfb078", { base: true, dx: 0, dy: 0, shake: 0 });
      page.fill(front, "#e6ba84", { turn: -14, tip: 12 });
      page.line(curve(at("30 135, 34 160, 38 189+, 100 191, 163 188+, 165 160, 168 131")), lines);
      page.line(curve(at("32 135, 66 133, 100 134.5, 136 132, 171 133")), lines);
      for (const x of [128, 146]) {
        page.line(curve(at(`${x} 180, ${x + 0.5} 163`)), { w: 3, shake: 0.5, color: INK });
        page.line(curve(at(`${x - 6} 169, ${x + 0.5} 161!, ${x + 6} 168`)), { w: 3, shake: 0.4, color: INK });
      }
      drawLeg(page, look, "62 128, 60 137, 60 146", 18);
      drawLeg(page, look, "138 127, 140 136, 139 145", 18);
    },
  },

  // On the way.
  walk: {
    spot: { x: 129, y: 74, turn: 4, sx: 0.9 },
    neck: { x: 131, y: 109, turn: 5, sx: 0.86 },
    body: "152 98, 158 118, 152 137, 132 146, 100 144, 68 147, 46 138, 39 118, 49 102, 74 97, 106 99",
    lines: ["104 99, 76 96, 50 102, 39 118, 43 134", "66 147, 100 144, 134 146", "153 106, 158 119, 155 133"],
    marks: {
      stripes: ["54 99, 56 110, 61 117", "70 96, 69 108, 72 117", "86 97, 85 107, 87 115", "101 98, 100 106, 102 112"],
      spots: [[60, 116, 8, 7], [86, 109, 6.5, 5.5], [82, 133, 6, 5], [112, 131, 8, 6.5, 15]],
      patches: ["30 92, 56 90, 76 102, 78 120, 66 134, 48 146, 28 140", "104 152, 104 132, 118 122, 132 130, 136 152"],
      bib: "152 98, 132 104, 128 120, 134 138, 150 146, 168 134, 168 104",
    },
    tail: {
      long: "50 116, 34 108, 22 92, 23 74, 33 62, 30 46",
      fluffy: { x: 52, y: 118, sx: -0.8, sy: 0.95 },
      short: "50 114, 36 107, 28 94",
    },
    draw(page, look) {
      drawTail(page, look, this);
      const body = page.group("cat-body", () => {
        drawLeg(page, look, "82 136, 88 158, 96 178", 16);
        drawLeg(page, look, "120 136, 114 156, 104 175", 16);
        const near = [["58 126, 50 150, 38 173", 18], ["139 128, 146 152, 157 174", 17]];
        for (const [leg, width] of near) drawLeg(page, look, leg, width, { line: false });
        const drawn = drawBody(page, look, this);
        for (const [leg, width] of near) drawLeg(page, look, leg, width, { color: false, on: drawn });
        drawCollar(page, look, this, drawn);
        return drawn;
      });
      drawFace(page, look, this, body);
      for (const text of ["24 134, 9 135", "22 148, 5 151", "16 162, 6 164"]) page.line(curve(at(text)), { w: 3.4, shake: 0.6 });
    },
  },

  // Holding up a phone that has no signal.
  phone: {
    ...SITTING,
    shift: { x: -10, y: 0 },
    folds: SITTING.folds.slice(0, 1).concat("98 184, 103 191, 114 191"),
    marks: { ...SITTING.marks, spots: [[65, 146, 7.5, 6], [62, 171, 5, 6], [96, 140, 5, 4.5], [137, 178, 6.5, 5]] },
    spot: { x: 84, y: 82, turn: -6 },
    neck: { x: 87, y: 121, turn: -4 },
    glance: 2.6,
    mood: "worried",
    tail: {
      long: "50 178, 32 186, 17 176, 13 159, 22 146, 17 132",
      fluffy: { x: 54, y: 181, sx: -0.85, sy: 0.95 },
      short: "48 176, 34 173, 26 161",
    },
    draw(page, look) {
      drawTail(page, look, this);
      const body = drawTrunk(page, look, this);
      drawFace(page, look, this, body);
      const hold = { x: 161, y: 128, turn: 9 };
      const put = (text) => move(at(text), hold);
      const thin = { dx: 0.8, dy: 0.7, shake: 0.6 };
      const phone = "-18 -23, -16 -29, -10 -31, 9 -31, 15 -30, 18 -24, 18 0, 18.5 22, 16 29, 10 31, -10 31, -16 29.5, -18 24, -18.5 0";
      page.color(curve(put(phone), true), "#7f8fe0", { ...thin, base: true });
      page.color(curve(put("-12 -22!, 12 -23!, 13 19!, -12 20!"), true), "#fffaf0", thin);
      page.line(curve(put(`${phone}, -18 -22, -16.5 -28`)), { w: 3.8, shake: 0.8 });
      for (const text of ["-8 14, -8 9", "-2.5 14, -2.5 4", "3 14, 3 -2", "8.5 14, 8.5 -8"]) page.line(curve(put(text)), { w: 4, shake: 0.2, color: INK });
      page.line(curve(put("-9 -13, 0 0, 10 16")), { w: 4.4, shake: 0.5, color: "#e0394a" });
      drawLeg(page, look, "110 146, 126 157, 145 156", 16, { on: body });
    },
  },
};

// ---------------------------------------------------------------- the picture

const safeText = (text) => text
  .replace(/[^\t\n\r\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/gu, "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

// Cats are not traced from each other. Every coat (fur, pattern and its color) has its own lean of
// the ears, its own fan of whiskers and its own side where the color slips over the line. It follows
// from the coat alone, so a cat stays itself in every pose, with every hat and with other eyes.
function habits({ pattern }, { fur, mark }) {
  let seed = 5075; // picked so the default cat stays close to the first drawing of it
  for (const letter of pattern === "plain" ? fur : `${fur}${pattern}${mark}`) seed = Math.imul(seed ^ letter.charCodeAt(0), 0x01000193) >>> 0;
  seed %= 99991;
  const roll = (n, most) => hash(seed * 31 + n) * most;
  return {
    seed,
    ears: [[roll(1, 0.13), roll(2, 0.08)], [roll(3, 0.13), roll(4, 0.08)]],
    whiskers: [roll(5, 8), roll(6, 8)],
    spill: roll(7, 75),
    lean: roll(8, 14),
  };
}

// options:
//   pose   "sit" (default), "sleep", "box", "walk" or "phone"
//   size   width and height in px, 200 when left out
//   title  what a screen reader says; without it the drawing counts as decoration
//   paper  the color behind the cat, as hex or var(--name); shows in the gaps of the coloring
export function catSvg(look, options) {
  const { pose, size, title, paper } = options ?? {};
  const clean = cleanLook(look);
  const color = (key) => CHOICES[key].options.find((option) => option.value === clean[key])?.color ?? clean[key];
  clean.colors = { fur: color("fur"), mark: color("patternColor"), eye: color("eyeColor") };
  clean.own = habits(clean, clean.colors);
  const safePaper = typeof paper === "string" && (HEX.test(paper) || /^var\(--[a-z0-9-]+\)$/i.test(paper)) ? paper : undefined;
  const page = sheet(safePaper, clean.own);
  (Object.hasOwn(POSES, pose) ? POSES[pose] : POSES.sit).draw(page, clean);
  const px = Number.isFinite(size) && size > 0 ? size : 200;
  const named = typeof title === "string" && title ? `role="img"><title>${safeText(title)}</title>` : 'aria-hidden="true">';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="${px}" height="${px}" ${named}${page}</svg>`;
}
