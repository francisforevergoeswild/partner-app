// What a phone says by itself: the keys, the places, and everything a key must not be able to do.

import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { LIMITS, makeAutomationKey, NOTICE_KINDS, wordsForMe, wordsForPartner } from "../supabase/functions/notice/index.ts";
import { ADDRESS, setUp } from "./helpers.mjs";

const HOUR = 3_600_000;
const MINUTE = 60_000;
const caller = (address) => ({ "x-forwarded-for": address });
const AUTOMATIC = Object.keys(NOTICE_KINDS).filter((kind) => NOTICE_KINDS[kind].by === "shortcut");

// Two people who are paired, and short ways to do what the app and a Shortcut do.
async function paired(options) {
  const all = setUp();
  const people = await all.pair(options);
  const make = async (person, kind, place) => {
    const made = await all.post({ action: "automation_add", token: person.token, kind, place });
    assert.equal(made.status, 201, made.error);
    return made;
  };
  const mine = (person) => all.post({ action: "automations", token: person.token });
  return { ...all, ...people, make, mine, ring: (key, more) => all.post({ key, ...more }) };
}

// ---------------------------------------------------------------- the words

test("the words of everything a phone says by itself", () => {
  const words = (kind, place = null) => {
    const notice = { kind, place, text: null };
    return [wordsForPartner(notice, "Mochi", "Robin").text, wordsForPartner(notice, null, "Robin").text, wordsForMe(notice).text];
  };
  assert.deepEqual(words("arrive", "Work"), ["Your Mochi arrived at Work.", "Robin arrived at Work.", "You: arrived at Work."]);
  assert.deepEqual(words("leave", "Work"), ["Your Mochi left Work.", "Robin left Work.", "You: left Work."]);
  assert.deepEqual(words("asleep"), ["Your Mochi went to sleep.", "Robin went to sleep.", "You: went to sleep."]);
  assert.deepEqual(words("awake"), ["Your Mochi woke up.", "Robin woke up.", "You: woke up."]);
  assert.deepEqual(words("battery_low"), ["Your Mochi's battery is low.", "Robin's battery is low.", "You: your battery is low."]);
  assert.deepEqual(words("driving"), ["Your Mochi started driving.", "Robin started driving.", "You: started driving."]);
  assert.deepEqual(words("charging"), ["Your Mochi's phone is charging.", "Robin's phone is charging.", "You: your phone is charging."]);
  assert.equal(AUTOMATIC.length, 7, "a new kind needs its words here");
});

// ---------------------------------------------------------------- what a key does

test("a key sends exactly its own notice, whatever else is in the call", async () => {
  const { a, b, make, ring, mine, home, pushed, storage } = await paired();
  const made = await make(b, "arrive", "Work");
  assert.match(made.key, /^key1_[A-Za-z0-9_-]{43}$/);
  assert.deepEqual([made.automation.kind, made.automation.place, made.automation.uses], ["arrive", "Work", 0]);

  const answer = await ring(made.key, { kind: "charging", text: "something else", place: "Home", source: "tap" });
  assert.deepEqual([answer.status, answer.ok, answer.sent], [200, true, true]);
  assert.deepEqual(Object.keys(answer).sort(), ["headers", "message", "ok", "sent", "status"], "the answer says nothing about anybody");
  assert.equal(pushed.length, 1);
  assert.equal(pushed[0].title, "Your Mochi arrived at Work.");
  assert.equal(pushed[0].how, "by itself");
  assert.equal(pushed[0].endpoint, a.subscription.endpoint);

  const seen = (await home(a)).notices[0];
  assert.deepEqual([seen.text, seen.source, seen.mine], ["Your Mochi arrived at Work.", "shortcut", false]);
  assert.equal((await home(b)).notices[0].text, "You: arrived at Work.");
  assert.deepEqual([storage.notices.at(-1).place, storage.notices.at(-1).text], ["Work", null]);

  const [listed] = (await mine(b)).automations;
  assert.deepEqual([listed.first_used_at, listed.last_used_at, listed.uses], ["2026-12-25T09:00:00.000Z", "2026-12-25T09:00:00.000Z", 1]);
  assert.deepEqual((await home(b)).me.automations, { made: 1, working: 1 });
  assert.deepEqual((await home(a)).me.automations, { made: 0, working: 0 });
});

test("a call typed on a phone is understood: capital letters, spaces, line breaks, any content type", async () => {
  const { b, make, post, clock } = await paired();
  const { key } = await make(b, "awake");
  const calls = [
    [{ Key: key }, {}], [{ " KEY ": key }, {}], [{ key: ` ${key}\n` }, {}], [{ key: `${key.slice(0, 20)}\n${key.slice(20)}` }, {}],
    [JSON.stringify({ key }), { "Content-Type": "text/plain" }], [JSON.stringify({ key }), { "Content-Type": "application/x-www-form-urlencoded" }],
  ];
  for (const [body, headers] of calls) {
    clock.now += 3 * MINUTE;
    assert.equal((await post(body, headers)).sent, true, JSON.stringify(body));
  }
});

test("a push waits as long as its kind makes sense", async () => {
  const { b, make, ring, pushed } = await paired();
  const hours = { arrive: 2, leave: 2, driving: 2, asleep: 1, awake: 1, battery_low: 1, charging: 1 };
  assert.deepEqual(Object.keys(hours).sort(), [...AUTOMATIC].sort());
  for (const [kind, wait] of Object.entries(hours)) {
    const { key } = await make(b, kind, "Home");
    await ring(key);
    assert.equal(pushed.at(-1).kind, kind);
    assert.equal(pushed.at(-1).waitSeconds, wait * 3600, kind);
  }
});

test("a key opens nothing: every action with a key where a token belongs is refused", async () => {
  const { b, make, post, storage } = await paired();
  const { key, automation } = await make(b, "arrive", "Home");
  const before = JSON.stringify(storage);
  const actions = [
    { action: "home" }, { action: "automations" }, { action: "invite" }, { action: "me", name: "X" }, { action: "phone", subscription: null },
    { action: "remove", id: storage.notices[0].id }, { action: "say", kind: "hello", source: "tap" }, { kind: "hello", source: "tap" },
    { action: "automation_add", kind: "awake" }, { action: "automation_key", id: automation.id }, { action: "automation_remove", id: automation.id },
    { action: "place_add", place: "Work" }, { action: "place_remove", place: "Home" },
  ];
  for (const body of actions) {
    for (const [extra, headers] of [[{ token: key }, {}], [{}, { "x-person-token": key }], ...(body.action ? [[{ key }, {}]] : [])]) {
      const answer = await post({ ...body, ...extra }, headers);
      assert.equal(answer.status, 401, JSON.stringify(body));
      assert.ok(!JSON.stringify(answer).includes("Sam") && !JSON.stringify(answer).includes("Robin"));
    }
  }
  assert.equal(JSON.stringify(storage), before, "and nothing changed");
});

test("the token of a person cannot send what only a phone says by itself", async () => {
  const { b, post, pushed } = await paired();
  for (const kind of AUTOMATIC) {
    for (const source of ["tap", "shortcut", undefined]) {
      const answer = await post({ token: b.token, kind, place: "Home", source });
      assert.deepEqual([answer.status, answer.code], [403, "key_only"], kind);
    }
  }
  assert.equal(pushed.length, 0);
});

test("there is no key for no data, or for anything else a person says", async () => {
  const { b, post, storage } = await paired();
  for (const kind of ["no_data", "No_Data", "say", "hello", "pause", "resume"]) {
    assert.equal((await post({ action: "automation_add", token: b.token, kind })).code, "tap_only", kind);
  }
  for (const kind of ["joined", "dance", "constructor"]) assert.equal((await post({ action: "automation_add", token: b.token, kind })).code, "bad_kind", kind);
  assert.equal((await post({ action: "automation_add", token: b.token })).code, "missing_text");
  assert.equal(storage.automations.length, 0);
});

test("a key is stored only as a hash, and shown only once", async () => {
  const { b, make, mine, home, storage } = await paired();
  const { key } = await make(b, "charging");
  assert.notEqual(makeAutomationKey(), makeAutomationKey());
  assert.equal(storage.automations[0].key_hash, createHash("sha256").update(key).digest("hex"));
  for (const place of [storage, await mine(b), await home(b)]) assert.ok(!JSON.stringify(place).includes(key));
  assert.ok(!JSON.stringify(await mine(b)).includes(storage.automations[0].key_hash));
});

test("a key in the address is refused, even a correct one, and never repeated", async (t) => {
  const written = [];
  for (const way of ["log", "error", "warn", "info"]) t.mock.method(console, way, (...words) => written.push(words.join(" ")));
  const { b, make, post, office, pushed } = await paired();
  const { key } = await make(b, "charging");
  for (const address of [`${ADDRESS}?key=${key}`, `${ADDRESS}?x=${key}`, `${ADDRESS}/${key}`, `${ADDRESS}?key=anything`]) {
    const answer = await post({ key }, {}, address);
    assert.deepEqual([answer.status, answer.code], [400, "token_in_address"]);
    assert.ok(!JSON.stringify(answer).includes(key));
    assert.equal((await office(new Request(address))).status, 400);
  }
  assert.equal(pushed.length, 0);
  assert.ok(!written.join("\n").includes(key));
});

// ---------------------------------------------------------------- when nothing goes out

test("while paused, a key sends nothing, stores nothing and says so", async () => {
  const { a, b, make, ring, tap, home, mine, pushed, storage } = await paired();
  const { key } = await make(b, "arrive", "Work");
  await tap(b, "pause");
  const [notices, pushes] = [storage.notices.length, pushed.length];
  const answer = await ring(key);
  assert.deepEqual([answer.status, answer.ok, answer.sent, answer.code], [200, true, false, "paused"]);
  assert.match(answer.message, /paused/);
  assert.deepEqual([storage.notices.length, pushed.length], [notices, pushes]);
  assert.equal((await mine(b)).automations[0].first_used_at, null);
  assert.ok((await mine(b)).paused_at);
  assert.ok(!JSON.stringify(await home(a)).includes("Work"), "the partner never hears of it");

  await tap(b, "resume");
  assert.equal((await ring(key)).sent, true, "and right after the pause it works again");
});

test("Shortcuts firing twice makes one notice, and two minutes later a new one is news", async () => {
  const { b, make, ring, clock, pushed, mine } = await paired();
  const { key } = await make(b, "arrive", "Work");
  const other = await make(b, "leave", "Work");
  assert.equal((await ring(key)).sent, true);
  clock.now += LIMITS.sameNoticeSeconds * 1000 - 1;
  const second = await ring(key);
  assert.deepEqual([second.status, second.sent, second.code], [200, false, "just_sent"]);
  assert.equal((await ring(other.key)).sent, true, "another automation is not held back");
  clock.now += 1;
  assert.equal((await ring(key)).sent, true, "two minutes count from the one that went out");
  assert.equal(pushed.length, 3);
  assert.equal((await mine(b)).automations[0].uses, 2);
});

test("two calls at the very same moment make one notice", async () => {
  const { b, make, ring, pushed, storage } = await paired();
  const { key } = await make(b, "driving");
  const before = storage.notices.length;
  const answers = await Promise.all([ring(key), ring(key), ring(key)]);
  assert.deepEqual(answers.map((answer) => answer.sent).sort(), [false, false, true]);
  assert.deepEqual([pushed.length, storage.notices.length], [1, before + 1]);
});

test("the limits of a person also count for what their phone says", async () => {
  const { b, make, ring, tap, clock, mine } = await paired();
  const { key } = await make(b, "charging");
  for (let i = 0; i < LIMITS.noticesPerMinute; i++) await tap(b, "hello");
  assert.deepEqual([(await ring(key)).status, (await ring(key)).code], [429, "too_many"]);
  assert.equal((await mine(b)).automations[0].uses, 0, "a call that was held back is not a use");
  clock.now += 61_000;
  assert.equal((await ring(key)).sent, true);
  for (let i = LIMITS.noticesPerMinute + 1; i < LIMITS.noticesPerDay; i++) {
    if (i % 15 === 0) clock.now += 61_000;
    assert.equal((await tap(b, "hello")).status, 200);
  }
  clock.now += 3 * MINUTE;
  assert.equal((await ring(key)).code, "too_many_today");
});

test("a key works only while somebody is on the other side", async () => {
  const { post, pushed } = setUp();
  const a = await post({ action: "start", name: "Sam" });
  const { key } = await post({ action: "automation_add", token: a.token, kind: "awake" });
  const answer = await post({ key });
  assert.deepEqual([answer.status, answer.code], [409, "no_partner"]);
  assert.equal(pushed.length, 0);
});

// ---------------------------------------------------------------- wrong keys

test("every wrong key gets the same plain answer", async () => {
  const { b, a, post } = await paired();
  const answers = [];
  for (const key of [makeAutomationKey(), "key1_short", "", null, 5, { a: 1 }, b.token, a.token]) {
    answers.push(await post({ key }, caller(`203.0.113.${answers.length}`)));
  }
  for (const { status, code, error } of answers) assert.deepEqual([status, code, error], [401, "wrong_key", answers[0].error]);
});

test("ten wrong keys in an hour, then a wait, but a right key still gets through", async () => {
  const { b, make, post, clock, storage } = await paired();
  const { key } = await make(b, "awake");
  const guess = (address) => post({ key: makeAutomationKey() }, caller(address));
  for (let i = 0; i < LIMITS.wrongKeysPerHour; i++) assert.equal((await guess("203.0.113.7")).status, 401);
  const late = await guess("203.0.113.7");
  assert.deepEqual([late.status, late.code], [429, "too_many_keys"]);
  assert.equal((await guess("203.0.113.8")).status, 401, "somebody else is not held back");
  assert.equal((await post({ key }, caller("203.0.113.7"))).sent, true, "an old shortcut in the same house does not stop the good ones");
  assert.ok(!JSON.stringify(storage.uses).includes("203.0.113"), "the address is not stored");
  assert.equal((await post({ action: "join", code: "ABCD-EFGH", name: "X" }, caller("203.0.113.7"))).status, 404, "invite codes are counted on their own");
  clock.now += HOUR + 1000;
  assert.equal((await guess("203.0.113.7")).status, 401);
});

// ---------------------------------------------------------------- my automations

test("a removed key and a replaced key stop working", async () => {
  const { b, make, ring, mine, post, clock } = await paired();
  const made = await make(b, "arrive", "Work");
  await ring(made.key);
  clock.now += 3 * MINUTE;
  const fresh = await post({ action: "automation_key", token: b.token, id: made.automation.id });
  assert.equal(fresh.status, 200);
  assert.notEqual(fresh.key, made.key);
  assert.equal((await ring(made.key)).code, "wrong_key");
  assert.equal((await mine(b)).automations[0].first_used_at, null, "a new key has to prove itself again");
  assert.equal((await ring(fresh.key)).sent, true);

  clock.now += 3 * MINUTE;
  assert.equal((await post({ action: "automation_remove", token: b.token, id: made.automation.id })).status, 200);
  assert.equal((await ring(fresh.key)).code, "wrong_key");
  assert.deepEqual((await mine(b)).automations, []);
  assert.deepEqual((await mine(b)).places, ["Work"], "the place stays");
  assert.equal((await post({ action: "automation_remove", token: b.token, id: made.automation.id })).code, "not_found");
});

test("nobody can list, remove or replace what belongs to somebody else, not even the partner", async () => {
  const { a, b, make, ring, mine, post } = await paired();
  const { key, automation } = await make(b, "arrive", "Work");
  assert.deepEqual([(await mine(a)).automations, (await mine(a)).places], [[], []]);
  for (const action of ["automation_key", "automation_remove"]) {
    assert.deepEqual(await post({ action, token: a.token, id: automation.id }).then(({ status, code }) => [status, code]), [404, "not_found"]);
  }
  assert.equal((await post({ action: "place_remove", token: a.token, place: "Work" })).code, "not_found");
  for (const id of [undefined, "", "x", { a: 1 }, `${automation.id}&person_id=x`]) {
    assert.equal((await post({ action: "automation_remove", token: b.token, id })).code, "not_found");
  }
  assert.equal((await ring(key)).sent, true);
});

test("the same thing twice is refused, and there is an end to how many", async () => {
  const { b, make, post } = await paired();
  await make(b, "arrive", "Work");
  assert.deepEqual(await post({ action: "automation_add", token: b.token, kind: "arrive", place: " WORK " }).then(({ status, code }) => [status, code]), [409, "already_there"]);
  await make(b, "leave", "work");
  for (const kind of ["asleep", "awake", "battery_low", "driving", "charging"]) await make(b, kind);
  assert.equal((await post({ action: "automation_add", token: b.token, kind: "charging" })).code, "already_there");
  for (let i = 7; i < LIMITS.automations; i++) await make(b, i % 2 ? "arrive" : "leave", `Place ${i >> 1}`);
  assert.equal((await post({ action: "automation_add", token: b.token, kind: "arrive", place: "One more" })).code, "too_many_automations");
});

// ---------------------------------------------------------------- places

test("places are trimmed, have an end, and come back to a new phone", async () => {
  const { b, post, mine, storage } = await paired();
  const add = (place) => post({ action: "place_add", token: b.token, place });
  assert.equal((await add("  Grandma's \n house ")).place, "Grandma's house");
  assert.deepEqual((await add("grandma's HOUSE")).places, ["Grandma's house"], "one place, however it is typed");
  for (const [place, code] of [["", "missing_text"], [" \u200b ", "missing_text"], [undefined, "missing_text"], [{ lat: 1 }, "missing_text"], ["x".repeat(31), "too_long"]]) {
    assert.equal((await add(place)).code, code);
  }
  assert.equal((await add("x".repeat(30))).status, 200);
  for (let i = 2; i < LIMITS.places; i++) assert.equal((await add(`Place ${i}`)).status, 200);
  assert.equal((await add("One more")).code, "too_many_places");
  assert.equal((await add("place 3")).status, 200, "one that is there already is fine");
  assert.equal((await mine(b)).places.length, LIMITS.places);
  assert.deepEqual(storage.people[1].places, (await mine(b)).places, "only names are kept");
});

test("removing a place removes what the phone said about it", async () => {
  const { b, make, mine, ring, post, home } = await paired();
  const arrive = await make(b, "arrive", "Work");
  await make(b, "leave", "Work");
  const other = await make(b, "arrive", "Home");
  await make(b, "awake");
  const gone = await post({ action: "place_remove", token: b.token, place: "work" });
  assert.deepEqual([gone.places, gone.automations_removed], [["Home"], 2]);
  assert.deepEqual((await mine(b)).automations.map(({ kind, place }) => [kind, place]), [["arrive", "Home"], ["awake", null]]);
  assert.equal((await ring(arrive.key)).code, "wrong_key");
  assert.equal((await ring(other.key)).sent, true);
  assert.equal((await home(b)).me.automations.made, 2);
});

test("a kind without a place never keeps one", async () => {
  const { b, make, mine } = await paired();
  const { automation } = await make(b, "charging", "Work");
  assert.equal(automation.place, null);
  assert.deepEqual((await mine(b)).places, []);
});

test("HTML in a place stays plain text", async () => {
  const { a, b, make, ring, home } = await paired();
  const { key } = await make(b, "arrive", "<b onclick=x>Work</b>");
  await ring(key);
  assert.equal((await home(a)).notices[0].text, "Your Mochi arrived at <b onclick=x>Work</b>.");
});
