// The page has to work from a project address like https://name.github.io/repository/,
// so nothing may point to the root of the site.

import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const read = (name) => readFileSync(join(root, name), "utf8");
const manifest = JSON.parse(read("manifest.webmanifest"));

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
  assert.match(read("app.js"), /serviceWorker\.register\("sw\.js"/);
});

test("every element the script asks for is on the page", () => {
  const ids = new Set([...read("index.html").matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
  for (const [, id] of read("app.js").matchAll(/\$\("([^"]+)"\)/g)) assert.ok(ids.has(id), id);
});

test("config.js holds nothing but the two public values", () => {
  const window = {};
  new Function("window", read("config.js"))(window);
  assert.deepEqual(Object.keys(window.PARTNER_APP_CONFIG), ["postOffice", "pushPublicKey"]);
  assert.ok(!/sb_secret_|service_role|eyJ/.test(read("config.js")));
});
