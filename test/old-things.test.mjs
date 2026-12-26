// Old things go by themselves: a notice, an old code, a dead phone, somebody nobody ever joined, and the counters.

import test from "node:test";
import assert from "node:assert/strict";
import { createPostOffice, LIMITS, restStorage } from "../supabase/functions/notice/index.ts";
import { memoryPictures } from "../tools/memory-pictures.mjs";
import { memoryStorage } from "../tools/memory-storage.mjs";
import { ADDRESS, setUp } from "./helpers.mjs";
import { standIn } from "./stand-in.mjs";

const SECOND = 1000;
const HOUR = 3600 * SECOND;
const DAY = 24 * HOUR;

// Turns the clock and lets the hourly clean up run. Somebody else opens the app, so it does not matter who.
async function longAfter({ post, clock, home }, ms) {
  clock.now += ms;
  const other = await post({ action: "start", name: "Somebody" });
  assert.equal(other.ok, true, other.error);
  await home(other);
  await post({ action: "leave", token: other.token });
}

test("a notice goes after 30 days, not a second earlier, and a post stays", async () => {
  const world = setUp();
  const { a } = await world.pair();
  await world.tap(a, "say", "is making soup");
  await world.post({ action: "post", token: a.token, type: "quote", text: "This one stays." });
  await longAfter(world, LIMITS.noticeDays * DAY);
  assert.equal(world.storage.notices.length, 2, "to the second 30 days old");
  await longAfter(world, HOUR);
  assert.equal(world.storage.notices.length, 0);
  assert.equal(world.storage.posts.length, 1);
});

test("nobody sees a notice of more than 30 days, also when the clean up did not come yet", async () => {
  const world = setUp();
  const { a, b } = await world.pair();
  await world.tap(a, "say", "is making soup");
  world.clock.now += LIMITS.noticeDays * DAY - SECOND;
  assert.equal((await world.home(b)).notices.length, 2);
  world.clock.now += 2 * SECOND;
  assert.equal(world.storage.notices.length, 2, "it is still in the table");
  assert.deepEqual((await world.home(b)).notices, []);
});

test("a dead phone is forgotten after 30 days, a living one never", async () => {
  const world = setUp();
  const { a, b } = await world.pair();
  await world.post({ action: "phone", token: a.token, subscription: null });
  await longAfter(world, LIMITS.deadPhoneDays * DAY);
  assert.equal(world.storage.phones.length, 2);
  assert.equal((await world.home(b)).partner.line, "dead");
  await longAfter(world, HOUR);
  assert.equal(world.storage.phones.length, 1);
  assert.equal((await world.home(b)).partner.line, "none");
  await longAfter(world, 400 * DAY);
  assert.equal((await world.home(b)).me.line, "on");
});

test("an old code says that it is old for a week, and then nobody knows it any more", async () => {
  const world = setUp();
  const a = await world.post({ action: "start", name: "Sam" });
  const join = () => world.post({ action: "join", code: a.invite, name: "Robin" });
  world.clock.now += LIMITS.inviteHours * HOUR - SECOND;
  assert.ok(world.storage.pairs[0].invite_hash);
  world.clock.now += SECOND;
  assert.equal((await join()).code, "old_code");
  await longAfter(world, LIMITS.oldCodeDays * DAY);
  assert.equal((await join()).code, "old_code");
  await longAfter(world, HOUR);
  assert.equal((await join()).code, "bad_code");
  assert.equal(world.storage.pairs[0].invite_hash, null);
  // The person behind it can make a new one, and that one works.
  const fresh = await world.post({ action: "invite", token: a.token });
  assert.equal((await world.post({ action: "join", code: fresh.invite, name: "Robin" })).ok, true);
});

test("somebody nobody ever joined goes 30 days after the code ran out, and a new code starts the time again", async () => {
  const world = setUp();
  const [a, b] = [await world.post({ action: "start", name: "Sam" }), await world.post({ action: "start", name: "Robin" })];
  await longAfter(world, LIMITS.inviteHours * HOUR + LIMITS.waitingDays * DAY);
  assert.equal(world.storage.people.length, 2);
  await world.post({ action: "invite", token: b.token });
  await longAfter(world, HOUR);
  assert.deepEqual(world.storage.people.map((person) => person.name), ["Robin"]);
  assert.equal((await world.home(a)).code, "unknown_token");
});

test("somebody whose partner left is not forgotten, however long they stay alone", async () => {
  const world = setUp();
  const { a, b } = await world.pair();
  await world.post({ action: "post", token: a.token, type: "quote", text: "Mine." });
  await world.post({ action: "leave", token: b.token });
  await world.post({ action: "invite", token: a.token });
  await longAfter(world, 400 * DAY);
  assert.equal(world.storage.people.length, 1);
  assert.equal((await world.post({ action: "kept", token: a.token })).posts.length, 1);
});

test("the counters of the limits go after a day", async () => {
  const world = setUp();
  const { a } = await world.pair();
  await world.tap(a, "hello");
  await world.post({ action: "join", code: "ABCD-EFGH", name: "X" });
  const before = world.storage.uses.length;
  assert.ok(before >= 3);
  await longAfter(world, DAY);
  assert.ok(world.storage.uses.length >= before, "exactly a day old still counts");
  await longAfter(world, 2 * DAY);
  assert.ok(world.storage.uses.every((use) => Date.parse(use.created_at) >= world.clock.now - DAY));
  assert.ok(world.storage.uses.length <= 2, "only what this very test did just now");
});

test("the clean up comes at most once an hour, and one that breaks costs nobody their home screen", async (t) => {
  const written = [];
  t.mock.method(console, "error", (...words) => written.push(words.join(" ")));
  const world = setUp();
  const { a } = await world.pair();
  let runs = 0;
  let broken = true;
  const forget = world.storage.forgetOld;
  world.storage.forgetOld = async (ends) => { runs++; if (broken) throw new Error("not today"); await forget(ends); };
  for (let i = 0; i < 5; i++) assert.equal((await world.home(a)).ok, true);
  assert.equal(runs, 1);
  assert.deepEqual(written, ["post office: not today"]);
  broken = false;
  world.clock.now += HOUR - SECOND;
  await world.home(a);
  assert.equal(runs, 1);
  world.clock.now += SECOND;
  await world.home(a);
  assert.equal(runs, 2, "the next hour tries again");
});

test("where work may go on after the answer, nobody waits for the clean up", async () => {
  const storage = memoryStorage();
  let finish;
  storage.forgetOld = () => new Promise((done) => { finish = done; });
  const later = [];
  const office = createPostOffice({
    storage, pictures: memoryPictures(), publicKey: "", callerSalt: "", health: async () => ({}), push: async () => ({ outcome: "sent", status: 201, reason: "" }), later: (work) => later.push(work),
  });
  const post = async (body) => (await office(new Request(ADDRESS, { method: "POST", body: JSON.stringify(body) }))).json();
  const { token } = await post({ action: "start", name: "Sam" });
  assert.equal((await post({ action: "home", token })).ok, true);
  assert.equal(later.length, 1);
  finish();
  await later[0];
});

test("the tables on Supabase forget exactly what the ones in memory forget", async () => {
  const end = Date.parse("2026-12-25T09:00:00Z");
  const at = (ms) => new Date(end + ms).toISOString();
  const pairs = [
    ["fresh code", { invite_hash: "1", invite_expires_at: at(SECOND), completed_at: null }],
    ["just at the end", { invite_hash: "2", invite_expires_at: at(0), completed_at: null }],
    ["old code", { invite_hash: "3", invite_expires_at: at(-SECOND), completed_at: null }],
    ["old code of somebody left alone", { invite_hash: "4", invite_expires_at: at(-SECOND), completed_at: at(-DAY) }],
    ["used code", { invite_hash: null, invite_expires_at: null, completed_at: at(-400 * DAY) }],
  ];
  // "waiting" on its own, and "codes" on its own, so each rule is seen by itself.
  for (const [codes, waiting] of [[at(0), at(-DAY)], [at(-DAY), at(0)]]) {
    const { fetchFn, tables } = standIn();
    const seen = [];
    for (const [storage, inside] of [[memoryStorage(), null], [restStorage({ url: "https://project.supabase.co", headers: {}, fetchFn }), tables]]) {
      for (const [name, row] of pairs) {
        const pair = await storage.addPair({ created_at: at(0), ...row });
        const person = await storage.addPerson({ pair_id: pair.id, seat: 1, name, token_hash: name, partner_nickname: null, cat: null, places: [], paused_at: null, created_at: at(0), leaving_at: null, partner_left_at: null });
        for (const [i, ms] of [-SECOND, 0, SECOND].entries()) {
          await storage.addNotice({ pair_id: pair.id, person_id: person.id, kind: "hello", place: null, text: `${ms}`, source: "tap", created_at: at(ms), delivery: null });
          await storage.addUse({ who: `${ms}`, created_at: at(ms) });
          await storage.savePhone({ person_id: person.id, subscription: { ms }, endpoint_hash: `${name} ${i}`, created_at: at(0), last_ok_at: null, dead_at: name === "used code" && i === 2 ? at(-SECOND) : name === "fresh code" && i === 2 ? at(0) : null });
        }
      }
      await storage.forgetOld({ notices: at(0), phones: at(0), codes, waiting, uses: at(0) });
      const all = inside ?? storage;
      seen.push({
        pairs: all.pairs.map((pair) => [pair.invite_expires_at, pair.invite_hash]),
        people: all.people.map((person) => person.name),
        phones: all.phones.map((phone) => phone.endpoint_hash),
        notices: all.notices.map((notice) => notice.text),
        uses: all.uses.map((use) => use.who),
      });
    }
    assert.deepEqual(seen[1], seen[0]);
    assert.ok(!seen[0].notices.includes(String(-SECOND)) && seen[0].notices.includes("0"));
    assert.ok(!seen[0].uses.includes(String(-SECOND)) && seen[0].uses.includes("0"));
    assert.ok(!seen[0].phones.includes("used code 2") && seen[0].phones.includes("fresh code 2"));
    const gone = waiting === at(0) ? ["old code"] : [];
    assert.deepEqual(seen[0].people, pairs.map(([name]) => name).filter((name) => !gone.includes(name)));
    assert.deepEqual(seen[0].pairs.map(([, hash]) => hash), codes === at(0) ? ["1", "2", null, null, null] : ["1", "2", "4", null]);
  }
});
