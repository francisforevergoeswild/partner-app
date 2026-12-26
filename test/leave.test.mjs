// "Delete everything": what goes, what stays, what the other one hears, and everything that can break on the way.

import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { LIMITS } from "../supabase/functions/notice/index.ts";
import { JPEG, newSubscription, setUp } from "./helpers.mjs";
import { running } from "./stand-in.mjs";

const quiet = (t) => t.mock.method(console, "error", () => {});
const quote = (person, text) => ({ action: "post", token: person.token, type: "quote", text });
const picture = (person) => ({ action: "post", token: person.token, type: "picture", picture: JPEG });

// Two people who used everything the app has. "a" is the one who will leave.
async function twoWhoUsedItAll(post, pair) {
  const { a, b } = await pair();
  for (const person of [a, b]) {
    const own = person === a ? "of the one who leaves" : "of the one who stays";
    for (const body of [
      { token: person.token, kind: "say", text: `a sentence ${own}`, source: "tap" },
      quote(person, `a quote ${own}`),
      picture(person),
      { action: "place_add", token: person.token, place: `Place ${own}` },
      { action: "me", token: person.token, cat: { fur: "black" } },
    ]) assert.ok((await post(body)).ok, JSON.stringify(body).slice(0, 80));
    person.key = (await post({ action: "automation_add", token: person.token, kind: "awake" })).key;
  }
  return { a, b };
}

// The same start for the post office with storage in memory, and for the one that talks to Supabase.
const WORLDS = {
  "in memory": async () => {
    const it = setUp();
    const people = await twoWhoUsedItAll(it.post, it.pair);
    it.pushed.length = 0;
    // Every call to the tables and to the picture store goes through "watch", which can break it.
    let watch = (work) => work();
    for (const part of [it.storage, it.pictures]) {
      for (const [name, work] of Object.entries(part)) {
        if (typeof work === "function" && name !== "open") part[name] = (...given) => watch(() => work(...given), name);
      }
    }
    return {
      ...it, ...people,
      tables: it.storage,
      files: it.pictures.files,
      told: () => it.pushed.map((one) => one.title),
      watch: (work) => { watch = work; },
      // The post office was in use long before, so its hourly clean up is due again.
      later: (minutes) => { it.clock.now += minutes * 60_000; },
    };
  },
  "on Supabase": async () => {
    let watch = (work) => work();
    let rung = 0;
    const it = await running({
      push: () => { rung++; return new Response(null, { status: 201 }); },
      around: (work, address) => (address.includes("supabase.co") ? watch(work, address) : work()),
    });
    const pair = async () => {
      const a = await it.post({ action: "start", name: "Sam" });
      const b = await it.post({ action: "join", code: a.invite, name: "Robin" });
      for (const [person, nickname] of [[a, "Mochi"], [b, "Bean"]]) {
        await it.post({ action: "me", token: person.token, nickname });
        await it.post({ action: "phone", token: person.token, subscription: newSubscription() });
      }
      return { a, b };
    };
    const people = await twoWhoUsedItAll(it.post, pair);
    rung = 0;
    return { ...it, ...people, told: () => Array(rung).fill("a push nobody in between can read"), watch: (work) => { watch = work; } };
  },
};

function nothingLeftOf(world, id, words = "of the one who leaves") {
  const { pairs, people, phones, notices, posts, automations } = world.tables;
  assert.equal(people.length, 1, "one person is still there");
  const everything = JSON.stringify([pairs, people, phones, notices, posts, automations, [...world.files.keys()]]);
  assert.ok(!everything.includes(id), "no row and no file names the one who left");
  assert.ok(!everything.includes(words), "none of their words are left");
  assert.ok(!everything.includes("Sam") && !everything.includes("Bean"), "not their name, and not the nickname they had");
}
function theirsIsUntouched(world) {
  const { people, phones, notices, posts, automations } = world.tables;
  assert.equal(people[0].name, "Robin");
  assert.deepEqual(people[0].places, ["Place of the one who stays"]);
  assert.deepEqual([phones.length, posts.length, automations.length, world.files.size], [1, 2, 1, 1]);
  assert.ok(notices.some((notice) => notice.text === "a sentence of the one who stays"));
}

for (const [where, begin] of Object.entries(WORLDS)) {
  test(`delete everything takes all of one person and nothing of the other (${where})`, async () => {
    const world = await begin();
    const { post, a, b, tables } = world;
    const id = tables.people.find((person) => person.name === "Sam").id;
    const usesBefore = tables.uses.length;

    const gone = await post({ action: "leave", token: a.token });
    assert.deepEqual([gone.ok, gone.gone], [true, true]);
    nothingLeftOf(world, id);
    theirsIsUntouched(world);
    assert.equal(tables.uses.length, usesBefore - 3, "the counters of this person go too: one notice, two posts");
    assert.equal(world.told().length, 1, "the other one hears it once");

    for (const body of [{ action: "home" }, { action: "leave" }, { action: "start_again" }].map((one) => ({ ...one, token: a.token }))) {
      assert.ok(["unknown_token", "bad_action"].includes((await post(body)).code));
    }
    assert.equal((await post({ key: a.key })).code, "wrong_key", "a shortcut that was forgotten on the phone does nothing");

    const left = await post({ action: "home", token: b.token });
    assert.deepEqual([left.complete, left.partner, left.left.gone], [false, null, true]);
    assert.ok(left.notices.length > 0 && left.notices.every((notice) => notice.mine));
    assert.deepEqual([left.posts.unopened, left.posts.from_partner], [[], null]);
    assert.ok(left.posts.from_me, "their own last one is still there");
    assert.equal((await post({ action: "home", token: b.token })).left.gone, true, "it is still there after opening the app again");
    assert.equal(world.told().length, 1);
  });

  // Every single step breaks once: either it never happens, or it happens and the answer gets lost.
  for (const lost of [false, true]) {
    test(`whatever breaks on the way${lost ? " after it was done" : ""}, trying again finishes it (${where})`, async (t) => {
      quiet(t);
      let steps = Infinity;
      const outcomes = [];
      for (let broken = 1; broken <= steps; broken++) {
        const world = await begin();
        const { post, a, b, tables } = world;
        const id = tables.people.find((person) => person.name === "Sam").id;
        let count = 0;
        world.watch(async (work) => {
          if (++count !== broken) return work();
          if (lost) await work();
          throw new Error("broken on purpose");
        });
        const first = await post({ action: "leave", token: a.token });
        world.watch((work) => work());
        if (first.ok && count < broken) steps = count; // nothing was left to break
        outcomes.push(first.ok ? "gone" : first.code);

        if (!first.ok) {
          // What the other one sees in between is all or nothing.
          const between = await post({ action: "home", token: b.token });
          assert.ok(between.ok, between.error);
          const words = JSON.stringify(between) + JSON.stringify(await post({ action: "kept", token: b.token }));
          if (between.left) assert.ok(!words.includes("of the one who leaves") && !words.includes("Sam"), `step ${broken}`);
          else assert.equal(between.partner.name, "Sam", `step ${broken}: the very first step failed, so nothing changed`);
          // The phone tries again. When the answer to the last step got lost, there is nobody left to ask.
          const second = await post({ action: "leave", token: a.token });
          assert.ok(second.gone || second.code === "unknown_token", `step ${broken}: ${second.code}`);
        }
        nothingLeftOf(world, id);
        theirsIsUntouched(world);
        assert.ok(world.told().length <= 1, `step ${broken}: never told twice`);
        assert.equal((await post({ action: "home", token: b.token })).left.gone, true, `step ${broken}: the app says it in any case`);
      }
      assert.ok(steps > 8, `${steps} steps`);
      assert.ok(outcomes.includes("leave_unfinished") && outcomes.includes("office_problem"), outcomes.join(" "));
    });
  }
}

test("the notification uses the nickname, says no reason, and opens nothing", async () => {
  const { a, b, post, pushed } = await WORLDS["in memory"]();
  await post({ action: "leave", token: a.token });
  const [one] = pushed;
  assert.equal(one.endpoint, b.subscription.endpoint);
  assert.deepEqual([one.title, one.body, one.how], ["Bean left.", "Their things are gone.", ""]);
});

test("the notification of a push service in trouble does not stop the deleting", async (t) => {
  quiet(t);
  const { a, b, post, outcomes, storage } = await WORLDS["in memory"]();
  outcomes.set(b.subscription.endpoint, { outcome: "failed", status: 500, reason: "" });
  assert.equal((await post({ action: "leave", token: a.token })).gone, true);
  assert.equal(storage.people.length, 1);
});

test("while it is not finished, everything else is refused, and nobody can write to them", async (t) => {
  quiet(t);
  const { a, b, post, storage, pictures, home, told } = await WORLDS["in memory"]();
  const remove = pictures.remove;
  pictures.remove = async () => { throw new Error("the picture store is down"); };
  assert.equal((await post({ action: "leave", token: a.token })).code, "leave_unfinished");
  for (const action of ["home", "me", "say", "post", "kept", "seen", "remove", "phone", "invite", "automations", "automation_add", "place_add", "join"]) {
    const refused = await post({ action, token: a.token, name: "Sam", code: "ABCD-EFGH" });
    assert.deepEqual([refused.status, refused.code], [409, "leaving"], action);
  }
  assert.equal((await post({ key: a.key })).code, "wrong_key");
  const left = await home(b);
  assert.deepEqual([left.complete, left.partner, left.left.gone], [false, null, false], "gone is only said when it is true");
  assert.equal((await post({ token: b.token, kind: "hello", source: "tap" })).code, "no_partner");
  assert.equal((await post(quote(b, "hello?"))).code, "no_partner");
  const kept = await post({ action: "kept", token: b.token });
  assert.ok(kept.posts.length === 2 && kept.posts.every((one) => one.mine));
  const theirs = storage.posts.find((one) => one.person_id !== storage.posts.find((mine) => mine.id === kept.posts[0].id).person_id);
  assert.equal((await post({ action: "kept", token: b.token, id: theirs.id })).code, "not_found", "also not by its id");
  assert.equal(told().length, 0, "nobody is told before it is true");

  pictures.remove = remove;
  assert.equal((await post({ action: "leave", token: a.token })).gone, true);
  assert.equal(told().length, 1);
});

test("a phone that never comes back: the next clean up finishes what was started", async (t) => {
  quiet(t);
  const world = await WORLDS["in memory"]();
  const { a, b, post, home, storage, pictures, later, told } = world;
  const id = storage.people.find((person) => person.name === "Sam").id;
  const remove = pictures.remove;
  pictures.remove = async () => { throw new Error("the picture store is down"); };
  assert.equal((await post({ action: "leave", token: a.token })).code, "leave_unfinished");
  pictures.remove = remove;
  later(4);
  await home(b);
  assert.equal(storage.people.length, 2, "for five minutes the phone itself is the one that tries");
  later(61);
  await home(b);
  nothingLeftOf(world, id);
  assert.equal(told().length, 1);
  assert.equal((await home(b)).left.gone, true);
});

test("two who leave at the same moment, or one after the other, leave an empty post office", async () => {
  for (const together of [true, false]) {
    const { a, b, post, storage, files, told } = await WORLDS["in memory"]();
    const both = [a, b].map((person) => () => post({ action: "leave", token: person.token }));
    const answers = together ? await Promise.all(both.map((go) => go())) : [await both[0](), await both[1]()];
    assert.ok(answers.every((one) => one.gone));
    for (const table of ["pairs", "people", "phones", "notices", "posts", "automations"]) assert.deepEqual(storage[table], [], table);
    assert.equal(files.size, 0);
    assert.ok(told().length <= 1);
  }
});

test("the same person taps twice, or on two pages: gone once, told once", async () => {
  const { a, post, storage, told } = await WORLDS["in memory"]();
  const answers = await Promise.all([1, 2, 3].map(() => post({ action: "leave", token: a.token })));
  assert.ok(answers.every((one) => one.gone || one.code === "unknown_token"));
  assert.equal(storage.people.length, 1);
  assert.equal(told().length, 1);
});

test("somebody who sits alone can leave too, and their code dies with them", async () => {
  const { post, storage } = setUp();
  const a = await post({ action: "start", name: "Sam" });
  assert.equal((await post({ action: "leave", token: a.token })).gone, true);
  assert.deepEqual([storage.pairs, storage.people], [[], []]);
  assert.equal((await post({ action: "join", code: a.invite, name: "Robin" })).code, "bad_code");
});

test("a picture that is still on its way while its sender leaves does not stay behind", async (t) => {
  quiet(t);
  const { a, post, pictures, storage } = await WORLDS["in memory"]();
  const put = pictures.put;
  let arrived;
  const onItsWay = new Promise((done) => { arrived = done; });
  let goOn;
  const wait = new Promise((done) => { goOn = done; });
  pictures.put = async (...given) => { arrived(); await wait; await put(...given); };
  const sending = post(picture(a));
  await onItsWay;
  assert.equal((await post({ action: "leave", token: a.token })).gone, true);
  goOn();
  assert.equal((await sending).ok, false);
  assert.equal(pictures.files.size, 1, "only the picture of the one who stays");
  assert.equal(storage.posts.length, 2);
});

test("whoever stays can invite somebody new, and the new one sees nothing from before", async () => {
  const { a, b, post, home, storage, later } = await WORLDS["in memory"]();
  const old = storage.posts.find((one) => one.type === "quote" && one.body.text.includes("stays"));
  await post({ action: "leave", token: a.token });
  later(1);
  const { invite } = await post({ action: "invite", token: b.token });
  assert.equal((await home(b)).left.gone, true, "still true while the code waits");
  const c = await post({ action: "join", code: invite, name: "Alex" });
  assert.equal(c.partner.name, "Robin");

  const seen = await home(c);
  assert.deepEqual(seen.notices.map((notice) => notice.kind), ["joined"]);
  assert.deepEqual([seen.posts.unopened, seen.posts.from_partner], [[], null]);
  assert.deepEqual((await post({ action: "kept", token: c.token })).posts, []);
  assert.equal((await post({ action: "kept", token: c.token, id: old.id })).code, "not_found");
  assert.deepEqual([seen.left, seen.me.nickname], [null, null]);

  const own = await home(b);
  assert.deepEqual([own.complete, own.left, own.me.nickname, own.partner.name], [true, null, null, "Alex"], "the nickname was meant for somebody else");
  assert.equal((await post({ action: "kept", token: b.token })).posts.length, 2, "the own things are still there");
  assert.equal(LIMITS.postsPerPage > 2, true);
});

test("whoever stays can also use the code of somebody else. Then their own old things go", async () => {
  const { a, b, post, storage, files } = await WORLDS["in memory"]();
  await post({ action: "leave", token: a.token });
  const c = await post({ action: "start", name: "Alex" });
  const joined = await post({ action: "join", token: b.token, code: c.invite, name: "Robin" });
  assert.equal(joined.ok, true, joined.error);
  assert.deepEqual(storage.people.map((person) => person.name).sort(), ["Alex", "Robin"]);
  assert.deepEqual([storage.pairs.length, storage.posts.length, files.size], [1, 0, 0]);
});

test("nobody can delete the things of somebody else", async () => {
  const { a, b, post, storage } = await WORLDS["in memory"]();
  const ids = storage.people.map((person) => person.id);
  for (const body of [{ token: undefined }, { token: "pa1_" + "x".repeat(43) }, { token: a.key }, { token: ids[0] }, { token: ids, id: ids[1] }]) {
    assert.equal((await post({ action: "leave", ...body })).status, 401);
  }
  assert.equal(storage.people.length, 2);
  // Whatever else is in the call, it is always about the one who calls.
  await post({ action: "leave", token: b.token, id: ids[0], person_id: ids[0], person: randomUUID() });
  assert.deepEqual(storage.people.map((person) => person.name), ["Sam"]);
  assert.ok(a);
});
