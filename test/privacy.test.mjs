// The page "What this app knows about you", held against the code. When one of these fails, either the code
// went too far or the page is not true any more.

import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { LIMITS } from "../supabase/functions/notice/index.ts";
import { T } from "../js/texts.js";
import { JPEG, setUp } from "./helpers.mjs";
import { COLUMNS, SCHEMA } from "./stand-in.mjs";

const root = join(import.meta.dirname, "..");
const read = (name) => readFileSync(join(root, name), "utf8");
// Everything a phone loads.
const page = ["index.html", "style.css", "sw.js", "config.js", "manifest.webmanifest",
  ...readdirSync(join(root, "js"), { recursive: true }).filter((name) => name.endsWith(".js")).map((name) => `js/${name.replaceAll("\\", "/")}`)];
const withoutComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)(\/\/|--) .*$/gm, "");
const office = withoutComments(read("supabase/functions/notice/index.ts"));
const all = (part) => [...part.lines, ...(part.more?.lines ?? [])];
const words = [T.privacy.lead, ...T.privacy.parts.flatMap((part) => [part.title, ...all(part)])].join("\n");

test("the app talks to nobody but its own page and the post office", () => {
  for (const name of page) {
    const text = withoutComments(read(name));
    // A song is a link the person opens by hand, and "aboutLink" leads to the code. Nothing of it is loaded.
    const fine = [/^http:\/\/www\.w3\.org\/2000\/svg$/, /^https:\/\/github\.com\/\$\{owner\}/, /^https:\/\/$/, /^https:\/\/\.?$/];
    if (name === "config.js") fine.push(/^https:\/\/[a-z0-9]+\.supabase\.co\/functions\/v1\/notice$/);
    if (name === "index.html") fine.push(/^https:\/\/\*\.supabase\.co;?$/, /^http:\/\/(localhost|127\.0\.0\.1):\*;?$/);
    for (const [address] of text.matchAll(/https?:\/\/[^\s"'`<>)]*/g)) assert.ok(fine.some((one) => one.test(address)), `${name}: ${address}`);
    assert.ok(!/["'(]\/\/[a-z]/i.test(text), `an address without its start in ${name}`);
    assert.ok(!/@import|url\((?!["']?data:)/.test(text), `something loaded by the style in ${name}`);
  }
  // The only places that send or load anything: the post office, and the worker for the files of the app.
  const sends = page.filter((name) => /\bfetch\(|XMLHttpRequest/.test(withoutComments(read(name))));
  assert.deepEqual(sends, ["sw.js", "js/api.js"]);
  assert.match(read("sw.js"), /!request\.url\.startsWith\(HOME\)\) return;/);
});

test("the browser is told the same, and no page learns where a tap came from", () => {
  const rule = /Content-Security-Policy" content="([^"]+)"/.exec(read("index.html"))[1];
  const allowed = Object.fromEntries(rule.split("; ").map((one) => [one.split(" ")[0], one.split(" ").slice(1)]));
  assert.deepEqual(allowed["default-src"], ["'self'"]);
  assert.deepEqual(allowed["connect-src"], ["'self'", "https://*.supabase.co", "http://localhost:*", "http://127.0.0.1:*"]);
  assert.deepEqual(allowed["img-src"], ["'self'", "blob:", "https://*.supabase.co", "http://localhost:*", "http://127.0.0.1:*"]);
  assert.deepEqual([allowed["object-src"], allowed["base-uri"], allowed["form-action"]], [["'none'"], ["'none'"], ["'none'"]]);
  assert.match(read("index.html"), /<meta name="referrer" content="no-referrer">/);
  for (const name of page) {
    const text = read(name);
    assert.equal((text.match(/target: "_blank"/g) ?? []).length, (text.match(/rel: "noopener noreferrer"/g) ?? []).length, name);
  }
});

test("there is no position, no list of contacts, no cookie and no listening in, anywhere", () => {
  const never = /geolocation|latitude|longitude|\bcoords\b|\baltitude\b|navigator\.contacts|document\.cookie|set-cookie|sendBeacon|WebSocket|EventSource|mediaDevices|getUserMedia|DeviceMotion|DeviceOrientation|navigator\.(plugins|connection|getBattery|bluetooth)|indexedDB|sessionStorage|\bgtag\b|analytics/i;
  for (const [name, text] of [...page.map((name) => [name, withoutComments(read(name))]), ["the post office", office], ["schema.sql", withoutComments(SCHEMA)]]) {
    assert.equal(never.exec(text)?.[0], undefined, name);
  }
  for (const columns of Object.values(COLUMNS)) for (const column of columns) assert.ok(!/^(lat|lon|lng|geo.*|position|location|address|ip|agent|email|phone_number)$/.test(column), column);
  // A place is a name and nothing else.
  assert.match(SCHEMA, /places +jsonb/);
  assert.match(office, /body\.place\b/);
  assert.ok(!/user-agent/i.test(office), "the post office does not look at what kind of phone it is");
});

// Every column, and the words on the page that tell about it. A new column needs a new sentence, or a good reason in here.
const TOLD = {
  pairs: { id: "", created_at: "When you started", invite_hash: "", invite_expires_at: "your code", completed_at: "When you started" },
  people: {
    id: "", pair_id: "", seat: "", name: "Your name", partner_nickname: "what you call your partner", token_hash: "", cat: "your cat", places: "The names of your places",
    paused_at: "if you paused, since when", created_at: "When you started", leaving_at: "delete everything", partner_left_at: "told once that you left",
  },
  phones: { id: "", person_id: "", subscription: "What your phone needs to get notifications", endpoint_hash: "", created_at: "What your phone needs to get notifications", last_ok_at: "when that last worked", dead_at: "A phone that cannot be reached any more" },
  notices: { id: "", pair_id: "", person_id: "", kind: "What you said", place: "The names of your places", text: "What you said", source: "by itself", created_at: "and when", delivery: "If a notice could be handed over to a phone" },
  posts: { id: "", pair_id: "", person_id: "", type: "quotes, songs and pictures", body: "quotes, songs and pictures", created_at: "and when", seen: "Which notes from your partner you opened" },
  automations: { id: "", person_id: "", kind: "Which things your phone says by itself", place: "The names of your places", key_hash: "", created_at: "Which things your phone says by itself", first_used_at: "when it last did", last_used_at: "when it last did", uses: "how often it did" },
  uses: { id: "", who: "A scrambled form of your internet address", created_at: "It is deleted after a day" },
};
test("everything the post office keeps stands on the page", () => {
  assert.deepEqual(Object.keys(COLUMNS), Object.keys(TOLD));
  for (const [table, columns] of Object.entries(COLUMNS)) {
    assert.deepEqual(columns, Object.keys(TOLD[table]), table);
    for (const column of columns) assert.ok(words.toLowerCase().includes(TOLD[table][column].toLowerCase()), `${table}.${column}: "${TOLD[table][column]}"`);
  }
});

test("the numbers on the page are the numbers in the code", () => {
  assert.match(words, new RegExp(`What you two said: ${LIMITS.noticeDays} days`));
  assert.match(words, new RegExp(`forgotten after ${LIMITS.deadPhoneDays} days`));
  assert.match(words, new RegExp(`deleted ${LIMITS.waitingDays} days after it ran out`));
  assert.equal(LIMITS.linkSeconds, 3600);
  assert.match(words, /runs out after an hour/);
  assert.match(office, /uses: time\(-DAY\)/);
  assert.match(words, /deleted after a day/);
});

test("looking at the app writes nothing down: not that it was opened, not when, not for how long", async () => {
  const { pair, post, storage, clock, home } = setUp();
  const { a, b } = await pair();
  await post({ action: "post", token: a.token, type: "quote", text: "x" });
  const tables = () => JSON.stringify([storage.pairs, storage.people, storage.phones, storage.notices, storage.posts, storage.automations, storage.uses]);
  const before = tables();
  for (let i = 0; i < 5; i++) {
    clock.now += 60_000;
    await home(b);
    await post({ action: "kept", token: b.token });
    await post({ action: "automations", token: b.token });
    await post({ action: "phone", token: b.token, subscription: b.subscription });
  }
  assert.equal(tables(), before);
  // Opening a note sets one mark, and that mark holds no time.
  const { id } = storage.posts[0];
  await post({ action: "seen", token: b.token, ids: [id] });
  const [opened] = storage.posts;
  assert.equal(opened.seen, true);
  opened.seen = false;
  assert.equal(tables(), before);
  assert.ok(!/last_seen|seen_at|opened_at|last_open/.test(withoutComments(SCHEMA) + office));
});

test("what a partner gets to know about me, and nothing more", async () => {
  const { pair, post, home, tap } = setUp();
  const { a, b } = await pair();
  await tap(a, "say", "is making soup");
  await post({ action: "post", token: a.token, type: "quote", text: "x" });
  await post({ action: "post", token: a.token, type: "picture", picture: JPEG });
  const mine = await home(a);
  await post({ action: "seen", token: b.token, ids: [mine.posts.from_me.id] });
  await post({ action: "place_add", token: a.token, place: "The gym" });

  const seen = await home(b);
  assert.deepEqual(Object.keys(seen.partner).sort(), ["cat", "line", "name", "paused_at"]);
  assert.deepEqual(Object.keys(seen.notices.find((notice) => !notice.mine)).sort(), ["at", "id", "kind", "mine", "more", "source", "text", "what", "who"]);
  assert.match(words, /Your partner also sees when you pause, and when your phone gets no notifications\./);
  assert.ok(!JSON.stringify(seen).includes("The gym"), "a place is only told when something happens there");
  assert.ok(!JSON.stringify(seen).includes("Mochi"), "what they call me");
  // And the one who sent something never hears whether it was opened.
  const after = await home(a);
  assert.deepEqual({ ...after.posts.from_me, link: 0, link_until: 0 }, { ...mine.posts.from_me, link: 0, link_until: 0 });
  assert.ok(!/seen|opened|is_new/.test(JSON.stringify(after.posts.from_me)));
});

test("the page promises nothing the app does not have", () => {
  assert.match(words, /not locked away from them\. They could read your words and see your pictures/);
  const everything = JSON.stringify(T, (_, value) => (typeof value === "function" ? value("X", "Y") : value));
  assert.ok(!/\b(secure|securely|encrypted|encryption|end to end|anonymous|100 ?%|guarantee[ds]?|completely safe)\b/i.test(everything));
  // "A private window" is what browsers call it.
  for (const { groups } of everything.replaceAll(/\ba private window/gi, "").matchAll(/(?<sentence>[^".]*\bprivate\b[^".]*)/gi)) assert.fail(`"private" needs the fact behind it: ${groups.sentence}`);
});
