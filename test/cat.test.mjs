// The cat is drawn from a look that comes from the other person's phone, so these tests care
// about two things: every cat is a whole drawing, and nothing foreign gets into it.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CHOICES, DEFAULT_LOOK, catSvg, cleanLook } from "../js/cat.js";

const POSES = ["sit", "sleep", "box", "walk", "phone"];
const PARTS = ["cat-tail", "cat-body", "cat-head", "cat-ears", "cat-eyes"];
const KEYS = ["fur", "pattern", "patternColor", "eyes", "eyeColor", "ears", "tail", "cheeks", "accessory"];

// Only these tags, attributes and values may ever appear. Anything else fails the test.
const NUMBER = /^\d+(\.\d+)?$/;
const PAINT = /^(none|currentColor|#[0-9a-f]{3}|#[0-9a-f]{6}|var\(--[a-z-]+(,#[0-9a-f]{6})?\))$/i;
const ALLOWED = {
  svg: {
    xmlns: /^http:\/\/www\.w3\.org\/2000\/svg$/, viewBox: /^0 0 200 200$/, width: NUMBER, height: NUMBER,
    "aria-hidden": /^true$/, role: /^img$/,
  },
  title: {},
  g: { class: /^cat-(tail|body|head|ears|eyes)$/, stroke: PAINT },
  path: {
    d: /^[Mlqt\d. Z-]+$/, fill: PAINT, stroke: PAINT, "stroke-width": NUMBER,
    "stroke-linecap": /^round$/, "stroke-linejoin": /^round$/,
  },
};

// A small strict reader: every tag closes in order, every attribute is quoted and known.
function readSvg(svg) {
  const open = [];
  const seen = [];
  let title = null;
  let rest = svg;
  while (rest) {
    const text = rest.match(/^[^<]+/);
    if (text) {
      assert.equal(open.at(-1), "title", `loose text: ${text[0].slice(0, 40)}`);
      assert.doesNotMatch(text[0], /&(?!(amp|lt|gt|quot|#39);)/, "a loose &");
      title = text[0];
      rest = rest.slice(text[0].length);
      continue;
    }
    const tag = rest.match(/^<(\/?)([a-z]+)((?: [a-zA-Z-]+="[^"<]*")*)(\/?)>/);
    assert.ok(tag, `not a tag: ${rest.slice(0, 80)}`);
    const [whole, closing, name, attributes, single] = tag;
    if (closing) assert.equal(open.pop(), name);
    else {
      assert.ok(Object.hasOwn(ALLOWED, name), `unknown tag ${name}`);
      const names = new Set();
      for (const [, key, value] of attributes.matchAll(/ ([a-zA-Z-]+)="([^"]*)"/g)) {
        assert.ok(Object.hasOwn(ALLOWED[name], key), `unknown attribute ${key}`);
        assert.match(value, ALLOWED[name][key], `${name} ${key}`);
        assert.ok(!names.has(key), `${key} twice`);
        names.add(key);
      }
      seen.push(name);
      if (!single) open.push(name);
    }
    rest = rest.slice(whole.length);
    if (rest) assert.ok(open.length, "something after the drawing");
  }
  assert.equal(open.length, 0, "a tag stays open");
  assert.equal(seen[0], "svg");
  assert.ok(seen.filter((name) => name === "path").length > 20, "a cat has more lines than this");
  return { title };
}

// The furthest any path goes, so nothing is cut off at the edge.
function reach(svg) {
  const box = { left: 999, top: 999, right: -999, bottom: -999 };
  for (const [, d] of svg.matchAll(/ d="([^"]+)"/g)) {
    let [x, y] = [0, 0];
    for (const [, letter, numbers] of d.matchAll(/([MlqtZ])([^MlqtZ]*)/g)) {
      const n = (numbers.match(/-?(?:\d+\.\d+|\.\d+|\d+)/g) ?? []).map(Number);
      if (letter === "Z") continue;
      if (letter === "M") [x, y] = n;
      else { x += n.at(-2); y += n.at(-1); }
      box.left = Math.min(box.left, x); box.right = Math.max(box.right, x);
      box.top = Math.min(box.top, y); box.bottom = Math.max(box.bottom, y);
    }
  }
  return box;
}

test("the module has no imports and does not touch the page", () => {
  const code = readFileSync(join(import.meta.dirname, "../js/cat.js"), "utf8").replace(/^\s*\/\/.*$/gm, "");
  assert.doesNotMatch(code, /\bimport\b|\brequire\b|\bdocument\b|\bwindow\b|Math\.random|Date\b/);
});

test("the choices are complete, named and cannot be changed by accident", () => {
  assert.deepEqual(Object.keys(CHOICES).sort(), [...KEYS].sort());
  assert.deepEqual(Object.keys(DEFAULT_LOOK).sort(), [...KEYS].sort());
  for (const { name, type, options } of Object.values(CHOICES)) {
    assert.ok(name);
    assert.ok(["choice", "color", "switch"].includes(type));
    assert.ok(options.length >= 2);
    assert.equal(new Set(options.map((option) => option.value)).size, options.length);
    for (const option of options) {
      assert.match(option.name, /^[A-Z][a-z ]+$/);
      if (type === "color") assert.match(option.color, /^#[0-9a-f]{6}$/);
    }
  }
  const offered = (key) => CHOICES[key].options.map((option) => option.value);
  assert.deepEqual(offered("pattern"), ["plain", "tabby", "spots", "patches", "tuxedo", "points", "socks"]);
  assert.deepEqual(offered("eyes"), ["dots", "round", "sleepy", "sparkle"]);
  assert.deepEqual(offered("ears"), ["pointy", "round", "folded"]);
  assert.deepEqual(offered("tail"), ["long", "fluffy", "short"]);
  assert.deepEqual(offered("cheeks"), [true, false]);
  assert.deepEqual(offered("accessory"), ["none", "bow", "collar", "scarf", "flower", "hat"]);
  for (const color of ["white", "black", "grey", "cream", "ginger", "brown", "pink", "lilac", "sky"]) assert.ok(offered("fur").includes(color), color);
  assert.throws(() => { CHOICES.fur.options[0].color = "red"; }, TypeError);
  assert.throws(() => { DEFAULT_LOOK.fur = "red"; }, TypeError);
});

test("every option in every pose is a whole, safe drawing", () => {
  for (const pose of POSES) {
    const plain = catSvg(DEFAULT_LOOK, { pose });
    for (const key of KEYS) {
      for (const { value } of CHOICES[key].options) {
        const svg = catSvg({ ...DEFAULT_LOOK, [key]: value }, { pose });
        readSvg(svg);
        // Closed eyes have no color, and dots and round eyes sleep the same way.
        const hidden = pose === "sleep" && ["eyes", "eyeColor"].includes(key);
        if (value !== DEFAULT_LOOK[key] && !hidden) assert.notEqual(svg, plain, `${pose} ignores ${key} ${value}`);
      }
    }
  }
});

test("patterns, ears, tails and things to wear go together, and nothing is cut off", () => {
  for (const pose of POSES) {
    for (const pattern of CHOICES.pattern.options) {
      for (const ears of CHOICES.ears.options) {
        for (const tail of CHOICES.tail.options) {
          const i = ears.value.length + tail.value.length + pattern.value.length;
          const accessory = CHOICES.accessory.options[i % 6].value;
          const eyes = CHOICES.eyes.options[i % 4].value;
          const look = { fur: "white", pattern: pattern.value, patternColor: "black", ears: ears.value, tail: tail.value, accessory, eyes, eyeColor: "green" };
          const svg = catSvg(look, { pose });
          readSvg(svg);
          const box = reach(svg);
          const where = `${pose} ${JSON.stringify(look)} ${JSON.stringify(box)}`;
          assert.ok(box.left >= 0 && box.top >= 0 && box.right <= 200 && box.bottom <= 200, where);
        }
      }
    }
  }
});

test("the color slips another way on every coat, but never off the paper", () => {
  for (const pose of POSES) {
    for (const fur of CHOICES.fur.options) {
      for (const [tail, ears, accessory] of [["long", "round", "scarf"], ["fluffy", "pointy", "hat"], ["short", "folded", "flower"]]) {
        for (const pattern of ["plain", "points", "patches"]) {
          const look = { ...DEFAULT_LOOK, fur: fur.value, pattern, tail, ears, accessory };
          const box = reach(catSvg(look, { pose }));
          assert.ok(box.left >= 0 && box.top >= 0 && box.right <= 200 && box.bottom <= 200, `${pose} ${JSON.stringify(look)} ${JSON.stringify(box)}`);
        }
      }
    }
  }
});

test("any hex color works", () => {
  for (const color of ["#000", "#fff", "#FFFFFF", "#12aBc9", "#777777"]) {
    const look = { ...DEFAULT_LOOK, fur: color, patternColor: color, eyeColor: color };
    assert.equal(cleanLook(look).fur, color.toLowerCase());
    for (const pose of POSES) readSvg(catSvg(look, { pose }));
  }
});

test("the same look gives the same drawing", () => {
  for (const pose of POSES) {
    const look = { ...DEFAULT_LOOK, pattern: "patches", accessory: "scarf" };
    const first = catSvg(look, { pose, size: 96, title: "Mochi" });
    catSvg({ fur: "black" }, { pose: "box" });
    assert.equal(catSvg({ ...look }, { pose, size: 96, title: "Mochi" }), first);
  }
});

test("the outline follows the text color of the page", () => {
  for (const pose of POSES) assert.ok(catSvg({}, { pose }).includes('fill="currentColor"'));
});

test("the face can be read on any fur", () => {
  const ink = (look) => new Set([...catSvg({ ...DEFAULT_LOOK, pattern: "plain", ...look }).matchAll(/fill="(#2b2733|#fbf4e4)"/g)].map((m) => m[1]));
  assert.deepEqual(ink({ fur: "white" }), new Set(["#2b2733"]));
  assert.deepEqual(ink({ fur: "black" }), new Set(["#fbf4e4"]));
});

// What stands between <g class="name"> and the </g> that closes it.
function part(svg, name) {
  const start = svg.indexOf(`<g class="${name}">`);
  assert.notEqual(start, -1, `no ${name}`);
  let deep = 0;
  for (const tag of svg.slice(start).matchAll(/<(\/?)g[ >]/g)) {
    deep += tag[1] ? -1 : 1;
    if (!deep) return svg.slice(start, start + tag.index);
  }
  return assert.fail(`${name} stays open`);
}

test("the parts that can move have their own group, once, in every pose", () => {
  for (const pose of POSES) {
    for (const look of [{}, { ears: "folded", tail: "fluffy", accessory: "hat" }, { ears: "round", tail: "short", eyes: "sleepy", accessory: "bow" }]) {
      const svg = catSvg({ ...DEFAULT_LOOK, ...look }, { pose });
      assert.deepEqual([...svg.matchAll(/class="([^"]*)"/g)].map((m) => m[1]).sort(), [...PARTS].sort(), pose);
      for (const name of PARTS) assert.match(part(svg, name), /<path /, `${pose} ${name} is empty`);
      // Ears and eyes move with the head. The tail and the body do not hang on it.
      const head = part(svg, "cat-head");
      for (const name of ["cat-ears", "cat-eyes"]) assert.ok(head.includes(`class="${name}"`), `${pose} ${name}`);
      for (const name of ["cat-tail", "cat-body"]) assert.ok(!head.includes(`class="${name}"`), `${pose} ${name}`);
      assert.doesNotMatch(svg, /<(style|animate)|style=/);
    }
  }
});

test("pale fur stays away from the outline, so a chalk line can be read on a dark page", () => {
  const only = (svg, color) => reach(svg.replace(/<path [^>]*>/g, (tag) => (tag.includes(`fill="${color}"`) ? tag : "")));
  const space = (fur, name, pose) => {
    const inside = part(catSvg({ ...DEFAULT_LOOK, pattern: "plain", cheeks: false, fur }, { pose }), name);
    const [line, color] = [only(inside, "currentColor"), only(inside, CHOICES.fur.options.find((option) => option.value === fur).color)];
    return Math.min(color.left - line.left, line.right - color.right, color.top - line.top);
  };
  for (const pose of POSES) {
    for (const fur of ["white", "cream", "mint"]) {
      assert.ok(space(fur, "cat-ears", pose) > 1.5, `${fur} ears, ${pose}: ${space(fur, "cat-ears", pose)}`);
      if (pose !== "sleep") assert.ok(space(fur, "cat-tail", pose) > 1.5, `${fur} tail, ${pose}: ${space(fur, "cat-tail", pose)}`);
    }
    // The other cats are colored in quickly, right up to the line and over it.
    if (pose !== "sleep") assert.ok(space("white", "cat-tail", pose) > space("ginger", "cat-tail", pose) + 1, `ginger tail, ${pose}`);
  }
});

test("cats with another coat are not traced from each other, and a hat does not change the cat", () => {
  // The outline alone, without any color.
  const lines = (look) => [...part(catSvg({ ...DEFAULT_LOOK, pattern: "plain", ...look }), "cat-ears").matchAll(/fill="currentColor" d="([^"]+)"/g)].map((m) => m[1]).join();
  const all = CHOICES.fur.options.map(({ value }) => lines({ fur: value }));
  assert.equal(new Set(all).size, all.length);
  assert.notEqual(lines({ pattern: "spots" }), lines({}));
  for (const same of [{ accessory: "hat" }, { eyes: "round" }, { eyeColor: "green" }, { cheeks: false }, { tail: "short" }, { patternColor: "black" }, { fur: "#f5a553" }]) {
    assert.equal(lines(same), lines({}), JSON.stringify(same));
  }
});

test("size, title, pose and paper", () => {
  assert.match(catSvg({}, { size: 48 }), / width="48" height="48" /);
  for (const size of [undefined, 0, -5, NaN, Infinity, "48", '1" onload="x', {}]) assert.match(catSvg({}, { size }), / width="200" height="200" /);
  assert.equal(readSvg(catSvg({}, { title: "Mochi's cat <3 & \"more\"" })).title, "Mochi&#39;s cat &lt;3 &amp; &quot;more&quot;");
  assert.equal(readSvg(catSvg({}, { title: "</title><script>alert(1)</script>" })).title, "&lt;/title&gt;&lt;script&gt;alert(1)&lt;/script&gt;");
  assert.equal(readSvg(catSvg({}, { title: "a\u0000\u0008\ud800b\ufffe \u{1f431}" })).title, "ab \u{1f431}");
  assert.match(catSvg({}, { title: "Mochi" }), /role="img"><title>Mochi<\/title>/);
  for (const title of [undefined, null, "", 5, {}, Symbol("x")]) {
    assert.match(catSvg({}, { title }), /aria-hidden="true"/);
    assert.doesNotMatch(catSvg({}, { title }), /<title>/);
  }
  const sit = catSvg({});
  for (const pose of [undefined, null, "dance", "constructor", "__proto__", "toString", 3, {}]) assert.equal(catSvg({}, { pose }), sit);
  assert.equal(catSvg({}, null), sit);
  assert.equal(catSvg(), sit);
  for (const paper of ["#fbf6ea", "#fff", "var(--paper)"]) {
    const svg = catSvg({}, { paper });
    readSvg(svg);
    assert.ok(svg.includes(`fill="${paper}"`));
  }
  for (const paper of ["red", "url(#x)", '#fff"/><script>', "var(--a,url(x))", "var(--a)\n", 5, {}]) assert.equal(catSvg({}, { paper }), sit);
});

test("cleanLook keeps what is right", () => {
  const look = { fur: "sky", pattern: "points", patternColor: "#ABC", eyes: "sparkle", eyeColor: "violet", ears: "folded", tail: "short", cheeks: false, accessory: "hat" };
  assert.deepEqual(cleanLook(look), { ...look, patternColor: "#abc" });
  assert.deepEqual(cleanLook(JSON.parse(JSON.stringify(look))), { ...look, patternColor: "#abc" });
  assert.deepEqual(cleanLook({ fur: "black" }), { ...DEFAULT_LOOK, fur: "black" });
  assert.deepEqual(cleanLook(cleanLook(look)), cleanLook(look));
});

test("cleanLook turns garbage into a cat and never throws", () => {
  const angry = new Proxy({}, { get() { throw new Error("no"); }, has() { throw new Error("no"); }, ownKeys() { throw new Error("no"); } });
  const { proxy: gone, revoke } = Proxy.revocable({}, {});
  revoke();
  const loop = {};
  loop.fur = loop;
  const garbage = [
    undefined, null, true, false, 0, -1, NaN, Infinity, 10n, "", "ginger", "x".repeat(2_000_000), Symbol("cat"),
    [], ["black"], {}, new Date(), new Map([["fur", "black"]]), () => {}, /x/, Object.create(null), angry, gone, loop,
  ];
  for (const thing of garbage) {
    assert.deepEqual(cleanLook(thing), DEFAULT_LOOK);
    assert.equal(catSvg(thing), catSvg(DEFAULT_LOOK));
  }
  const fresh = cleanLook(null);
  fresh.fur = "black";
  assert.equal(cleanLook(null).fur, DEFAULT_LOOK.fur);
});

test("nothing foreign gets into the drawing, whatever field it is in", () => {
  const attacks = [
    '"><script>alert(1)</script>', "<script>alert(1)</script>", '" onload="alert(1)', "javascript:alert(1)",
    "url(https://example.com/x.png)", 'red" href="https://example.com', "#fff;background:url(//example.com)",
    '#fff"/><image href="x"/>', "#ffff", "#ff", "#ggg", "#fff\n", " #fff", "#fff ", "rgb(0,0,0)", "currentColor", "none", "inherit",
    "var(--x)", "constructor", "__proto__", "toString", "hasOwnProperty", "Black", "black ", "x".repeat(1_000_000),
    { toString: () => "black" }, ["black"], { value: "black" }, 1, 0, null, "true", "false",
  ];
  for (const attack of attacks) {
    for (const key of KEYS) {
      if (key === "accessory" && attack === "none") continue;
      const clean = cleanLook({ ...DEFAULT_LOOK, [key]: attack });
      assert.deepEqual(clean, DEFAULT_LOOK, `${key} let ${String(attack).slice(0, 40)} through`);
    }
    const everywhere = Object.fromEntries(KEYS.map((key) => [key, attack]));
    readSvg(catSvg(everywhere));
  }
  const extra = JSON.parse('{"fur":"black","__proto__":{"pattern":"spots"},"onload":"alert(1)","colors":{"fur":"red"},"style":"x"}');
  assert.deepEqual(Object.keys(cleanLook(extra)).sort(), [...KEYS].sort());
  assert.equal({}.pattern, undefined);
  readSvg(catSvg(extra));
});
