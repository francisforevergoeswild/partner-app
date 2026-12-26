// The files of the app itself. It has to work from a project address like
// https://name.github.io/repository/, so nothing may point to the root of the site.

import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const read = (name) => readFileSync(join(root, name), "utf8");
const manifest = JSON.parse(read("manifest.webmanifest"));
const all = readdirSync(root, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && !entry.name.endsWith(".png"))
  .map((entry) => join(entry.parentPath, entry.name).slice(root.length + 1).replaceAll("\\", "/"));
const scripts = all.filter((name) => name.startsWith("js/"));

function pngSize(name) {
  const file = readFileSync(join(root, name));
  assert.equal(file.subarray(1, 4).toString("latin1"), "PNG");
  return `${file.readUInt32BE(16)}x${file.readUInt32BE(20)}`;
}

test("the manifest makes a Home Screen app with relative paths", () => {
  assert.equal(manifest.display, "standalone");
  const from = "https://name.github.io/repository/manifest.webmanifest";
  assert.equal(new URL(manifest.start_url, from).href, "https://name.github.io/repository/");
  assert.equal(new URL(manifest.scope, from).href, "https://name.github.io/repository/");
});

test("every icon exists in the size it claims", () => {
  assert.equal(pngSize("icons/badge-96.png"), "96x96");
  for (const icon of manifest.icons) assert.equal(pngSize(icon.src), icon.sizes);
  assert.equal(pngSize("icons/apple-touch-icon.png"), "180x180");
});

test("everything the page links to exists and is relative", () => {
  const links = [...read("index.html").matchAll(/\s(?:href|src)="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(links.length >= 6);
  for (const link of links) {
    assert.ok(!/^(\/|https?:)/.test(link), link);
    assert.ok(existsSync(join(root, link)), link);
  }
});

test("every import leads to a file, and nothing is loaded from somewhere else", () => {
  for (const name of scripts) {
    for (const [, from] of read(name).matchAll(/^import .* from "([^"]+)";/gm)) {
      assert.match(from, /^\.\.?\//, `${name} imports ${from}`);
      assert.ok(existsSync(join(root, name, "..", from)), `${name} imports ${from}`);
    }
  }
});

test("the worker keeps every file the app needs without a connection", () => {
  const kept = [.../const FILES = \[([^;]*)\];/.exec(read("sw.js"))[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  for (const name of [...scripts, "style.css", "config.js", "manifest.webmanifest"]) assert.ok(kept.includes(name), `${name} is missing in sw.js`);
  for (const name of kept) assert.ok(name === "./" || existsSync(join(root, name)), `${name} is in sw.js but not here`);
});

test("config.js holds nothing but the two public values", () => {
  const window = {};
  new Function("window", read("config.js"))(window);
  assert.deepEqual(Object.keys(window.PARTNER_APP_CONFIG), ["postOffice", "pushPublicKey"]);
  assert.ok(!/sb_secret_|service_role|eyJ/.test(read("config.js")));
});

test("the name of the app stands in three places, so a new name is easy", () => {
  const holds = ["index.html", "manifest.webmanifest", "sw.js", "style.css", ...scripts].filter((name) => /partner app/i.test(read(name)));
  assert.deepEqual(holds.sort(), ["index.html", "js/texts.js", "manifest.webmanifest"]);
  assert.equal(manifest.name, "Partner App");
  assert.match(read("index.html"), /<title>Partner App<\/title>/);
});

test("words from a person can only become text: one place reads markup, and it never gets any", () => {
  for (const name of scripts.filter((one) => one !== "js/cat.js")) {
    const found = read(name).match(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|DOMParser/g) ?? [];
    assert.deepEqual(found, name === "js/ui.js" ? ["innerHTML"] : [], name);
  }
  // drawing() only ever gets the app's own pens and the cat, never a name or a sentence.
  const given = [...read("js/ui.js").matchAll(/(?<!function )drawing\((.+?)\);/g)].map((m) => m[1]).sort();
  assert.deepEqual(given, ['DOODLES[name]', 'STRINGS[theirs ? "held" : "loose"]', "catSvg(cleanLook(look), { pose })"].sort());
});

test("the page allows no code from anywhere else", () => {
  const rule = /Content-Security-Policy" content="([^"]+)"/.exec(read("index.html"))[1];
  assert.match(rule, /default-src 'self'/);
  assert.ok(!/unsafe|\*;/.test(rule.replace(/http:\/\/[^ ;]+:\*/g, "")), rule);
  assert.ok(!/\sstyle="|\son[a-z]+="/.test(read("index.html")));
});

// ---------------------------------------------------------------- can everybody read it?

function light(hex) {
  const part = (at) => {
    const value = parseInt(hex.slice(at, at + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * part(1) + 0.7152 * part(3) + 0.0722 * part(5);
}
const contrast = (a, b) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05);
const css = read("style.css");
const colors = (block) => Object.fromEntries([...block.matchAll(/--([a-z-]+): (#[0-9a-f]{6})/g)].map((m) => [m[1], m[2]]));

test("words are easy to read on both papers", () => {
  const day = colors(/:root \{([^}]+)\}/.exec(css)[1]);
  const nights = [...css.matchAll(/:root(?::not\(\[data-paper="light"\]\)|\[data-paper="dark"\]) \{([^}]+)\}/g)].map((m) => colors(m[1]));
  assert.equal(nights.length, 2);
  assert.deepEqual(nights[0], nights[1], "the night of the phone and the picked night are the same");
  for (const page of [day, nights[0]]) {
    for (const words of ["ink", "soft", "good", "bad"]) {
      for (const under of ["paper", "card"]) assert.ok(contrast(page[words], page[under]) >= 4.5, `${words} on ${under}: ${contrast(page[words], page[under])}`);
    }
  }
});

test("the grey words that wait in an empty field can be read too", () => {
  const strength = [...css.matchAll(/::placeholder \{ color: var\(--soft\); opacity: (\.\d+|1);/g)].map((m) => Number(m[1]));
  assert.ok(strength.length >= 2);
  const over = (top, under, part) => `#${[1, 3, 5].map((at) => Math.round(parseInt(top.slice(at, at + 2), 16) * part + parseInt(under.slice(at, at + 2), 16) * (1 - part)).toString(16).padStart(2, "0")).join("")}`;
  for (const { soft, card } of [colors(/:root \{([^}]+)\}/.exec(css)[1]), colors(/:root\[data-paper="dark"\] \{([^}]+)\}/.exec(css)[1])]) {
    for (const part of strength) assert.ok(contrast(over(soft, card, part), card) >= 4.5);
  }
});

test("words are easy to read on all eight colors, and each one has a name", async () => {
  const { T } = await import("../js/texts.js");
  const onAccent = /--on-accent: (#[0-9a-f]{6})/.exec(css)[1];
  const accents = [...css.matchAll(/\[data-accent="([a-z]+)"\] \{ --accent: (#[0-9a-f]{6})/g)];
  assert.deepEqual(accents.map((m) => m[1]), Object.keys(T.colors));
  assert.equal(accents.length, 8);
  for (const [, name, color] of accents) assert.ok(contrast(onAccent, color) >= 6, `${name}: ${contrast(onAccent, color)}`);
});

// ---------------------------------------------------------------- what must never be in a public repository

test("nothing private and no long dashes in any file", () => {
  assert.ok(all.length > 30);
  for (const name of all) {
    const text = read(name);
    assert.ok(!/[\u2013\u2014]/.test(text), `long dash in ${name}`);
    assert.ok(!/\S -{2} \S/.test(name.endsWith(".sql") ? text.replace(/^(.*?)-- /gm, "$1") : text), `two hyphens as a dash in ${name}`);
    assert.ok(!/[A-Z]:[\\/]+Users|\/Users\/|\/home\/[a-z]/.test(text), `a path of a computer in ${name}`);
    assert.ok(!/sb_secret_[A-Za-z0-9_-]{12}|eyJ[A-Za-z0-9_-]{20}/.test(text), `a key in ${name}`);
    const mails = (text.match(/(?<![\w\/.+-])[\w.+-]+@[\w-]+\.[a-z]{2,}/gi) ?? []).filter((mail) => !/@example\.(com|org)$/.test(mail));
    assert.deepEqual(mails, [], `an email address in ${name}`);
  }
});
