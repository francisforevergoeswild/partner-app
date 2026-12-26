// The cats in the app: which pose they take, and the parts of the cat maker that need no page.

import test from "node:test";
import assert from "node:assert/strict";
import { CHOICES, catSvg, cleanLook, DEFAULT_LOOK } from "../js/cat.js";
import { colorOf, createChanges, goTogether, longHex, randomLook, sameLook } from "../js/maker.js";
import { GOING_SENTENCES, NO_DATA_FOR, poseOf, WALKS_FOR } from "../js/pose.js";
import { READY_SENTENCES } from "../js/texts.js";
import { NOTICE_KINDS } from "../supabase/functions/notice/index.ts";
import { setUp } from "./helpers.mjs";

// ---------------------------------------------------------------- the pose

const NOW = Date.parse("2026-12-25T12:00:00Z");
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const ago = (ms) => new Date(NOW - ms).toISOString();
const pose = (kind, age = 0, more = {}) => poseOf({ paused: false, notice: kind && { kind, at: ago(age) }, ...more }, NOW);

// A sentence somebody tapped, as the post office hands it out: with its full stop.
const said = (what, age = 0, more = {}) => poseOf({ paused: false, notice: { kind: "say", what, at: ago(age) }, ...more }, NOW);

test("the cat walks for 30 minutes after they left or drove off, and not a moment longer", () => {
  assert.equal(WALKS_FOR, 30 * MINUTE);
  for (const kind of ["leave", "driving"]) {
    assert.equal(pose(kind), "walk", kind);
    assert.equal(pose(kind, 30 * MINUTE - 1), "walk", kind);
    assert.equal(pose(kind, 30 * MINUTE), "sit", kind);
    assert.equal(pose(kind, 3 * HOUR), "sit", kind);
  }
});

test("a tapped sentence makes the cat walk only when it says that they are going", () => {
  for (const sentence of GOING_SENTENCES) {
    assert.ok(READY_SENTENCES.includes(sentence), sentence);
    assert.equal(said(`${sentence}.`), "walk", sentence);
    assert.equal(said(sentence), "walk", sentence);
    assert.equal(said(`${sentence}.`, 30 * MINUTE - 1), "walk", sentence);
    assert.equal(said(`${sentence}.`, 30 * MINUTE), "sit", sentence);
  }
  // Every ready sentence is either a going one or it is not, on purpose. A new one has to be sorted here.
  assert.deepEqual(READY_SENTENCES.filter((one) => !GOING_SENTENCES.includes(one)), ["is back online"]);
  // Anything else a person says is not a walk. The cat does not guess.
  for (const words of ["is back online.", "is in bed now.", "is going to sleep.", "is going home in an hour.", "thinks of you.", "", null, undefined, 7, {}]) {
    assert.equal(said(words), "sit", String(words));
  }
  assert.equal(pose("say"), "sit", "a say without its words");
});

test("the cat looks at its phone for 12 hours after no data", () => {
  assert.equal(NO_DATA_FOR, 12 * HOUR);
  assert.equal(pose("no_data"), "phone");
  assert.equal(pose("no_data", 12 * HOUR - 1), "phone");
  assert.equal(pose("no_data", 12 * HOUR), "sit");
});

test("the cat sleeps until anything newer is there", () => {
  assert.equal(pose("asleep"), "sleep");
  assert.equal(pose("asleep", 30 * HOUR), "sleep", "nothing since yesterday is fine");
  // Every later notice becomes the newest one, and none of them is a sleeping cat.
  for (const kind of Object.keys(NOTICE_KINDS).filter((one) => one !== "asleep")) assert.notEqual(pose(kind), "sleep", kind);
  assert.equal(pose("awake"), "sit");
});

test("somebody who sends a picture is awake and has data, whatever the notice before it said", () => {
  const later = { post: { at: ago(HOUR) } };
  const earlier = { post: { at: ago(5 * HOUR) } };
  for (const [kind, usual] of [["asleep", "sleep"], ["no_data", "phone"]]) {
    assert.equal(pose(kind, 2 * HOUR, later), "sit", kind);
    assert.equal(pose(kind, 2 * HOUR, earlier), usual, kind);
  }
  assert.equal(pose("leave", 20 * MINUTE, { post: { at: ago(MINUTE) } }), "walk", "on the way is still on the way");
});

test("a pause is a box, whatever else was said", () => {
  for (const kind of [null, ...Object.keys(NOTICE_KINDS)]) assert.equal(pose(kind, 0, { paused: true }), "box", String(kind));
});

test("everything else is a sitting cat, for every kind there is", () => {
  const special = ["leave", "driving", "say", "no_data", "asleep"];
  for (const kind of Object.keys(NOTICE_KINDS).filter((one) => !special.includes(one))) assert.equal(pose(kind), "sit", kind);
  for (const kind of [null, undefined, "something_new"]) assert.equal(pose(kind), "sit", String(kind));
  assert.equal(poseOf({ notice: { kind: "say", at: "not a time" } }, NOW), "sit");
  assert.equal(poseOf({ notice: { kind: "no_data", at: null } }, NOW), "sit");
});

test("a clock that is a little behind does not hide what was just said", () => {
  assert.equal(said("is going home now.", -2 * MINUTE), "walk");
  assert.equal(pose("leave", -2 * MINUTE), "walk");
  assert.equal(pose("no_data", -2 * MINUTE), "phone");
});

// ---------------------------------------------------------------- "Surprise me"

// The same row of numbers every time, so a test that fails once fails again.
function numbers(seed) {
  let state = seed;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;
    return state / 4_294_967_296;
  };
}

test("a random cat is always a whole and valid look, with colors that go together", () => {
  const random = numbers(7);
  const seen = Object.fromEntries(Object.keys(CHOICES).map((name) => [name, new Set()]));
  let look = DEFAULT_LOOK;
  for (let i = 0; i < 1500; i++) {
    const before = look;
    look = randomLook(before, random);
    assert.deepEqual(cleanLook(look), look);
    assert.deepEqual(Object.keys(look), Object.keys(CHOICES));
    assert.notEqual(look.fur, before.fur, "every tap shows another cat");
    assert.ok(goTogether(colorOf("fur", look.fur), colorOf("patternColor", look.patternColor)), JSON.stringify(look));
    for (const [name, value] of Object.entries(look)) seen[name].add(value);
  }
  // Nothing is left out for good, also when cat.js gets a new option.
  for (const [name, { options }] of Object.entries(CHOICES)) {
    for (const { value } of options) assert.ok(seen[name].has(value), `${name} ${value} never comes up`);
  }
});

test("a random cat also works at both ends of the dice", () => {
  for (const value of [0, 0.5, 1 - Number.EPSILON]) assert.deepEqual(cleanLook(randomLook({}, () => value)), randomLook({}, () => value));
});

test("colors that would get lost or fight do not go together", () => {
  const [ginger, rust, white, cream, mint, pink, black, sky] = ["ginger", "rust", "white", "cream", "mint", "pink", "black", "sky"].map((name) => colorOf("fur", name));
  for (const [a, b] of [[ginger, rust], [ginger, white], [black, white], [mint, white], [pink, black], [sky, white]]) assert.ok(goTogether(a, b), `${a} ${b}`);
  for (const [a, b] of [[white, cream], [ginger, mint], [rust, sky], [pink, mint], [ginger, ginger]]) assert.ok(!goTogether(a, b), `${a} ${b}`);
});

// ---------------------------------------------------------------- steps and back

test("undo goes back exactly, one step at a time", () => {
  const start = cleanLook({ fur: "#ABC", pattern: "spots", tail: "short", cheeks: false });
  const changes = createChanges(start);
  const looks = [changes.look];
  for (const change of [{ fur: "black" }, { eyes: "sparkle" }, { patternColor: "#123456" }, { ...DEFAULT_LOOK, cheeks: false, accessory: "hat" }, { cheeks: true }]) {
    changes.change(change);
    looks.push(changes.look);
  }
  while (looks.length > 1) {
    looks.pop();
    assert.ok(changes.canUndo);
    changes.undo();
    assert.deepEqual(changes.look, looks.at(-1));
  }
  assert.deepEqual(changes.look, start);
  assert.ok(!changes.canUndo && !changes.isChanged);
  changes.undo();
  assert.deepEqual(changes.look, start, "one more does nothing");
});

test("choosing what is there already is not a step", () => {
  const changes = createChanges(null);
  changes.change({ fur: DEFAULT_LOOK.fur });
  assert.ok(!changes.canUndo && !changes.isChanged);
});

test("a finger that moves through the color picker is one step", () => {
  const changes = createChanges(null);
  for (const fur of ["#101010", "#202020", "#303030"]) changes.change({ fur }, { during: "fur" });
  assert.equal(changes.look.fur, "#303030");
  changes.settle();
  changes.change({ fur: "#404040" }, { during: "fur" });
  changes.undo();
  assert.equal(changes.look.fur, "#303030");
  changes.undo();
  assert.deepEqual(changes.look, cleanLook(DEFAULT_LOOK));
});

test("back to how it was goes all the way, and can be undone", () => {
  const start = randomLook();
  const changes = createChanges(start);
  for (let i = 0; i < 100; i++) changes.change(randomLook(changes.look));
  const last = changes.look;
  changes.backToStart();
  assert.deepEqual(changes.look, start);
  assert.ok(!changes.isChanged);
  changes.undo();
  assert.deepEqual(changes.look, last);
});

test("nothing from outside can get into the look through the maker", () => {
  const changes = createChanges({ fur: '"><script>', pattern: "tuxedo", extra: "x" });
  assert.deepEqual(changes.look, { ...DEFAULT_LOOK, pattern: "tuxedo" });
  changes.change({ fur: "url(#x)", eyes: ["dots"], more: 1 });
  assert.deepEqual(Object.keys(changes.look), Object.keys(CHOICES));
  assert.equal(changes.look.fur, DEFAULT_LOOK.fur);
});

test("the color picker always gets all six digits", () => {
  assert.equal(longHex("#a1f"), "#aa11ff");
  assert.equal(colorOf("eyeColor", "#a1f"), "#aa11ff");
  for (const name of ["fur", "patternColor", "eyeColor"]) for (const { value } of CHOICES[name].options) assert.match(colorOf(name, value), /^#[0-9a-f]{6}$/);
});

// ---------------------------------------------------------------- there and back again

test("a look that is saved comes back equal, for me and for my partner", async () => {
  const { pair, post, home } = setUp();
  const { a, b } = await pair();
  const random = numbers(3);
  const looks = [DEFAULT_LOOK, { ...DEFAULT_LOOK, fur: "#a1b2c3", eyeColor: "#0f0", cheeks: false }, ...Array.from({ length: 40 }, () => randomLook({}, random))];
  for (const look of looks) {
    const saved = await post({ action: "me", token: a.token, cat: look });
    assert.equal(saved.status, 200, saved.error);
    assert.ok(sameLook(saved.me.cat, look));
    assert.deepEqual(cleanLook((await home(b)).partner.cat), cleanLook(look));
  }
});

test("a new cat is no notice and rings no phone", async () => {
  const { pair, post, home, pushed } = setUp();
  const { a, b } = await pair();
  const before = (await home(b)).notices.length;
  const rang = pushed.length;
  await post({ action: "me", token: a.token, cat: randomLook() });
  assert.equal(pushed.length, rang);
  assert.equal((await home(b)).notices.length, before);
});

test("garbage in the place of a look is the default cat, in every pose", () => {
  const plain = catSvg(DEFAULT_LOOK, { pose: "walk" });
  for (const garbage of [null, undefined, 7, "cat", [], [[]], { fur: null }, { fur: "<b>", pattern: {}, eyes: 4 }, { constructor: "x", __proto__: null }]) {
    assert.deepEqual(cleanLook(garbage), { ...DEFAULT_LOOK });
    assert.equal(catSvg(garbage, { pose: "walk" }), plain);
    assert.ok(sameLook(garbage, null));
  }
});
