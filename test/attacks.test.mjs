// What somebody could try who wants to break in, to break it, or to use the free room up.

import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { LIMITS } from "../supabase/functions/notice/index.ts";
import { ADDRESS, JPEG, newSubscription, setUp } from "./helpers.mjs";
import { running } from "./stand-in.mjs";

const from = (address) => ({ "x-forwarded-for": address });
const many = (count, work) => Promise.all(Array.from({ length: count }, (_, i) => work(i)));
const count = (answers, code) => answers.filter((one) => (one.ok ? "ok" : one.code) === code).length;
const quote = (person, text = "x") => ({ action: "post", token: person.token, type: "quote", text });
const picture = (person) => ({ action: "post", token: person.token, type: "picture", picture: JPEG });

// ---------------------------------------------------------------- guessing

test("guessing codes: a thousand tries at the same moment are still only ten", async () => {
  const { post } = setUp();
  const a = await post({ action: "start", name: "Sam" });
  const answers = await many(200, () => post({ action: "join", code: "ABCD-EFGH", name: "X" }, from("9.9.9.9")));
  assert.ok(count(answers, "bad_code") <= LIMITS.wrongCodesPerHour, `${count(answers, "bad_code")} real answers`);
  assert.equal(count(answers, "bad_code") + count(answers, "too_many_codes"), 200);
  // The tenth and the right one come from one place, so even the right one has to wait. Everybody else gets in.
  for (let i = 0; i < 12; i++) await post({ action: "join", code: "ABCD-EFGH", name: "X" }, from("9.9.9.9"));
  assert.equal((await post({ action: "join", code: a.invite, name: "X" }, from("9.9.9.9"))).code, "too_many_codes");
  assert.equal((await post({ action: "join", code: a.invite, name: "Robin" }, from("8.8.8.8"))).ok, true);
});

test("guessing keys: the same, and a wrong key never says whether it was close", async () => {
  const { post, pair } = setUp();
  const { a } = await pair();
  const { key } = await post({ action: "automation_add", token: a.token, kind: "awake" });
  const wrong = [key.slice(0, -1) + (key.endsWith("A") ? "B" : "A"), "key1_" + "x".repeat(43), "", 5, null, {}, ["key1_"], a.token];
  const answers = [];
  for (const one of wrong) answers.push(await post({ key: one }, from("9.9.9.9")));
  assert.equal(new Set(answers.map((one) => JSON.stringify([one.status, one.code, one.error]))).size, 1);
  const burst = await many(200, () => post({ key: wrong[1] }, from("7.7.7.7")));
  assert.ok(count(burst, "wrong_key") <= LIMITS.wrongKeysPerHour);
});

// ---------------------------------------------------------------- many pairs, many calls

test("one place can only start so many pairs, also when it deletes each one again", async () => {
  const { post, clock, storage } = setUp();
  const start = async (address) => {
    const one = await post({ action: "start", name: "X" }, from(address));
    if (one.ok) await post({ action: "leave", token: one.token });
    return one;
  };
  let made = 0;
  for (let i = 0; i < 20; i++) made += (await start("9.9.9.9")).ok ? 1 : 0;
  assert.equal(made, LIMITS.newPairsPerHourFromOnePlace);
  assert.equal((await start("8.8.8.8")).ok, true, "somebody else is not stopped by that");
  for (let hour = 0; hour < 5; hour++) {
    clock.now += 3_601_000;
    for (let i = 0; i < 20; i++) made += (await start("9.9.9.9")).ok ? 1 : 0;
  }
  assert.equal(made, LIMITS.newPairsPerDayFromOnePlace);
  assert.equal(storage.people.length, 0);
  const burst = await many(100, () => start("7.7.7.7"));
  assert.ok(count(burst, "ok") <= LIMITS.newPairsPerHourFromOnePlace);
});

test("a network of many addresses is stopped by the end for everybody together", async () => {
  const { post } = setUp();
  const answers = [];
  for (let i = 0; i < LIMITS.newPairsPerHour + 20; i++) answers.push(await post({ action: "start", name: "X" }, from(`10.0.${i >> 8}.${i & 255}`)));
  assert.equal(count(answers, "ok"), LIMITS.newPairsPerHour);
  assert.equal(answers.at(-1).code, "too_many_pairs");
});

test("notices and posts: taking one back does not make room for the next, and a burst does not slip through", async () => {
  const { post, pair, tap, storage, clock, pushed } = setUp();
  const { a, b } = await pair();
  const burst = await many(60, () => tap(a, "hello"));
  assert.ok(count(burst, "ok") <= LIMITS.noticesPerMinute, `${count(burst, "ok")} at once`);
  assert.ok(pushed.length <= LIMITS.noticesPerMinute + 1);
  clock.now += 61_000;
  let sent = 0;
  for (let i = 0; i < 30; i++) {
    const one = await tap(b, "hello");
    if (one.ok) { sent++; await post({ action: "remove", token: b.token, id: one.notice.id }); }
  }
  assert.equal(sent, LIMITS.noticesPerMinute);

  sent = 0;
  for (let i = 0; i < 25; i++) {
    const one = await post(quote(a));
    if (one.ok) { sent++; await post({ action: "remove", token: a.token, id: one.post.id }); }
  }
  assert.equal(sent, LIMITS.postsPerDay);
  const posts = await many(60, () => post(quote(b)));
  assert.ok(count(posts, "ok") <= LIMITS.postsPerDay);
  assert.ok(storage.posts.length <= LIMITS.postsPerDay);
});

test("the switch for pausing cannot be used to ring somebody's phone without end", async () => {
  const { post, pair, pushed } = setUp();
  const { a } = await pair();
  for (let i = 0; i < 100; i++) assert.equal((await post({ action: "me", token: a.token, paused: i % 2 === 0 })).ok, true);
  assert.ok(pushed.length <= LIMITS.noticesPerMinute + 1);
});

test("a new cat, a new name, a new phone or a look at the home screen rings nobody, however often", async () => {
  const { post, pair, pushed, storage } = setUp();
  const { a } = await pair();
  const before = pushed.length;
  for (let i = 0; i < 50; i++) {
    await post({ action: "me", token: a.token, name: `Sam ${i}`, cat: { fur: "black" } });
    await post({ action: "phone", token: a.token, subscription: newSubscription() });
    await post({ action: "home", token: a.token });
    await post({ action: "seen", token: a.token, ids: [randomUUID()] });
  }
  assert.equal(pushed.length, before);
  assert.equal(storage.phones.length, 2, "one phone for each of them");
});

test("somebody who calls without a pause gets a brake, and nobody else feels it", async () => {
  const { post, clock } = setUp();
  const answers = await many(LIMITS.callsPerMinuteFromOnePlace + 50, () => post({ action: "home", token: "x" }, from("9.9.9.9")));
  assert.equal(count(answers, "too_fast"), 50);
  assert.equal((await post({ action: "home", token: "x" }, from("8.8.8.8"))).code, "unknown_token");
  clock.now += 60_000;
  assert.equal((await post({ action: "home", token: "x" }, from("9.9.9.9"))).code, "unknown_token");
});

test("the address the network itself writes down counts before one a caller can make up", async () => {
  const { post } = setUp();
  const answers = [];
  for (let i = 0; i < 15; i++) answers.push(await post({ action: "start", name: "X" }, { "cf-connecting-ip": "9.9.9.9", ...from(`10.0.0.${i}`) }));
  assert.equal(count(answers, "ok"), LIMITS.newPairsPerHourFromOnePlace);
});

// ---------------------------------------------------------------- the picture store

test("the picture store cannot be filled: not from one place, not by one pair, not by all together", async () => {
  const world = setUp();
  const { post, pair, storage, pictures, clock } = world;
  // One place with many pairs.
  let made = 0;
  for (let i = 0; i < 5; i++) {
    const { a } = await pair({ phones: false, nicknames: false });
    for (let k = 0; k < LIMITS.postsPerDay; k++) made += (await post(picture(a), from("9.9.9.9"))).ok ? 1 : 0;
    assert.equal((await post(quote(a), from("9.9.9.9"))).ok, i >= 3, "a quote still works for whoever has posts left");
  }
  assert.equal(made, LIMITS.picturesPerDayFromOnePlace);
  assert.equal(pictures.files.size, made);

  // One pair, over a long time.
  clock.now += 100_000_000;
  const { a, b } = await pair({ phones: false, nicknames: false });
  const { pair_id, id } = storage.people.at(-1);
  const old = (n) => ({ pair_id, person_id: id, type: "picture", body: {}, created_at: new Date(clock.now - 1000 - n).toISOString(), seen: true });
  for (let n = 0; n < LIMITS.picturesPerPair; n++) await storage.addPost({ id: randomUUID(), ...old(n) });
  const full = await post(picture(a));
  assert.deepEqual([full.status, full.code], [409, "pair_pictures_full"]);
  assert.equal((await post(quote(a))).ok, true);
  const mine = storage.posts.find((one) => one.pair_id === pair_id && one.type === "picture");
  assert.equal((await post({ action: "remove", token: b.token, id: mine.id })).ok, true);
  assert.equal((await post(picture(a))).ok, true, "there is room again");

  // Everybody together.
  const others = await pair({ phones: false, nicknames: false });
  for (let n = storage.posts.filter((one) => one.type === "picture").length; n < LIMITS.picturesOfAll; n++) {
    await storage.addPost({ id: randomUUID(), ...old(n), pair_id: "somebody else" });
  }
  const none = await post(picture(others.a));
  assert.deepEqual([none.status, none.code], [507, "no_room"]);
  assert.equal((await post(quote(others.a))).ok, true);
  assert.ok(LIMITS.picturesOfAll * LIMITS.pictureBytes < 1_000_000_000, "under the free room of Supabase");
});

test("a refused picture leaves nothing in the store and does not count", async (t) => {
  t.mock.method(console, "error", () => {});
  const { post, pair, pictures, storage } = setUp();
  const { a } = await pair({ phones: false });
  const uses = storage.uses.length;
  storage.addPost = async () => { throw new Error("the table is broken"); };
  assert.equal((await post(picture(a), from("9.9.9.9"))).status, 500);
  assert.equal(pictures.files.size, 0);
  assert.equal(storage.uses.length, uses);
});

// ---------------------------------------------------------------- strange bodies

test("a body without an end is not read to the end", async () => {
  const { office } = setUp();
  let given = 0;
  const endless = new ReadableStream({ pull(control) { given += 65_536; control.enqueue(new Uint8Array(65_536).fill(120)); } });
  const reply = await office(new Request(ADDRESS, { method: "POST", body: endless, duplex: "half" }));
  assert.equal(reply.status, 413);
  assert.ok(given < 2 * LIMITS.bodyBytes, `${given} bytes were read`);
});

test("a body that says it is long is not read at all, and a long one is refused whatever it says", async () => {
  const { office } = setUp();
  let read = false;
  const body = { getReader() { read = true; throw new Error("read"); } };
  const headers = new Headers({ "content-length": "5000000" });
  assert.equal((await office({ url: ADDRESS, method: "POST", headers, body })).status, 413);
  assert.equal(read, false);
  const long = JSON.stringify({ action: "start", name: "X", more: "x".repeat(LIMITS.bodyCharacters) });
  assert.equal((await office(new Request(ADDRESS, { method: "POST", body: long }))).status, 413);
  const huge = JSON.stringify({ action: "post", type: "picture", picture: "x".repeat(LIMITS.bodyBytes) });
  assert.equal((await office(new Request(ADDRESS, { method: "POST", body: huge }))).status, 413);
});

const deep = (levels) => "[".repeat(levels) + "]".repeat(levels);
test("boxes in boxes in boxes do not bring it down", async () => {
  const { post, pair } = setUp();
  const { a } = await pair({ phones: false });
  assert.equal((await post(deep(4000))).code, "not_json");
  for (const body of [
    `{"action":"me","token":"${a.token}","cat":{"fur":${deep(3000)}}}`,
    `{"action":"me","token":"${a.token}","name":${deep(3000)}}`,
    `{"action":"post","type":"picture","token":"${a.token}","picture":${deep(200_000)}}`,
    `{"action":"post","type":"picture","token":"${a.token}","picture":"${JPEG}","words":${deep(100_000)}}`,
  ]) {
    const { status, code } = await post(body);
    assert.ok(status >= 400 && status < 500 && code !== "office_problem", `${status} ${code}`);
  }
});

// Every field of every action, filled with things that do not belong there.
const ODD = [
  null, true, false, 0, -1, 1e308, 0.1, "", " ", "\u0000", "\u200b", "\u202e", "\ud800", "x".repeat(4000), [], {}, [null], [[]], { a: 1 }, ["a", "b"],
  "__proto__", "constructor", "toString", "hasOwnProperty", "'; drop table people; --", "eq.1", "in.(1,2)", "*", "a,b)", "%00", "../../x", "<script>alert(1)</script>",
  { $ne: null }, { toString: 1 }, { length: 1e9 }, "null", "undefined", "NaN", "2026-12-25", "https://", "javascript:alert(1)", "file:///etc/passwd",
];
const FIELDS = {
  start: ["name"], join: ["code", "name"], invite: [], me: ["name", "nickname", "cat", "paused"], phone: ["subscription"], home: [], say: ["kind", "text", "source"],
  post: ["id", "type", "text", "from", "title", "artist", "link", "words", "picture"], kept: ["id", "type", "after"], seen: ["ids"], remove: ["id"],
  automations: [], automation_add: ["kind", "place"], automation_key: ["id"], automation_remove: ["id"], place_add: ["place"], place_remove: ["place"],
};
const GOOD = {
  code: "ABCD-EFGH", name: "Sam", nickname: "Mochi", cat: { fur: "black" }, paused: false, kind: "say", text: "is here", source: "tap", type: "quote", from: "me",
  title: "A song", artist: "Somebody", link: "https://example.com/", words: "yes", picture: JPEG, place: "Home",
};

for (const [where, begin] of [["in memory", async () => setUp()], ["on Supabase", running]]) {
  test(`anything can stand in any field, and it never breaks, never tells a secret and never writes one down (${where})`, async (t) => {
    const written = [];
    for (const name of ["error", "log", "warn", "info"]) t.mock.method(console, name, (...words) => written.push(words.join(" ")));
    const { post } = await begin();
    const [a, stranger] = [await post({ action: "start", name: "Sam" }), await post({ action: "start", name: "Eve" })];
    const b = await post({ action: "join", code: a.invite, name: "Robin" });
    assert.ok(b.ok && stranger.ok);
    const secrets = [a.token, b.token, stranger.token, stranger.invite];
    let calls = 0;
    const attempt = async (body) => {
      calls++;
      const reply = await post(body);
      const text = JSON.stringify({ ...reply, headers: undefined });
      assert.notEqual(reply.code, "office_problem", `${JSON.stringify(body).slice(0, 200)}\n${written.at(-1)}`);
      assert.ok(reply.status < 500, text);
      // Only a key or a token that was made this very moment may be in an answer.
      for (const secret of secrets) assert.ok(!text.includes(secret), JSON.stringify(body).slice(0, 200));
    };
    for (const [action, fields] of Object.entries(FIELDS)) {
      for (const field of fields) {
        for (const odd of ODD) await attempt({ action, token: b.token, ...Object.fromEntries(fields.map((name) => [name, GOOD[name]])), [field]: odd });
      }
      for (const token of ODD) if (!["start", "join"].includes(action) || token !== null) await attempt({ action, name: "", ...{ token } });
    }
    for (const odd of ODD) {
      await attempt({ action: odd });
      await attempt({ key: odd });
      await attempt({ kind: odd, token: b.token, source: "tap" });
      await attempt({ action: "phone", token: b.token, subscription: { endpoint: odd, keys: odd } });
      await attempt({ action: "phone", token: b.token, subscription: { endpoint: "https://web.push.apple.com/x", keys: { p256dh: odd, auth: odd } } });
    }
    assert.ok(calls > 1000, `${calls} calls`);
    assert.deepEqual(written, [], "nothing of all this is in the log");
    const home = await post({ action: "home", token: b.token });
    assert.equal(home.ok, true, "and the app still works");
  });
}

// ---------------------------------------------------------------- other people's things

test("a phone can only be reached through a real push service, so the office calls nobody else", async () => {
  const { post, pair, pushed, tap } = setUp();
  const { a, b } = await pair({ phones: false });
  const { keys } = newSubscription();
  for (const endpoint of [
    "http://web.push.apple.com/x", "https://localhost/x", "https://127.0.0.1/x", "https://[::1]/x", "https://169.254.169.254/latest/meta-data", "https://10.0.0.1/",
    "https://project.supabase.co/rest/v1/people", "https://web.push.apple.com.evil.example/x", "https://evil.example/web.push.apple.com", "https://web.push.apple.com@evil.example/x",
    "https://evil.example#web.push.apple.com", "https://web.push.apple.com:8443/x", "https://user:word\u0040web.push.apple.com/x", "file:///etc/passwd", "//web.push.apple.com/x", "https://push.apple.com.evil.example/x",
  ]) {
    const { status, code } = await post({ action: "phone", token: a.token, subscription: { endpoint, keys } });
    assert.ok(status === 400 && ["bad_subscription", "bad_push_service"].includes(code), `${endpoint}: ${status} ${code}`);
  }
  await tap(b, "hello");
  assert.equal(pushed.length, 0);
});

test("somebody else's ids open nothing, for a stranger and for the partner", async () => {
  const { post, pair, storage, pictures } = setUp();
  const { a, b } = await pair({ phones: false });
  const { a: eve } = await pair({ phones: false, first: "Eve", second: "Mallory" });
  const { notice } = await post({ token: a.token, kind: "hello", source: "tap" });
  const sent = [(await post(quote(a))).post.id, (await post(picture(a))).post.id];
  const { automation } = await post({ action: "automation_add", token: a.token, kind: "awake" });
  const before = JSON.stringify([storage.notices, storage.posts, storage.automations]);
  for (const other of [eve, b]) {
    for (const id of [notice.id, ...sent, automation.id]) {
      for (const action of ["remove", "automation_remove", "automation_key"]) {
        const refused = await post({ action, id, token: other.token });
        assert.deepEqual([refused.status, refused.code], [404, "not_found"], `${action} by ${other === eve ? "a stranger" : "the partner"}`);
      }
    }
  }
  for (const id of sent) {
    assert.equal((await post({ action: "kept", id, token: eve.token })).code, "not_found");
    const taken = await post({ ...quote(eve), id });
    assert.equal(taken.code, "not_found", "also not by sending something with the same id");
  }
  await post({ action: "seen", ids: sent, token: eve.token });
  assert.equal(JSON.stringify([storage.notices, storage.posts, storage.automations]), before, "nothing changed");
  assert.equal(pictures.files.size, 1);
  const people = JSON.stringify(await post({ action: "home", token: b.token })) + JSON.stringify(await post({ action: "home", token: eve.token }));
  for (const person of storage.people) assert.ok(!people.includes(person.id) && !people.includes(person.pair_id), "no answer names a person or a pair by its id");
});

// ---------------------------------------------------------------- calls from any website

test("any website may call, because only the secret key in the call counts, and never a cookie", async () => {
  const { office, pair } = setUp();
  const { a } = await pair({ phones: false });
  const ask = (headers, body) => office(new Request(ADDRESS, { method: "POST", headers, body: JSON.stringify(body) }));
  const good = await ask({ origin: "https://evil.example" }, { action: "home", token: a.token });
  assert.equal(good.headers.get("access-control-allow-origin"), "*");
  for (const name of ["access-control-allow-credentials", "set-cookie"]) assert.equal(good.headers.get(name), null);
  assert.equal(good.headers.get("cache-control"), "no-store", "no answer stays in a cache on the way");
  // A browser sends cookies and passwords of a site along by itself. Neither opens anything.
  for (const headers of [{ cookie: `token=${a.token}` }, { authorization: `Bearer ${a.token}` }]) {
    assert.equal((await ask(headers, { action: "home" })).status, 401);
  }
});
