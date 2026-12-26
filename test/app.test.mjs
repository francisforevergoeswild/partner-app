// The parts of the app that decide things. None of them needs a browser.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readAgent } from "../js/agent.js";
import { createOffice, OfficeError } from "../js/api.js";
import { codeAddress, inviteLink, isSecondPerson, readCode } from "../js/place.js";
import { whichScreen } from "../js/route.js";
import { findOne, KINDS, LAYOUTS, OF_A_PLACE, OF_THE_PHONE, partsFor, readsOf, stateOf, titleOf } from "../js/guide.js";
import { createStore } from "../js/store.js";
import { APP_NAME, errorText, READY_SENTENCES, T } from "../js/texts.js";
import { tidyLine as tidyInApp } from "../js/tidy.js";
import { ago, when } from "../js/time.js";
import { LIMITS, makeInviteCode, NOTICE_KINDS, readInviteCode, tidyLine, wordsForPartner } from "../supabase/functions/notice/index.ts";

// ---------------------------------------------------------------- the address

test("a code is found however it was typed or pasted", () => {
  for (const given of ["ABCD-EFGH", "abcd-efgh", " abcd efgh ", "ABCDEFGH", "#join=ABCD-EFGH", "https://name.github.io/app/#join=abcd-efgh",
    T.waiting.invite("https://name.github.io/app/#join=ABCD-EFGH", "ABCD-EFGH"), "the code is ABCD-EFGH, hurry", "the code is abcd-efgh"]) {
    assert.equal(readCode(given), "ABCD-EFGH", given);
  }
  for (const given of ["", null, undefined, "ABCD", "ABCD-EFGHJ", "ABCD-EFG1", "OOOO-IIII", "#join=", "hello there"]) assert.equal(readCode(given), null, String(given));
});

test("the app and the post office read codes the same way", () => {
  for (let i = 0; i < 200; i++) {
    const code = makeInviteCode();
    assert.equal(readCode(code), code);
    assert.equal(readInviteCode(readCode(code.toLowerCase())), readInviteCode(code));
  }
});

test("the code in an invite link stands behind the #, where no server sees it", () => {
  const link = inviteLink({ origin: "https://name.github.io", pathname: "/app/" }, "ABCD-EFGH");
  assert.equal(link, "https://name.github.io/app/#join=ABCD-EFGH");
  assert.equal(new URL(link).search, "");
});

test("the second person only exists on localhost", () => {
  assert.equal(isSecondPerson({ hostname: "localhost", search: "?as=b" }), true);
  assert.equal(isSecondPerson({ hostname: "localhost", search: "" }), false);
  assert.equal(isSecondPerson({ hostname: "name.github.io", search: "?as=b" }), false);
});

test("the link to the code comes from the address of the page", () => {
  assert.equal(codeAddress({ hostname: "name.github.io", pathname: "/repository/" }), "https://github.com/name/repository");
  assert.equal(codeAddress({ hostname: "name.github.io", pathname: "/" }), null);
  assert.equal(codeAddress({ hostname: "example.com", pathname: "/x/" }), null);
});

// ---------------------------------------------------------------- which screen comes next

const iPhoneTab = { isIPhone: true, isHomeScreen: false, isTooOld: false };
const iPhoneApp = { isIPhone: true, isHomeScreen: true, isTooOld: false };
const laptop = { isIPhone: false, isHomeScreen: false, isTooOld: false };

test("the first run goes through the screens in order", () => {
  const state = createStore({ getItem: () => null, setItem() {} }).state;
  const next = (changes, device = iPhoneApp) => whichScreen({ state: { ...state, ...changes }, device });
  assert.equal(next({}, iPhoneTab), "install");
  assert.equal(next({ inTab: true }, iPhoneTab), "install", "an iPhone tab is never a way on");
  assert.equal(next({}, laptop), "install");
  assert.equal(next({ inTab: true }, laptop), "start");
  assert.equal(next({}), "start");
  assert.equal(next({ token: "t" }), "waiting");
  assert.equal(next({ token: "t", paired: true }), "nickname");
  assert.equal(next({ token: "t", paired: true, nicknameAsked: true }), "catOffer");
  assert.equal(next({ token: "t", paired: true, nicknameAsked: true, catAsked: true }), "notifications");
  assert.equal(next({ token: "t", paired: true, nicknameAsked: true, catAsked: true, notify: "no" }), "home");
  assert.equal(next({ token: "t", paired: true, nicknameAsked: true, catAsked: true, notify: "on" }), "home");
});

test("the cat maker is offered once, and never to somebody who has a cat already", () => {
  const { state } = createStore({ getItem: () => null, setItem() {} });
  const next = (changes) => whichScreen({ state: { ...state, token: "t", paired: true, nicknameAsked: true, notify: "on", ...changes }, device: iPhoneApp });
  assert.equal(next({ home: { me: { cat: null } } }), "catOffer");
  assert.equal(next({ home: { me: { cat: { fur: "black" } } } }), "home", "made while waiting for the partner");
  assert.equal(next({ home: { me: { cat: null } }, catAsked: true }), "home", "one no is enough");
});

test("an old iPhone, a lost phone and an unfinished set up have their own screens", () => {
  const { state } = createStore({ getItem: () => null, setItem() {} });
  assert.equal(whichScreen({ state, device: { ...iPhoneApp, isTooOld: true } }), "install");
  assert.equal(whichScreen({ state: { ...state, token: "t" }, device: laptop, lost: true }), "gone");
  assert.equal(whichScreen({ state, device: laptop, ready: false }), "notSetUp");
});

test("a partner who left has a screen of its own, until somebody new is invited", () => {
  const { state } = createStore({ getItem: () => null, setItem() {} });
  const next = (changes, lost) => whichScreen({ state: { ...state, token: "t", ...changes }, device: iPhoneApp, lost });
  const home = { left: { at: "2026-12-25T09:00:00Z", gone: true }, me: { cat: null } };
  assert.equal(next({ home }), "left");
  assert.equal(next({ home, invitedAgain: true }), "waiting");
  assert.equal(next({ home, paired: true, nicknameAsked: false }), "nickname", "somebody new joined");
  assert.equal(next({ home: { left: null } }), "waiting");
});

test("while everything is being deleted there is no other screen", () => {
  const { state } = createStore({ getItem: () => null, setItem() {} });
  for (const changes of [{ token: "t" }, { token: "t", paired: true, notify: "on", nicknameAsked: true, catAsked: true }, { token: "" }]) {
    for (const lost of [true, false]) assert.equal(whichScreen({ state: { ...state, ...changes, leaving: true }, device: iPhoneApp, lost }), "leaving");
  }
});

// ---------------------------------------------------------------- which phone is this?

const APPLE = "AppleWebKit/605.1.15 (KHTML, like Gecko)";
const AGENTS = [
  // [what it is, how it names itself, points to touch, what the app makes of it]
  ["Safari on an iPhone", `Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) ${APPLE} Version/26.0 Mobile/15E148 Safari/604.1`, 5, "iphone"],
  ["Safari on an iPad", `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ${APPLE} Version/18.3 Safari/605.1.15`, 5, "ipad"],
  ["Safari on a Mac", `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ${APPLE} Version/18.3 Safari/605.1.15`, 0, "computer"],
  ["Chrome on an iPhone", `Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) ${APPLE} CriOS/143.0.7499.38 Mobile/15E148 Safari/604.1`, 5, "notSafari"],
  ["Firefox on an iPhone", `Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) ${APPLE} FxiOS/145.0 Mobile/15E148 Safari/605.1.15`, 5, "notSafari"],
  ["a page opened inside Instagram", `Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) ${APPLE} Mobile/22D63 Instagram 360.0`, 5, "notSafari"],
  ["the app on the Home Screen of an iPhone", `Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) ${APPLE} Mobile/15E148`, 5, "notSafari"],
  ["Chrome on Android", "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36", 5, "android"],
  ["Samsung's own browser", "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36", 5, "notChrome"],
  ["Firefox on Android", "Mozilla/5.0 (Android 15; Mobile; rv:145.0) Gecko/145.0 Firefox/145.0", 5, "notChrome"],
  ["a page opened inside an Android app", "Mozilla/5.0 (Linux; Android 15; Pixel 9 Build/X; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/143.0.0.0 Mobile Safari/537.36", 5, "notChrome"],
  ["Chrome on Windows with a touch screen", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36", 10, "computer"],
  ["something nobody heard of", "", undefined, "computer"],
];
test("every kind of phone gets the steps that are true for it", () => {
  for (const [what, agent, touch, kind] of AGENTS) {
    const known = readAgent(agent, touch);
    assert.equal(known.kind, kind, what);
    assert.equal(known.isTooOld, false, what);
    assert.equal(known.isIPhone, ["iphone", "ipad", "notSafari"].includes(kind), what);
  }
  const old = (version) => readAgent(`Mozilla/5.0 (iPhone; CPU iPhone OS ${version} like Mac OS X) ${APPLE} Version/16.0 Mobile/15E148 Safari/604.1`, 5).isTooOld;
  assert.deepEqual(["15_8_3", "16_3", "16_4", "16_4_1", "17_0", "26_1"].map(old), [true, true, false, false, false, false]);
});

// ---------------------------------------------------------------- what the phone remembers

function memory() {
  const kept = new Map();
  return { kept, getItem: (name) => kept.get(name) ?? null, setItem: (name, value) => kept.set(name, value) };
}

test("two people in one browser never share a memory", () => {
  const storage = memory();
  createStore(storage).remember({ token: "one" });
  createStore(storage, true).remember({ token: "two" });
  assert.equal(createStore(storage).state.token, "one");
  assert.equal(createStore(storage, true).state.token, "two");
  assert.equal(storage.kept.size, 2);
});

test("a broken or a closed memory does not stop the app", () => {
  assert.equal(createStore({ getItem: () => "{not json", setItem() {} }).state.token, "");
  const closed = createStore({ getItem() { throw new Error("no"); }, setItem() { throw new Error("full"); } });
  closed.remember({ token: "t" });
  assert.equal(closed.state.token, "t");
});

test("starting again forgets the pair and keeps the look and the own sentences", () => {
  const store = createStore(memory());
  store.remember({ token: "t", paired: true, nickname: "Mochi", nicknameAsked: true, home: {}, accent: "sky", paper: "dark", sentences: ["is asleep"], name: "Sam" });
  store.startAgain();
  const { token, paired, nickname, nicknameAsked, home, accent, paper, sentences, name } = store.state;
  assert.deepEqual({ token, paired, nickname, nicknameAsked, home }, { token: "", paired: false, nickname: "", nicknameAsked: false, home: null });
  assert.deepEqual({ accent, paper, sentences, name }, { accent: "sky", paper: "dark", sentences: ["is asleep"], name: "Sam" });
});

test("deleting everything leaves not one word on the phone, also not of the look", () => {
  const storage = { ...memory(), removeItem(name) { this.kept.delete(name); } };
  const store = createStore(storage);
  const other = createStore(storage, true);
  store.remember({ token: "t", name: "Sam", sentences: ["is asleep"], accent: "sky", drafts: { quote: { text: "not sent" }, song: {}, picture: {} }, leaving: true });
  other.remember({ token: "of the other one" });
  store.forgetAll();
  assert.deepEqual([...storage.kept.keys()], ["partner-app-b"]);
  assert.deepEqual(store.state, createStore(memory()).state);
  const closed = createStore({ getItem: () => null, setItem() {}, removeItem() { throw new Error("no"); } });
  closed.remember({ token: "t" });
  closed.forgetAll();
  assert.equal(closed.state.token, "");
});

// ---------------------------------------------------------------- talking to the post office

const SECRET = "the-secret-token";

test("the token travels in a header, never in the address or the body", async () => {
  let seen;
  const call = createOffice({ address: "https://office.example/notice", token: () => SECRET, fetchFn: async (address, options) => {
    seen = { address, ...options };
    return Response.json({ ok: true, fine: 1 });
  } });
  assert.equal((await call("say", { kind: "hello" })).fine, 1);
  assert.equal(seen.headers["x-person-token"], SECRET);
  assert.ok(!seen.address.includes(SECRET) && !seen.body.includes(SECRET));
  assert.deepEqual(JSON.parse(seen.body), { action: "say", kind: "hello" });
});

test("every way it can fail becomes a short code, and none of them holds the token", async () => {
  const ways = [
    [async () => { throw new TypeError("failed"); }, "offline"],
    [async () => Response.json({ ok: false, code: "old_code", error: "x" }, { status: 410 }), "old_code"],
    [async () => new Response("<html>Bad gateway</html>", { status: 502 }), "unknown"],
    [async () => new Response("", { status: 200 }), "unknown"],
    [async () => Response.json({ hello: "hotel wifi" }), "unknown"],
  ];
  for (const [fetchFn, code] of ways) {
    const call = createOffice({ address: "https://office.example/notice", token: () => SECRET, fetchFn });
    await assert.rejects(call("home"), (error) => {
      assert.ok(error instanceof OfficeError);
      assert.equal(error.code, code);
      assert.ok(!String(error.stack).includes(SECRET));
      return true;
    });
  }
});

test("an answer that comes after everything was deleted belongs to nobody", async () => {
  let token = SECRET;
  const call = createOffice({ address: "https://office.example/notice", token: () => token, fetchFn: async () => {
    token = "";
    return Response.json({ ok: true, me: { name: "Sam" } });
  } });
  await assert.rejects(call("home"), { code: "unknown" });
});

// ---------------------------------------------------------------- the words

const office = readFileSync(new URL("../supabase/functions/notice/index.ts", import.meta.url), "utf8");
// Mistakes only a programmer or a Shortcut can make. The app never sends such a call.
const NOT_FOR_PEOPLE = [
  "bad_action", "bad_cat", "bad_kind", "bad_page", "bad_pause", "bad_type", "key_only", "not_json", "not_post", "nothing_to_change", "tap_only", "token_in_address",
  "too_many_keys", "wrong_key",
];

test("every refusal of the post office has a sentence", () => {
  const codes = new Set([...office.matchAll(/(?:new Refusal\(\s*\d+,|wrongCode\()\s*"([a-z_]+)"/g)].map((m) => m[1]));
  assert.ok(codes.size > 20, `${codes.size} codes found`);
  for (const code of codes) assert.notEqual(Boolean(T.errors[code]), NOT_FOR_PEOPLE.includes(code), code);
  for (const code of Object.keys(T.errors)) assert.ok(["offline", "unknown"].includes(code) || office.includes(`"${code}"`), `${code} does not exist in the post office`);
  assert.equal(errorText("something_new"), T.errors.unknown);
});

test("the sheet shows the words the partner will really get", () => {
  const { what, more } = wordsForPartner({ kind: "no_data", place: null, text: null }, "Mochi", "Sam");
  assert.deepEqual([T.say.noData, T.say.noDataMore], [what, more]);
  assert.equal(wordsForPartner({ kind: "say", place: null, text: READY_SENTENCES[1] }, "Mochi", "Sam").text, `Your ${T.nickname.placeholder} ${T.nickname.example}`);
});

test("the ready sentences are the ones of the design, and short enough", () => {
  assert.deepEqual([...READY_SENTENCES].sort(), ["is back online", "is going home now", "is going out to get groceries", "is going to work right now"]);
  for (const text of READY_SENTENCES) assert.ok([...text].length <= LIMITS.sayMax);
});

test("the letters a person may use are counted the same on both sides", () => {
  const most = (file) => readFileSync(new URL(`../js/screens/${file}.js`, import.meta.url), "utf8");
  assert.equal(Number(/const MOST = (\d+)/.exec(most("say"))[1]), LIMITS.sayMax);
  for (const file of ["start", "nickname", "me"]) assert.equal(Number(/maxlength: (\d+)/.exec(most(file))[1]), LIMITS.nameMax, file);
  assert.equal(Number(/const MOST_PLACE = (\d+)/.exec(most("auto"))[1]), LIMITS.placeMax);
});

test("a preview shows a text the way it will really arrive, with nothing hidden in it", () => {
  const given = [
    "Sam", "  Sam   and  Robin ", "", " ", "\u200b", "\u200b\u200d\u2060", "\u3164", "\u115f\u1160", "\uffa0", "\u2800", "\u00ad", "\ufeff", "\u034f", "\u{e0041}\u{e0042}", "\u{1d159}",
    "\u202eevil", "a\u202e\u2066b\u2069c\u200f", "S\u200ba\u200dm", "\u0301\u0301", "a" + "\u0301".repeat(50), "\ud800x", "one\ntwo\ttabs", "\u0000x\u0007", "\ufff9x\ufffa",
    "\u{1f468}\u200d\u{1f469}\u200d\u{1f467}", "\u{1f3f4}\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f}", "\u2764\ufe0f", "1\ufe0f\u20e3", "\u{1f44d}\u{1f3fd}",
    "\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645", "\u0915\u094d\u200d\u0937", "caf\u00e9", "\u4f60\u597d", "...", "<b>x</b>",
  ];
  for (const text of given) assert.equal(tidyInApp(text), tidyLine(text), JSON.stringify(text));
  const nothing = ["", " ", "\u200b", "\u200b\u200d\u2060", "\u3164", "\u115f\u1160", "\uffa0", "\u2800", "\u00ad", "\ufeff", "\u034f", "\u{e0041}\u{e0042}", "\u{1d159}", "\u0301\u0301"];
  for (const text of nothing) assert.equal(tidyInApp(text), "", JSON.stringify(text));
  assert.equal(tidyInApp("\u202eevil"), "evil");
  assert.equal(tidyInApp("S\u200ba\u200dm"), "Sam");
  for (const whole of ["\u{1f468}\u200d\u{1f469}\u200d\u{1f467}", "\u2764\ufe0f", "1\ufe0f\u20e3", "\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645", "caf\u00e9", "\u4f60\u597d"]) assert.equal(tidyInApp(whole), whole);
});

test("the sentences use no tech words", () => {
  const collect = (value) => (typeof value === "string" ? [value] : typeof value === "function" ? [String(value("X", "Y"))] : Object.values(value ?? {}).flatMap(collect));
  const words = collect({ ...T, notSetUp: null }).concat(APP_NAME);
  assert.ok(words.length > 150);
  // What stands between stars is written like that in Apple's Shortcuts app, so it stays as it is.
  for (const text of words.map((one) => one.replace(/\*[^*]+\*/g, ""))) assert.ok(!/\b(token|server|sync|cache|database|push|subscription|error|invalid|endpoint|API|URL|user)\b/i.test(text), text);
});

// ---------------------------------------------------------------- times

test("times are said the way a person says them", () => {
  const now = new Date(2026, 11, 25, 9, 30).getTime();
  const at = (...parts) => new Date(...parts).toISOString();
  assert.doesNotMatch(when(at(2026, 11, 25, 8, 5), now), /yesterday|Dec|at/);
  assert.match(when(at(2026, 11, 24, 23, 59), now), /^yesterday at /);
  assert.doesNotMatch(when(at(2026, 11, 23, 8, 5), now), /yesterday/);
  assert.match(when(at(2026, 11, 23, 8, 5), now), /23.* at /);
  assert.doesNotMatch(when(at(2026, 0, 2, 8, 5), now), /2026/);
  assert.match(when(at(2025, 11, 23, 8, 5), now), /2025.* at /, "what is kept can be old");
});

test("how long ago, also when a clock is off", () => {
  const now = Date.parse("2026-12-25T12:00:00Z");
  const before = (minutes) => ago(new Date(now - minutes * 60_000).toISOString(), now);
  assert.equal(before(-5), "just now");
  assert.equal(before(0.5), "just now");
  assert.equal(before(1), "1 minute ago");
  assert.equal(before(59), "59 minutes ago");
  assert.equal(before(60), "1 hour ago");
  assert.equal(before(47 * 60), "47 hours ago");
  assert.equal(before(48 * 60), "2 days ago");
});

// ---------------------------------------------------------------- what the phone says by itself

const AUTOMATIC = Object.keys(NOTICE_KINDS).filter((kind) => NOTICE_KINDS[kind].by === "shortcut");

test("the guide knows every automatic kind and nothing else, and never no data", () => {
  assert.deepEqual(Object.keys(KINDS).sort(), [...AUTOMATIC].sort());
  assert.deepEqual(Object.keys(T.auto.kinds).sort(), [...AUTOMATIC].sort());
  assert.deepEqual([...OF_A_PLACE, ...OF_THE_PHONE].sort(), [...AUTOMATIC].sort());
  for (const kind of AUTOMATIC) {
    assert.equal(Boolean(KINDS[kind].place), Boolean(NOTICE_KINDS[kind].needsPlace), kind);
    assert.equal(Boolean(KINDS[kind].needs), Boolean(T.auto.kinds[kind].needs), kind);
  }
  assert.ok(!AUTOMATIC.includes("no_data"));
});

test("the guide shows the words the partner will really get, with and without a nickname", () => {
  for (const kind of AUTOMATIC) {
    for (const place of ["Home", "$& {me} *Work*"]) {
      const notice = { kind, text: null, place: KINDS[kind].place ? place : null };
      assert.equal(readsOf(kind, place, "Robin"), wordsForPartner(notice, null, "Robin").text);
      assert.equal(readsOf(kind, place, "Your Mochi"), wordsForPartner(notice, "Mochi", "Robin").text);
    }
  }
  assert.equal(titleOf("arrive", "$& Home"), "Arrived at $& Home");
});

test("every way through the steps has the address, then the key, then a try", () => {
  for (const kind of AUTOMATIC) {
    for (const layout of LAYOUTS) {
      const parts = partsFor(kind, layout);
      const steps = parts.flatMap((part) => part.steps);
      const where = `${kind} ${layout}`;
      assert.ok(parts.length >= 3 && parts.length <= 4 && parts.every((part) => part.title && part.steps.length <= 8), where);
      assert.deepEqual(steps.map((step) => step.give).filter(Boolean), ["address", layout === "android" ? "body" : "key"], where);
      assert.equal(steps.filter((step) => step.wait).length, 1, where);
      assert.ok(parts.at(-1).steps.some((step) => step.wait), "listening belongs to the last part");
      for (const { text, hint } of steps) {
        assert.ok(typeof text === "string" && text.length > 5 && text.length < 130, `${where}: ${text}`);
        for (const words of [text, hint ?? ""]) {
          assert.equal((words.match(/\*/g) ?? []).length % 2, 0, words);
          for (const [, name] of words.matchAll(/\{(\w+)\}/g)) assert.ok(["place", "partner"].includes(name), words);
        }
      }
    }
    // Only the charger was ever seen on a real device with the new look, and these are its words.
    if (kind === "charging") assert.match(partsFor(kind, "new")[0].steps.at(-1).text, /\*When power connects\*/);
  }
});

test("a thing is not set up, started, or working", () => {
  const list = [{ kind: "arrive", place: "Home", first_used_at: null }, { kind: "awake", place: null, first_used_at: "2026-12-25T09:00:00Z" }];
  assert.equal(stateOf(findOne(list, "arrive", "Home")), "made");
  assert.equal(stateOf(findOne(list, "awake", null)), "works");
  assert.equal(stateOf(findOne(list, "arrive", "Work")), "none");
  assert.equal(stateOf(findOne(list, "leave", "Home")), "none");
});

// ---------------------------------------------------------------- getting it on the page

class FakeNode {
  constructor(tag) { Object.assign(this, { tag, children: [], attributes: {}, listeners: {} }); }
  append(...children) { this.children.push(...children); }
  setAttribute(name, value) { this.attributes[name] = value; }
  addEventListener(name, work) { this.listeners[name] = work; }
}

test("bold words in a sentence, and names that stay plain text", async () => {
  globalThis.document = { createElement: (tag) => new FakeNode(tag) };
  try {
    const { rich } = await import("../js/ui.js");
    const flat = (pieces) => pieces.map((piece) => (typeof piece === "string" ? piece : `[${piece.tag} ${piece.children}]`));
    assert.deepEqual(flat(rich("Tap *Arrive*, then *Next*.")), ["Tap ", "[b Arrive]", ", then ", "[b Next]", "."]);
    assert.deepEqual(flat(rich("Tap *Choose* for {place}.", { place: "*<b>Gym</b>* {partner}" })), ["Tap ", "[b Choose]", " for ", "*<b>Gym</b>* {partner}", "."]);
  } finally {
    delete globalThis.document;
  }
});

test("a name with HTML in it is put on the page as text", async () => {
  globalThis.document = { createElement: (tag) => new FakeNode(tag) };
  try {
    const { el } = await import("../js/ui.js");
    const name = "<img src=x onerror=alert(1)>";
    const node = el("p", { className: "sentence", title: name, hidden: false }, name, null, false, [el("b", {}, "x")]);
    assert.equal(node.children.length, 2);
    assert.equal(node.children[0], name, "a string, which append() turns into text");
    assert.equal(node.attributes.title, name);
    assert.ok(!("hidden" in node.attributes) && !("innerHTML" in node));
  } finally {
    delete globalThis.document;
  }
});
