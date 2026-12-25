// The request handler: registering, sending, listing, and everything it has to refuse.

import test from "node:test";
import assert from "node:assert/strict";
import { createECDH, createHash, randomBytes } from "node:crypto";
import { createPostOffice, hashToken, LIMITS, makeToken } from "../supabase/functions/notice/index.ts";
import { memoryStorage } from "../tools/memory-storage.mjs";

const ADDRESS = "https://project.example/functions/v1/notice";

function newSubscription() {
  const ecdh = createECDH("prime256v1");
  return {
    endpoint: `https://web.push.apple.com/${randomBytes(12).toString("hex")}`,
    keys: { p256dh: ecdh.generateKeys().toString("base64url"), auth: randomBytes(16).toString("base64url") },
  };
}

function setUp() {
  const storage = memoryStorage();
  const pushed = [];
  const clock = { now: Date.parse("2026-12-25T09:00:00Z") };
  const answers = new Map(); // endpoint to outcome
  const office = createPostOffice({
    storage,
    publicKey: "public",
    health: async () => ({ database: "ok" }),
    now: () => clock.now,
    push: async (subscription, payload) => {
      pushed.push({ endpoint: subscription.endpoint, ...JSON.parse(payload) });
      return answers.get(subscription.endpoint) ?? { outcome: "sent", status: 201, reason: "" };
    },
  });
  async function post(body, headers = {}, address = ADDRESS) {
    const text = typeof body === "string" ? body : JSON.stringify(body);
    const reply = await office(new Request(address, { method: "POST", headers, body: text }));
    return { status: reply.status, headers: reply.headers, ...(await reply.json()) };
  }
  async function phone(label, room = "blue-moon", subscription = newSubscription()) {
    const answer = await post({ action: "register", room, label, subscription });
    assert.equal(answer.status, 201, answer.error);
    return { ...answer, subscription };
  }
  return { storage, pushed, clock, answers, office, post, phone };
}

test("tokens are long, random, and stored only as a hash", async () => {
  const { storage, phone } = setUp();
  const a = await phone("Phone A");
  assert.match(a.token, /^pa1_[A-Za-z0-9_-]{43}$/);
  assert.notEqual(makeToken(), makeToken());
  const expected = createHash("sha256").update(a.token).digest("hex");
  assert.equal(await hashToken(a.token), expected);
  assert.equal(storage.devices[0].token_hash, expected);
  assert.ok(!JSON.stringify(storage.devices).includes(a.token));
});

test("a notice reaches the other phones in the room, not the sender", async () => {
  const { pushed, post, phone, storage } = setUp();
  const a = await phone("Phone A");
  const b = await phone("Phone B");
  const answer = await post({ token: a.token, kind: "arrive", place: "Work" });
  assert.equal(answer.status, 200);
  assert.equal(answer.text, "Phone A arrived at Work");
  assert.equal(answer.sent, 1);
  assert.equal(pushed.length, 1);
  assert.equal(pushed[0].endpoint, b.subscription.endpoint);
  assert.equal(pushed[0].text, "Phone A arrived at Work");
  assert.equal(pushed[0].source, "shortcut");
  assert.equal(storage.events[0].delivery.results[0].status, 201);
});

test("the token works in the header and in the body, also with a stray line break", async () => {
  const { post, phone } = setUp();
  const a = await phone("Phone A");
  assert.equal((await post({ kind: "hello", source: "tap" }, { "x-device-token": a.token })).status, 200);
  assert.equal((await post({ kind: "hello", token: `${a.token}\n` })).status, 200);
});

test("words typed by hand are understood", async () => {
  const { post, phone } = setUp();
  const { token } = await phone("Phone A");
  assert.equal((await post({ token, kind: "Arrived ", place: " Home " })).text, "Phone A arrived at Home");
  assert.equal((await post({ token, kind: "Leave", place: "Work" })).text, "Phone A left Work");
  assert.equal((await post({ token, kind: "Charging", place: "" })).text, "Phone A started charging");
  assert.equal((await post({ token, kind: "unplugged" })).text, "Phone A stopped charging");
});

test("field names with a capital letter, as a phone keyboard types them, are understood", async () => {
  const { post, phone } = setUp();
  const { token } = await phone("Phone A");
  assert.equal((await post({ Token: token, "Kind ": "Arrive", Place: "Work" })).text, "Phone A arrived at Work");
});

test("the list shows the last 20 notices, newest first, with their source", async () => {
  const { post, phone, clock } = setUp();
  const a = await phone("Phone A");
  const b = await phone("Phone B");
  for (let i = 1; i <= 22; i++) {
    clock.now += 10_000;
    await post({ token: a.token, kind: "arrive", place: `Stop ${i}`, source: i % 2 ? "tap" : "shortcut" });
  }
  const list = await post({ action: "events", token: b.token });
  assert.equal(list.events.length, 20);
  assert.equal(list.events[0].text, "Phone A arrived at Stop 22");
  assert.equal(list.events[0].source, "shortcut");
  assert.equal(list.events[1].source, "tap");
  assert.equal(list.events[0].mine, false);
  assert.deepEqual(list.others, ["Phone A"]);
  assert.equal((await post({ action: "events", token: a.token })).events[0].mine, true);
  assert.ok(!JSON.stringify(list).includes("push.apple.com"), "no push address leaves the post office");
});

test("rooms do not see each other", async () => {
  const { post, phone, pushed } = setUp();
  const a = await phone("Phone A", "room-one");
  const b = await phone("Phone B", "room-two");
  assert.equal((await post({ token: a.token, kind: "hello" })).sent, 0);
  assert.equal(pushed.length, 0);
  const list = await post({ action: "events", token: b.token });
  assert.deepEqual(list.events, []);
  assert.deepEqual(list.others, []);
});

test("a phone that moves to another room leaves its old notices behind", async () => {
  const { post, phone, storage } = setUp();
  const a = await phone("Phone A", "room-one");
  await post({ token: a.token, kind: "arrive", place: "Home" });
  const moved = await post({ action: "register", room: "room-two", label: "New name", subscription: a.subscription }, { "x-device-token": a.token });
  assert.equal(moved.status, 200);
  assert.equal(moved.token, undefined);
  assert.equal(storage.devices.length, 1);
  assert.deepEqual((await post({ action: "events", token: a.token })).events, []);
  assert.equal((await post({ token: a.token, kind: "hello" })).text, "New name says hello");
});

test("a missing or wrong token is refused", async () => {
  const { post, phone, storage } = setUp();
  await phone("Phone A");
  for (const token of [undefined, "", "wrong", makeToken(), 5, { a: 1 }]) {
    for (const action of ["send", "events"]) {
      assert.equal((await post({ action, kind: "hello", token })).status, 401);
    }
  }
  assert.equal(storage.events.length, 0);
});

test("a token in the address is refused, even a correct one", async () => {
  const { office, post, phone, storage } = setUp();
  const a = await phone("Phone A");
  for (const address of [`${ADDRESS}?token=${a.token}`, `${ADDRESS}?x=${a.token}`, `${ADDRESS}/${a.token}`, `${ADDRESS}?token=anything`]) {
    const answer = await post({ token: a.token, kind: "hello" }, {}, address);
    assert.equal(answer.status, 400);
    assert.match(answer.error, /address/);
    assert.equal((await office(new Request(address))).status, 400);
  }
  assert.equal(storage.events.length, 0);
});

test("a phone can send only so many notices per minute", async () => {
  const { post, phone, clock, pushed } = setUp();
  const a = await phone("Phone A");
  const b = await phone("Phone B");
  for (let i = 0; i < LIMITS.noticesPerMinute; i++) assert.equal((await post({ token: a.token, kind: "hello" })).status, 200);
  assert.equal((await post({ token: a.token, kind: "hello" })).status, 429);
  assert.equal(pushed.length, LIMITS.noticesPerMinute);
  assert.equal((await post({ token: b.token, kind: "hello" })).status, 200, "the other phone is not held back");
  clock.now += 61_000;
  assert.equal((await post({ token: a.token, kind: "hello" })).status, 200);
});

test("a room takes a few phones, and new phones are limited per hour", async () => {
  const { post, phone } = setUp();
  for (let i = 0; i < LIMITS.devicesPerRoom; i++) await phone(`Phone ${i}`);
  const full = await post({ action: "register", room: "blue-moon", label: "One more", subscription: newSubscription() });
  assert.equal(full.status, 403);
  for (let i = LIMITS.devicesPerRoom; i < LIMITS.newDevicesPerHour; i++) await phone("Phone", `other-room-${i}`);
  const late = await post({ action: "register", room: "last-room", label: "Late", subscription: newSubscription() });
  assert.equal(late.status, 429);
});

test("a subscription that is gone is removed, and the phone is told", async () => {
  const { post, phone, answers, pushed, storage } = setUp();
  const a = await phone("Phone A");
  const b = await phone("Phone B");
  answers.set(b.subscription.endpoint, { outcome: "gone", status: 410, reason: "" });
  assert.equal((await post({ token: a.token, kind: "hello" })).gone, 1);
  assert.equal(storage.devices[1].subscription, null);
  assert.equal((await post({ token: a.token, kind: "hello" })).sent, 0);
  assert.equal(pushed.length, 1);
  assert.equal((await post({ action: "events", token: b.token })).notifications, false);
});

test("the same browser registered twice does not get its own notices", async () => {
  const { post, phone, pushed } = setUp();
  const first = await phone("Phone A");
  const second = await phone("Phone A again", "blue-moon", first.subscription);
  assert.equal((await post({ token: second.token, kind: "hello" })).sent, 0);
  assert.equal(pushed.length, 0);
});

test("wrong input gets a useful answer and never a crash", async () => {
  const { post, phone } = setUp();
  const { token } = await phone("Phone A");
  const good = { action: "register", room: "blue-moon", label: "X", subscription: newSubscription() };
  const cases = [
    ["not json", 400, /JSON/], ["[]", 400, /JSON/], ["null", 400, /JSON/], ["", 400, /JSON/],
    [{ token }, 400, /kind/], [{ token, kind: "dance" }, 400, /one of/], [{ token, kind: "constructor" }, 400, /one of/],
    [{ token, kind: "arrive", place: "x".repeat(41) }, 400, /at most 40/], [{ token, kind: "arrive", place: { a: 1 } }, 400, /place/],
    [{ action: "dance" }, 400, /action/],
    [{ ...good, room: "abc" }, 400, /at least 6/], [{ ...good, label: "" }, 400, /name/], [{ ...good, label: undefined }, 400, /name/],
    [{ ...good, subscription: null }, 400, /subscription/],
    [{ ...good, subscription: { ...good.subscription, keys: { p256dh: "AAAA", auth: "AAAA" } } }, 400, /subscription/],
    [{ ...good, subscription: { ...good.subscription, endpoint: "https://evil.example/x" } }, 400, /push service/],
    ["x".repeat(LIMITS.bodyCharacters + 1), 413, /too long/],
  ];
  for (const [body, status, words] of cases) {
    const answer = await post(body);
    assert.equal(answer.status, status, JSON.stringify(body)?.slice(0, 80));
    assert.match(answer.error, words);
    assert.equal(answer.headers.get("access-control-allow-origin"), "*");
  }
});

test("control characters cannot get into a notification", async () => {
  const { post, phone } = setUp();
  const { token } = await phone("Pho\u202ene\n A");
  assert.equal((await post({ token, kind: "arrive", place: "Wo\u0000rk\r\n" })).text, "Pho ne A arrived at Wo rk");
});

test("browsers on another address may call, and other methods are refused", async () => {
  const { office } = setUp();
  const preflight = await office(new Request(ADDRESS, { method: "OPTIONS" }));
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), "*");
  assert.match(preflight.headers.get("access-control-allow-headers"), /x-device-token/);
  assert.equal((await office(new Request(ADDRESS, { method: "DELETE" }))).status, 405);
  const health = await (await office(new Request(ADDRESS))).json();
  assert.equal(health.post_office, "open");
});

test("a broken database gives a plain answer without details", async (t) => {
  t.mock.method(console, "error", () => {});
  const storage = { ...memoryStorage(), findDeviceByTokenHash: async () => { throw new Error("secret detail"); } };
  const office = createPostOffice({ storage, publicKey: "", health: async () => ({}), push: async () => {} });
  const reply = await office(new Request(ADDRESS, { method: "POST", body: JSON.stringify({ token: makeToken(), kind: "hello" }) }));
  assert.equal(reply.status, 500);
  assert.ok(!(await reply.text()).includes("secret detail"));
});
