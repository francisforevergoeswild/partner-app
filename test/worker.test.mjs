// The service worker, run in a pretend browser: what a notification says, and what happens offline.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";

const code = readFileSync(new URL("../sw.js", import.meta.url), "utf8");
const HOME = "https://name.github.io/app/";

function worker({ fetchFn = async () => new Response("new"), windows = [], uncontrolled = [] } = {}) {
  const listeners = {};
  const shown = [];
  const opened = [];
  const kept = new Map();
  const waited = []; // how often somebody had to wait until the patience was over
  const shell = {
    add: async (request) => { kept.set(request.url, new Response("kept")); },
    put: async (name, reply) => { kept.set(name.url ?? name, reply); },
  };
  const self = {
    location: new URL("sw.js", HOME),
    addEventListener: (name, work) => { listeners[name] = work; },
    skipWaiting: async () => {},
    registration: { scope: HOME, showNotification: async (title, options) => { shown.push({ title, ...options }); } },
    clients: {
      claim: async () => {},
      matchAll: async ({ includeUncontrolled }) => (includeUncontrolled ? [...windows, ...uncontrolled] : windows),
      openWindow: async (address) => opened.push(address),
    },
  };
  class PageRequest extends Request {
    constructor(address, { cache, ...options } = {}) { super(address, options); }
  }
  const caches = { open: async () => shell, match: async (name) => kept.get(name)?.clone() };
  runInContext(code, createContext({ self, caches, fetch: fetchFn, Request: PageRequest, URL, Date, Promise, clearTimeout, setTimeout: (work, ms) => setTimeout(() => { waited.push(ms); work(); }, ms / 100) }));
  const fire = async (name, event, onReply = () => {}) => {
    const waits = [];
    let reply;
    listeners[name]({ waitUntil: (work) => waits.push(work), respondWith: (work) => { reply = work; onReply(work); }, ...event });
    const answered = reply && await reply;
    await Promise.all(waits);
    return answered;
  };
  return { fire, shown, opened, kept, waited };
}
const page = (url) => ({ url, told: [], focused: 0, postMessage(word) { this.told.push(word); }, async focus() { this.focused++; } });
const pushed = (notice) => ({ data: { json: () => JSON.parse(notice) } });

test("a notification says the words of the post office, how it came, and the time", async () => {
  const open = page(HOME);
  const { fire, shown } = worker({ windows: [open] });
  await fire("push", pushed(JSON.stringify({ id: "n1", title: "Your Mochi has no data right now.", body: "They said they will text you once they can.", how: "said it", at: new Date().toISOString() })));
  assert.equal(shown[0].title, "Your Mochi has no data right now.");
  assert.match(shown[0].body, /^They said they will text you once they can\.\nsaid it, \d{1,2}[:.]\d\d/);
  assert.equal(shown[0].tag, "n1");
  assert.deepEqual([shown[0].icon, shown[0].badge], ["icons/icon-192.png", "icons/badge-96.png"]);
  assert.deepEqual(open.told, ["news"]);
});

test("a notice from another day says the day", async () => {
  const { fire, shown } = worker();
  await fire("push", pushed(JSON.stringify({ id: "n1", title: "x", body: "", how: "", at: new Date(Date.now() - 2 * 86_400_000).toISOString() })));
  assert.match(shown[0].body, /[A-Za-z]{3}/);
  assert.ok(!shown[0].body.startsWith("\n"));
});

test("a push nobody can read still shows something", async () => {
  for (const event of [{ data: null }, pushed("not json"), pushed("null"), pushed("{}")]) {
    const { fire, shown } = worker();
    await fire("push", event);
    assert.equal(shown[0].title, "There is something new.");
  }
});

test("a tap goes to the open app, or opens it, and never to another page of the same address", async () => {
  const [own, other] = [page(`${HOME}#x`), page("https://name.github.io/something-else/")];
  const event = { notification: { close() {} } };
  let one = worker({ uncontrolled: [other, own] });
  await one.fire("notificationclick", event);
  assert.deepEqual([own.focused, other.focused, one.opened.length], [1, 0, 0]);
  one = worker({ uncontrolled: [other] });
  await one.fire("notificationclick", event);
  assert.deepEqual(one.opened, [HOME]);
  assert.equal(other.focused, 0);
});

const get = (address, more = {}) => ({ request: { method: "GET", url: address, mode: "cors", ...more } });

test("the newest file when there is a connection, the kept one when there is none", async () => {
  const online = worker();
  await online.fire("install", {});
  assert.equal(await (await online.fire("fetch", get(`${HOME}style.css`))).text(), "new");
  const offline = worker({ fetchFn: async () => { throw new TypeError("offline"); } });
  await offline.fire("install", {});
  assert.equal(await (await offline.fire("fetch", get(`${HOME}style.css`))).text(), "kept");
  assert.equal(await (await offline.fire("fetch", get(`${HOME}?as=b`, { mode: "navigate" }))).text(), "kept", "the page opens whatever stands behind the ?");
});

test("a very slow connection and a broken site do not keep the app from opening", async () => {
  const slow = worker({ fetchFn: () => new Promise((done) => setTimeout(done, 200, new Response("late"))) });
  await slow.fire("install", {});
  assert.equal(await (await slow.fire("fetch", get(`${HOME}style.css`))).text(), "kept");
  const broken = worker({ fetchFn: async () => new Response("gone", { status: 503 }) });
  await broken.fire("install", {});
  assert.equal(await (await broken.fire("fetch", get(`${HOME}style.css`))).text(), "kept");
});

test("a silent connection costs the patience once, not once for every file", async () => {
  const silent = worker({ fetchFn: () => new Promise((done) => setTimeout(done, 1000, new Response("very late"))) });
  await silent.fire("install", {});
  const answer = (name) => new Promise((done) => {
    silent.fire("fetch", get(`${HOME}${name}`), (reply) => reply.then(async (one) => done(await one.text())));
  });
  // One after the other, like the page asks.
  for (const name of ["", "js/main.js", "js/ui.js", "js/doodles.js"]) assert.equal(await answer(name), "kept");
  assert.equal(silent.waited.length, 1);
});

test("a connection that answered is not taken for a silent one later", async () => {
  let version = 0;
  const online = worker({ fetchFn: async () => new Response(`version ${++version}`) });
  await online.fire("install", {});
  assert.equal(await (await online.fire("fetch", get(`${HOME}style.css`))).text(), "version 1");
  await new Promise((done) => setTimeout(done, 60)); // longer than the patience, which is 25 ms in here
  assert.equal(await (await online.fire("fetch", get(`${HOME}style.css`))).text(), "version 2");
});

test("the worker never touches the post office or anything else outside the app", async () => {
  const { fire } = worker();
  assert.equal(await fire("fetch", get("https://project.supabase.co/functions/v1/notice")), undefined);
  assert.equal(await fire("fetch", get("https://name.github.io/something-else/")), undefined);
  assert.equal(await fire("fetch", get(HOME, { method: "POST" })), undefined);
});
