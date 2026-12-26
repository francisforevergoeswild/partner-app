// The post office: pairing, notices, the home answer, and everything it has to refuse.

import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  callerPlace, createPostOffice, hashToken, LIMITS, makeInviteCode, makeToken, readInviteCode, wordsForMe, wordsForPartner,
} from "../supabase/functions/notice/index.ts";
import { memoryStorage } from "../tools/memory-storage.mjs";
import { ADDRESS, newSubscription, setUp } from "./helpers.mjs";

const HOUR = 3_600_000;
const caller = (address) => ({ "x-forwarded-for": address });

// ---------------------------------------------------------------- pairing

test("two people pair with a code, and both see each other", async () => {
  const { post, home, storage } = setUp();
  const a = await post({ action: "start", name: " Sam " });
  assert.equal(a.status, 201);
  assert.equal(a.name, "Sam");
  assert.match(a.invite, /^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/);
  assert.equal(Date.parse(a.invite_expires_at) - Date.parse("2026-12-25T09:00:00Z"), 48 * HOUR);

  const alone = await home(a);
  assert.equal(alone.complete, false);
  assert.equal(alone.partner, null);
  assert.deepEqual(alone.notices, []);

  const b = await post({ action: "join", code: a.invite, name: "Robin" });
  assert.equal(b.status, 201);
  assert.deepEqual(b.partner, { name: "Sam" });
  assert.notEqual(a.token, b.token);

  const [seenByA, seenByB] = [await home(a), await home(b)];
  assert.equal(seenByA.complete, true);
  assert.equal(seenByA.partner.name, "Robin");
  assert.equal(seenByB.partner.name, "Sam");
  assert.equal(seenByA.notices[0].text, "Robin joined. You two are paired.");
  assert.equal(seenByA.notices[0].source, null);
  assert.equal(seenByB.notices[0].text, "You: joined. You two are paired.");
  assert.equal(storage.people.length, 2);
});

test("tokens and invite codes are stored only as a hash", async () => {
  const { storage, post } = setUp();
  const a = await post({ action: "start", name: "Sam" });
  assert.match(a.token, /^pa1_[A-Za-z0-9_-]{43}$/);
  assert.notEqual(makeToken(), makeToken());
  const expected = createHash("sha256").update(a.token).digest("hex");
  assert.equal(await hashToken(a.token), expected);
  assert.equal(storage.people[0].token_hash, expected);
  const kept = JSON.stringify([storage.people, storage.pairs]);
  assert.ok(!kept.includes(a.token));
  assert.ok(!kept.includes(a.invite) && !kept.includes(a.invite.replace("-", "")));
});

test("a code is understood in any case, with or without the hyphen or spaces", async () => {
  for (const change of [(c) => c.toLowerCase(), (c) => c.replace("-", ""), (c) => ` ${c.replace("-", " ")} `, (c) => c.replace("-", "\u2013")]) {
    const { post } = setUp();
    const a = await post({ action: "start", name: "Sam" });
    assert.equal((await post({ action: "join", code: change(a.invite), name: "Robin" })).status, 201);
  }
  for (const code of [undefined, null, 5, "", "ABCD", "ABCD-EFGHJ", "ABC0-EFGH", "ABCI-EFGH", "x".repeat(5000)]) assert.equal(readInviteCode(code), null);
});

test("codes use every character of the alphabet and no look-alikes", () => {
  const seen = new Set();
  for (let i = 0; i < 500; i++) for (const c of makeInviteCode()) seen.add(c);
  assert.equal([...seen].sort().join(""), "-23456789ABCDEFGHJKMNPQRSTUVWXYZ");
});

test("a code works once, and a third person never gets in", async () => {
  const { post, storage } = setUp();
  const a = await post({ action: "start", name: "Sam" });
  await post({ action: "join", code: a.invite, name: "Robin" });
  const third = await post({ action: "join", code: a.invite, name: "Third" });
  assert.equal(third.status, 404);
  assert.equal(third.code, "bad_code");
  assert.equal(third.token, undefined);
  const again = await post({ action: "invite", token: a.token });
  assert.equal(again.status, 409);
  assert.equal(again.code, "pair_full");
  assert.equal(storage.people.length, 2);
});

test("two people with the same code at the same moment: one gets in", async () => {
  const { post, storage } = setUp();
  const a = await post({ action: "start", name: "Sam" });
  const answers = await Promise.all(["One", "Two", "Three"].map((name) => post({ action: "join", code: a.invite, name })));
  assert.deepEqual(answers.map((answer) => answer.status).sort(), [201, 404, 404]);
  assert.equal(storage.people.length, 2);
});

test("a pair that is full stays full, even with a code that still works", async () => {
  const { post, storage, pair } = setUp();
  await pair();
  storage.pairs[0].invite_hash = createHash("sha256").update("ABCDEFGH").digest("hex");
  storage.pairs[0].invite_expires_at = "2026-12-26T09:00:00.000Z";
  const third = await post({ action: "join", code: "ABCD-EFGH", name: "Third" });
  assert.equal(third.status, 409);
  assert.equal(third.code, "pair_full");
  assert.equal(storage.people.length, 2);
});

test("a code runs out after 48 hours, and a fresh one replaces the old one", async () => {
  const { post, clock } = setUp();
  const a = await post({ action: "start", name: "Sam" });
  clock.now += 48 * HOUR;
  const late = await post({ action: "join", code: a.invite, name: "Robin" });
  assert.equal(late.status, 404);
  assert.equal(late.code, "old_code");
  const fresh = await post({ action: "invite", token: a.token });
  assert.equal(fresh.status, 200);
  assert.notEqual(fresh.invite, a.invite);
  assert.equal((await post({ action: "join", code: a.invite, name: "Robin" })).code, "bad_code");
  assert.equal((await post({ action: "join", code: fresh.invite, name: "Robin" })).status, 201);
});

test("ten wrong codes in an hour, then a wait, also for the right code", async () => {
  const { post, clock, storage } = setUp();
  const a = await post({ action: "start", name: "Sam" });
  const guess = (address) => post({ action: "join", code: "ABCD-EFGH", name: "X" }, caller(address));
  for (let i = 0; i < LIMITS.wrongCodesPerHour; i++) assert.equal((await guess("203.0.113.7")).status, 404);
  assert.equal((await guess("203.0.113.7")).status, 429);
  const right = await post({ action: "join", code: a.invite, name: "X" }, caller("203.0.113.7"));
  assert.equal(right.status, 429);
  assert.equal(right.code, "too_many_codes");
  assert.equal((await guess("203.0.113.8")).status, 404, "somebody else is not held back");
  assert.ok(storage.uses.length > 10 && !JSON.stringify(storage.uses).includes("203.0.113"), "the address is not stored");
  clock.now += HOUR + 1000;
  assert.equal((await post({ action: "join", code: "nonsense", name: "X" }, caller("203.0.113.7"))).status, 400);
  assert.equal((await guess("203.0.113.7")).status, 404);
  assert.equal((await post({ action: "join", code: a.invite, name: "X" }, caller("203.0.113.7"))).status, 201);
});

test("where a call comes from: IPv6 counts by its network", () => {
  const place = (headers) => callerPlace(new Headers(headers));
  assert.equal(place({ "x-forwarded-for": "203.0.113.7, 10.0.0.1" }), "203.0.113.7");
  assert.equal(place({ "x-forwarded-for": "203.0.113.7:4411" }), "203.0.113.7");
  assert.equal(place({ "cf-connecting-ip": "198.51.100.2", "x-forwarded-for": "1.1.1.1" }), "198.51.100.2");
  assert.equal(place({ "x-forwarded-for": "::ffff:203.0.113.7" }), "203.0.113.7");
  assert.equal(place({ "x-forwarded-for": "2001:db8:1:2:aaaa::1" }), place({ "x-forwarded-for": "2001:0DB8:0001:0002:bbbb:1:2:3" }));
  assert.notEqual(place({ "x-forwarded-for": "2001:db8:1:2::1" }), place({ "x-forwarded-for": "2001:db8:1:3::1" }));
  assert.equal(place({}), "unknown");
});

test("somebody who started a pair by mistake can still use a code, and the empty pair goes", async () => {
  const { post, storage, home } = setUp();
  const a = await post({ action: "start", name: "Sam" });
  const mistake = await post({ action: "start", name: "Robin" });
  const own = await post({ action: "join", code: mistake.invite, name: "Robin", token: mistake.token });
  assert.equal(own.code, "own_code");
  const b = await post({ action: "join", code: a.invite, name: "Robin" }, { "x-person-token": mistake.token });
  assert.equal(b.status, 201);
  assert.equal(storage.pairs.length, 1);
  assert.equal(storage.people.length, 2);
  assert.equal((await home(mistake)).code, "unknown_token");
  assert.equal((await home(b)).partner.name, "Sam");
  const other = await post({ action: "start", name: "Third" });
  assert.equal((await post({ action: "join", code: other.invite, name: "Robin", token: b.token })).code, "already_paired");
});

test("only so many new pairs per hour", async () => {
  const { post, clock } = setUp();
  for (let i = 0; i < LIMITS.newPairsPerHour; i++) assert.equal((await post({ action: "start", name: "Sam" })).status, 201);
  const late = await post({ action: "start", name: "Sam" });
  assert.equal(late.status, 429);
  assert.equal(late.code, "too_many_pairs");
  clock.now += HOUR + 1000;
  assert.equal((await post({ action: "start", name: "Sam" })).status, 201);
});

// ---------------------------------------------------------------- notices

test("the nickname belongs to the reader: two sides, two sentences", async () => {
  const { pushed, pair, tap, home, clock } = setUp();
  const { a, b } = await pair();
  clock.now += 1000;
  const said = await tap(b, "say", "is going home now");
  assert.equal(said.status, 200);
  assert.equal(said.notice.text, "You: is going home now.");
  assert.equal(said.notice.sent_to_phone, true);
  assert.equal(pushed.length, 1);
  assert.equal(pushed[0].endpoint, a.subscription.endpoint);
  assert.equal(pushed[0].title, "Your Mochi is going home now.");
  assert.equal(pushed[0].how, "said it");
  assert.equal(pushed[0].at, "2026-12-25T09:00:01.000Z");

  clock.now += 1000;
  await tap(a, "hello");
  assert.equal(pushed[1].endpoint, b.subscription.endpoint);
  assert.equal(pushed[1].title, "Your Bean says hello.");

  const [seenByA, seenByB] = [await home(a), await home(b)];
  assert.deepEqual(seenByA.notices.map((n) => n.text), ["You: said hello.", "Your Mochi is going home now.", "Robin joined. You two are paired."]);
  assert.ok(seenByB.notices.some((n) => n.text === "Your Bean says hello." && !n.mine && n.sent_to_phone === undefined));
});

test("nobody learns the nickname the other one uses", async () => {
  const { pair, tap, home, post, storage } = setUp();
  const { a, b } = await pair();
  const answers = [await tap(b, "say", "is back online"), await tap(b, "no_data"), await home(b), await post({ action: "me", token: b.token, name: "Robin" })];
  assert.ok(!JSON.stringify(answers).includes("Mochi"), "Robin never sees that Sam says Mochi");
  assert.ok(JSON.stringify(await home(a)).includes("Mochi"));
  assert.ok(!JSON.stringify(await home(a)).includes(storage.people[1].token_hash));
  assert.ok(!JSON.stringify(await home(a)).includes("push.apple.com"), "no push address leaves the post office");
});

test("without a nickname the notice uses the partner's own name", async () => {
  const { pushed, pair, tap } = setUp();
  const { b } = await pair({ nicknames: false });
  await tap(b, "hello");
  assert.equal(pushed[0].title, "Robin says hello.");
});

test("the words of every kind, for the partner and for the sender", () => {
  const words = (kind, text = null) => {
    const notice = { kind, text, place: null };
    return [wordsForPartner(notice, "Mochi", "Robin").text, wordsForMe(notice).text];
  };
  assert.deepEqual(words("hello"), ["Your Mochi says hello.", "You: said hello."]);
  assert.deepEqual(words("say", "is going to work right now"), ["Your Mochi is going to work right now.", "You: is going to work right now."]);
  assert.deepEqual(words("say", "is here."), ["Your Mochi is here.", "You: is here."]);
  assert.deepEqual(words("say", "is home, finally!"), ["Your Mochi is home, finally!", "You: is home, finally!"]);
  assert.deepEqual(words("no_data"), [
    "Your Mochi has no data right now. They said they will text you once they can.",
    "You: no data right now. You said you will text once you can.",
  ]);
  assert.deepEqual(words("pause"), ["Your Mochi paused sharing.", "You: paused sharing."]);
  assert.deepEqual(words("resume"), ["Your Mochi is sharing again.", "You: sharing again."]);
  assert.deepEqual(words("joined"), ["Robin joined. You two are paired.", "You: joined. You two are paired."]);
});

test("a push waits as long as its kind makes sense", async () => {
  const { pushed, pair, tap } = setUp();
  const { b } = await pair();
  for (const [kind, hours] of [["say", 2], ["no_data", 12], ["hello", 24], ["pause", 24], ["resume", 24]]) {
    await tap(b, kind, "is here");
    assert.equal(pushed.at(-1).kind, kind);
    assert.equal(pushed.at(-1).waitSeconds, hours * 3600, kind);
  }
});

test("a long sentence goes into the body of the notification, where there is room", async () => {
  const { pushed, pair, tap } = setUp();
  const { b } = await pair();
  await tap(b, "say", "x".repeat(LIMITS.sayMax));
  assert.equal(pushed[0].title, "Your Mochi");
  assert.equal(pushed[0].body, `Your Mochi ${"x".repeat(80)}.`);
  await tap(b, "no_data");
  assert.equal(pushed[1].title, "Your Mochi has no data right now.");
  assert.equal(pushed[1].body, "They said they will text you once they can.");
});

test("a token works in the header and in the body, also with a stray line break and capital letters", async () => {
  const { post, pair } = setUp();
  const { a } = await pair();
  assert.equal((await post({ kind: "hello", source: "tap" }, { "x-person-token": a.token })).status, 200);
  assert.equal((await post({ kind: "hello", source: "tap", token: `${a.token}\n` })).status, 200);
  assert.equal((await post({ Token: a.token, "Kind ": "Hello", Source: "tap" })).status, 200);
});

test("no data, pause and the others only go out by a tap", async () => {
  const { post, pair, pushed } = setUp();
  const { a } = await pair();
  for (const kind of ["no_data", "say", "hello", "pause", "resume"]) {
    for (const source of [undefined, "shortcut", true]) {
      const answer = await post({ token: a.token, kind, text: "is here", source });
      assert.equal(answer.status, 403);
      assert.equal(answer.code, "tap_only");
    }
  }
  assert.equal(pushed.length, 0);
});

test("a pause is visible, taps still go through, and nothing is announced twice", async () => {
  const { pushed, pair, tap, home, post, clock } = setUp();
  const { a, b } = await pair();
  const paused = await tap(b, "pause");
  assert.equal(paused.paused_at, "2026-12-25T09:00:00.000Z");
  assert.equal(pushed[0].title, "Your Mochi paused sharing.");
  assert.equal((await tap(b, "pause")).notice, null);
  assert.equal(pushed.length, 1);

  clock.now += HOUR;
  const seen = await home(a);
  assert.equal(seen.partner.paused_at, "2026-12-25T09:00:00.000Z");
  assert.equal((await tap(b, "say", "is fine")).status, 200);
  assert.equal(pushed.at(-1).title, "Your Mochi is fine.");

  const back = await post({ action: "me", token: b.token, paused: false });
  assert.equal(back.me.paused_at, null);
  assert.equal(pushed.at(-1).title, "Your Mochi is sharing again.");
  assert.equal((await home(a)).partner.paused_at, null);
});

test("the pause switch works even when the notices of the day are used up", async () => {
  const { pair, tap, home } = setUp();
  const { a, b } = await pair();
  for (let i = 0; i < LIMITS.noticesPerMinute; i++) await tap(b, "hello");
  const answer = await tap(b, "pause");
  assert.equal(answer.status, 200);
  assert.equal(answer.notice, null);
  assert.ok((await home(a)).partner.paused_at);
});

test("a person can send only so many notices per minute and per day", async () => {
  const { pair, tap, clock, pushed } = setUp();
  const { a, b } = await pair();
  for (let i = 0; i < LIMITS.noticesPerMinute; i++) assert.equal((await tap(a, "hello")).status, 200);
  const quick = await tap(a, "hello");
  assert.equal(quick.status, 429);
  assert.equal(quick.code, "too_many");
  assert.equal(pushed.length, LIMITS.noticesPerMinute);
  assert.equal((await tap(b, "hello")).status, 200, "the partner is not held back");
  for (let i = LIMITS.noticesPerMinute; i < LIMITS.noticesPerDay; i++) {
    if (i % LIMITS.noticesPerMinute === 0) clock.now += 61_000;
    assert.equal((await tap(a, "hello")).status, 200);
  }
  clock.now += 61_000;
  assert.equal((await tap(a, "hello")).code, "too_many_today");
  clock.now += 24 * HOUR;
  assert.equal((await tap(a, "hello")).status, 200);
});

test("saying something with nobody on the other side is refused kindly", async () => {
  const { post, tap, storage } = setUp();
  const a = await post({ action: "start", name: "Sam" });
  const answer = await tap(a, "hello");
  assert.equal(answer.status, 409);
  assert.equal(answer.code, "no_partner");
  assert.equal(storage.notices.length, 0);
});

test("my own notice can be taken back, the partner's cannot", async () => {
  const { pair, tap, post, home } = setUp();
  const { a, b } = await pair();
  const { notice } = await tap(b, "say", "is lost");
  assert.equal((await post({ action: "remove", token: a.token, id: notice.id })).code, "not_found");
  assert.ok((await home(a)).notices.some((n) => n.id === notice.id));
  assert.equal((await post({ action: "remove", token: b.token, id: notice.id })).status, 200);
  assert.ok(!(await home(a)).notices.some((n) => n.id === notice.id));
  for (const id of [notice.id, undefined, "x", "' or 1=1", { a: 1 }]) {
    assert.equal((await post({ action: "remove", token: b.token, id })).status, 404);
  }
});

test("the partner's words stay on the screen, however much I send myself", async () => {
  const { pair, tap, home, clock } = setUp();
  const { a, b } = await pair();
  await tap(b, "say", "is going home now");
  for (let i = 0; i < 15; i++) {
    clock.now += 60_000;
    await tap(a, "hello");
  }
  const { notices } = await home(a);
  assert.equal(notices.filter((n) => n.mine).length, LIMITS.noticesShown);
  assert.ok(notices.some((n) => n.text === "Your Mochi is going home now."));
  const times = notices.map((n) => Date.parse(n.at));
  assert.deepEqual(times, times.toSorted((x, y) => y - x), "newest first");
});

test("pairs do not see each other", async () => {
  const { pair, tap, home, pushed } = setUp();
  const one = await pair();
  const two = await pair({ first: "Kim", second: "Alex" });
  await tap(one.a, "say", "is secretly here");
  assert.equal(pushed.length, 1);
  assert.equal(pushed[0].endpoint, one.b.subscription.endpoint);
  assert.ok(!JSON.stringify([await home(two.a), await home(two.b)]).includes("secretly"));
});

// ---------------------------------------------------------------- phones

test("a dead phone is marked, both people can see it, and a fresh one brings the line back", async () => {
  const { pair, tap, home, post, outcomes, pushed, storage } = setUp();
  const { a, b } = await pair();
  assert.equal((await home(a)).partner.line, "on");
  outcomes.set(b.subscription.endpoint, { outcome: "gone", status: 410, reason: "" });
  const said = await tap(a, "hello");
  assert.equal(said.notice.sent_to_phone, false);
  assert.equal((await home(a)).partner.line, "dead");
  assert.equal((await home(b)).me.line, "dead");
  await tap(a, "hello");
  assert.equal(pushed.length, 1, "a dead phone is not asked again");

  const same = await post({ action: "phone", token: b.token, subscription: b.subscription });
  assert.equal(same.status, 409);
  assert.equal(same.code, "dead_phone");
  assert.equal((await post({ action: "phone", token: b.token, subscription: newSubscription() })).line, "on");
  assert.equal((await home(a)).partner.line, "on");
  assert.equal(storage.phones.length, 2, "the dead one is gone");
});

test("a push service that is only having a bad moment does not kill the line", async () => {
  const { pair, tap, home, outcomes } = setUp();
  const { a, b } = await pair();
  outcomes.set(b.subscription.endpoint, { outcome: "failed", status: 500, reason: "busy" });
  assert.equal((await tap(a, "hello")).notice.sent_to_phone, false);
  assert.equal((await home(a)).partner.line, "on");
  outcomes.delete(b.subscription.endpoint);
  await tap(a, "hello");
  assert.equal((await home(b)).me.last_ok_at, "2026-12-25T09:00:00.000Z");
});

test("no phone yet, one phone per person, and a permission that was taken back", async () => {
  const { pair, home, post, storage } = setUp();
  const { a, b } = await pair({ phones: false });
  assert.equal((await home(a)).partner.line, "none");
  for (let i = 0; i < 3; i++) await post({ action: "phone", token: b.token, subscription: newSubscription() });
  assert.equal(storage.phones.length, 1);
  assert.equal((await home(a)).partner.line, "on");
  assert.equal((await post({ action: "phone", token: b.token, subscription: null })).line, "dead");
  assert.equal((await home(a)).partner.line, "dead");
});

test("the same browser used by two people gets only the notices of the last one", async () => {
  const { pair, post, tap, pushed, storage } = setUp();
  const { a, b } = await pair();
  await post({ action: "phone", token: b.token, subscription: a.subscription });
  assert.equal(storage.phones.length, 1);
  await tap(b, "hello");
  assert.equal(pushed.length, 0, "nobody gets their own notice");
});

// ---------------------------------------------------------------- what it refuses

test("a missing or wrong token is refused by every action that needs one", async () => {
  const { post, pair, storage } = setUp();
  await pair();
  const before = JSON.stringify(storage);
  for (const [token, code] of [[undefined, "no_token"], ["", "no_token"], [5, "no_token"], [{ a: 1 }, "no_token"], ["wrong", "unknown_token"], [makeToken(), "unknown_token"]]) {
    for (const body of [{ action: "home" }, { action: "invite" }, { action: "me", name: "X" }, { action: "phone", subscription: null },
      { action: "remove", id: "x" }, { kind: "hello", source: "tap" }]) {
      const answer = await post({ ...body, token });
      assert.equal(answer.status, 401);
      assert.equal(answer.code, code);
      if (typeof token === "string" && token) assert.ok(!answer.error.includes(token));
    }
  }
  assert.equal(JSON.stringify(storage), before);
});

test("a token in the address is refused, even a correct one, and never repeated", async (t) => {
  const written = [];
  for (const way of ["log", "error", "warn", "info"]) t.mock.method(console, way, (...words) => written.push(words.join(" ")));
  const { office, post, pair } = setUp();
  const { a } = await pair();
  for (const address of [`${ADDRESS}?token=${a.token}`, `${ADDRESS}?x=${a.token}`, `${ADDRESS}/${a.token}`, `${ADDRESS}?token=anything`]) {
    const answer = await post({ token: a.token, action: "home" }, {}, address);
    assert.equal(answer.status, 400);
    assert.equal(answer.code, "token_in_address");
    assert.ok(!JSON.stringify(answer).includes(a.token));
    assert.equal((await office(new Request(address))).status, 400);
  }
  assert.ok(!written.join("\n").includes(a.token));
});

test("wrong input gets a useful answer with a code, and never a crash", async () => {
  const { post, pair } = setUp();
  const { a } = await pair();
  const { token } = a;
  const good = newSubscription();
  const cases = [
    ["not json", 400, "not_json"], ["[]", 400, "not_json"], ["null", 400, "not_json"], ["", 400, "not_json"],
    [{ token }, 400, "bad_action"], [{ action: "dance" }, 400, "bad_action"], [{ action: "constructor" }, 400, "bad_action"], [{ action: 5 }, 400, "bad_action"],
    [{ token, kind: "dance" }, 400, "bad_kind"], [{ token, kind: "constructor" }, 400, "bad_kind"], [{ token, kind: "joined", source: "tap" }, 400, "bad_kind"],
    [{ token, kind: { a: 1 } }, 400, "missing_text"],
    [{ token, kind: "say", source: "tap" }, 400, "missing_text"], [{ token, kind: "say", source: "tap", text: " \u200b\n " }, 400, "missing_text"],
    [{ token, kind: "say", source: "tap", text: "x".repeat(81) }, 400, "too_long"],
    [{ action: "start" }, 400, "missing_text"], [{ action: "start", name: "" }, 400, "missing_text"], [{ action: "start", name: "x".repeat(31) }, 400, "too_long"],
    [{ action: "join", name: "X" }, 400, "bad_code"], [{ action: "join", code: "ABCD-EFGH" }, 400, "missing_text"],
    [{ action: "me", token }, 400, "nothing_to_change"], [{ action: "me", token, name: null }, 400, "missing_text"],
    [{ action: "me", token, nickname: "x".repeat(31) }, 400, "too_long"], [{ action: "me", token, paused: "yes" }, 400, "bad_pause"],
    [{ action: "me", token, cat: [1] }, 400, "bad_cat"], [{ action: "me", token, cat: { fur: "<script>" } }, 400, "bad_cat"],
    [{ action: "me", token, cat: { fur: { a: 1 } } }, 400, "bad_cat"], [{ action: "me", token, cat: { "on load": "x" } }, 400, "bad_cat"],
    [{ action: "phone", token }, 400, "bad_phone"],
    [{ action: "phone", token, subscription: { ...good, keys: { p256dh: "AAAA", auth: "AAAA" } } }, 400, "bad_phone"],
    [{ action: "phone", token, subscription: { ...good, endpoint: "https://evil.example/x" } }, 400, "bad_push_service"],
    ["x".repeat(LIMITS.bodyCharacters + 1), 413, "too_long"],
  ];
  for (const [body, status, code] of cases) {
    const answer = await post(body);
    assert.equal(answer.status, status, JSON.stringify(body)?.slice(0, 80));
    assert.equal(answer.code, code, JSON.stringify(body)?.slice(0, 80));
    assert.equal(answer.ok, false);
    assert.ok(answer.error.length > 10);
    assert.equal(answer.headers.get("access-control-allow-origin"), "*");
  }
});

test("80 characters are 80 characters, also with emoji", async () => {
  const { pair, tap } = setUp();
  const { a } = await pair();
  assert.equal((await tap(a, "say", "\u{1F431}".repeat(80))).status, 200);
  assert.equal((await tap(a, "say", "\u{1F431}".repeat(81))).code, "too_long");
});

test("HTML in a name, a nickname or a sentence stays plain text", async () => {
  const { post, home, pushed, tap } = setUp();
  const nasty = "<img src=x onerror=alert(1)>";
  const a = await post({ action: "start", name: nasty });
  const b = await post({ action: "join", code: a.invite, name: "Robin" });
  await post({ action: "phone", token: b.token, subscription: newSubscription() });
  await tap(a, "say", "<b>hi</b>");
  assert.equal(pushed[0].title, `${nasty} <b>hi</b>.`);
  const seen = await home(b);
  assert.equal(seen.partner.name, nasty);
  assert.equal(seen.notices.find((n) => !n.mine).what, "<b>hi</b>.");
});

test("control characters and tricks with the writing direction cannot get in", async () => {
  const { post, home, tap, pushed } = setUp();
  const a = await post({ action: "start", name: "Sa\u202em\n A" });
  assert.equal(a.name, "Sam A");
  const b = await post({ action: "join", code: a.invite, name: "Robin" });
  await post({ action: "phone", token: b.token, subscription: newSubscription() });
  await tap(a, "say", "is\u0000 ho\ud800me\r\n");
  assert.equal(pushed[0].title, "Sam A is ho me.");
  assert.equal((await home(b)).partner.name, "Sam A");
});

test("name, nickname and cat can be changed, and a nickname can be taken away again", async () => {
  const { post, pair, home } = setUp();
  const { a, b } = await pair();
  const cat = { fur: "ginger", pattern: "tabby", patternColor: "#d06a2f", cheeks: true };
  const changed = await post({ action: "me", token: a.token, name: "Sammy", nickname: " My  Bean ", cat });
  assert.deepEqual(changed.me, { name: "Sammy", nickname: "My Bean", cat, paused_at: null });
  assert.deepEqual((await home(b)).partner.cat, cat);
  assert.equal((await home(b)).partner.name, "Sammy");
  assert.equal((await post({ action: "me", token: a.token, nickname: "" })).me.nickname, null);
  assert.equal((await post({ action: "me", token: a.token, cat: null })).me.cat, null);
});

test("browsers on another address may call, and other methods are refused", async () => {
  const { office } = setUp();
  const preflight = await office(new Request(ADDRESS, { method: "OPTIONS" }));
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), "*");
  assert.match(preflight.headers.get("access-control-allow-headers"), /x-person-token/);
  assert.equal((await office(new Request(ADDRESS, { method: "DELETE" }))).status, 405);
  const health = await (await office(new Request(ADDRESS))).json();
  assert.equal(health.post_office, "open");
});

test("a broken database gives a plain answer without details", async (t) => {
  t.mock.method(console, "error", () => {});
  const storage = { ...memoryStorage(), findPersonByTokenHash: async () => { throw new Error("secret detail"); } };
  const office = createPostOffice({ storage, publicKey: "", callerSalt: "", health: async () => ({}), push: async () => {} });
  const reply = await office(new Request(ADDRESS, { method: "POST", body: JSON.stringify({ token: makeToken(), action: "home" }) }));
  assert.equal(reply.status, 500);
  const text = await reply.text();
  assert.ok(!text.includes("secret detail"));
  assert.equal(JSON.parse(text).code, "office_problem");
});
