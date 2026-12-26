// The whole post office as it is started on Supabase, against the small stand-in for it.

import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { LIMITS, postOfficeFromEnvironment, restStorage } from "../supabase/functions/notice/index.ts";
import { ADDRESS, JPEG, jpegBytes, newSubscription } from "./helpers.mjs";
import { COLUMNS, running, SCHEMA, settings, standIn } from "./stand-in.mjs";

test("the whole first day works through the REST storage", async () => {
  const { calls, tables, post } = await running();
  const a = await post({ action: "start", name: "Sam & 100%" });
  assert.equal(a.ok, true, a.error);
  assert.equal((await post({ action: "join", code: "ABCD-EFGH", name: "X" })).code, "bad_code");
  const fresh = await post({ action: "invite", token: a.token });
  const b = await post({ action: "join", code: fresh.invite, name: "Robin" });
  assert.equal(b.ok, true, b.error);
  assert.equal(b.partner.name, "Sam & 100%");
  assert.equal((await post({ action: "join", code: fresh.invite, name: "Third" })).code, "bad_code");
  assert.equal(tables.pairs[0].invite_hash, null);
  assert.equal(tables.uses.length, 3, "one new pair and two wrong codes. The right one was taken back");

  await post({ action: "me", token: a.token, nickname: "Mochi" });
  const subscription = newSubscription();
  assert.equal((await post({ action: "phone", token: a.token, subscription: newSubscription() })).line, "on");
  assert.equal((await post({ action: "phone", token: a.token, subscription })).line, "on");
  assert.equal(tables.phones.length, 1, "one phone per person");
  const said = await post({ token: b.token, kind: "say", text: "is going home now", source: "tap" });
  assert.equal(said.notice.sent_to_phone, true);
  assert.equal((await post({ action: "phone", token: a.token, subscription })).line, "on");
  assert.ok(tables.phones[0].last_ok_at, "checking in again does not forget the last good push");

  const home = await post({ action: "home", token: a.token });
  assert.equal(home.complete, true);
  assert.equal(home.partner.line, "none");
  assert.equal(home.notices.find((n) => n.kind === "say").text, "Your Mochi is going home now.");
  assert.match(home.notices[0].at, /^\d{4}-\d\d-\d\dT[\d:.]+Z$/);
  assert.equal((await post({ action: "remove", token: b.token, id: said.notice.id })).ok, true);
  assert.ok(!(await post({ action: "home", token: a.token })).notices.some((n) => n.kind === "say"));

  const push = calls.filter((call) => call.url.hostname === "web.push.apple.com");
  assert.equal(push.length, 1);
  assert.match(push[0].headers.Authorization, /^vapid t=/);
  assert.equal(push[0].headers.TTL, String(2 * 3600));
  assert.equal(push[0].headers.apikey, undefined, "the database key never goes to a push service");
  for (const call of calls.filter((one) => one.url.hostname === "project.supabase.co")) {
    assert.equal(call.headers.apikey, "sb_secret_test");
    assert.equal(call.headers.Authorization, undefined);
    for (const secret of [a.token, b.token, a.invite, fresh.invite]) {
      assert.ok(!call.url.href.includes(secret) && !String(call.body).includes(secret), "tokens and codes never go to the database");
    }
  }
});

test("two people with one code at the same moment, and a taken seat, through the REST storage", async () => {
  const { post, tables, fetchFn } = await running();
  const a = await post({ action: "start", name: "Sam" });
  const answers = await Promise.all(["One", "Two"].map((name) => post({ action: "join", code: a.invite, name })));
  assert.equal(answers.filter((answer) => answer.ok).length, 1);
  assert.equal(tables.people.length, 2);
  const storage = restStorage({ url: "https://project.supabase.co", headers: {}, fetchFn });
  const { id: _, ...copy } = tables.people[1];
  assert.equal(await storage.addPerson({ ...copy, token_hash: "other" }), null, "the second seat is taken");
});

test("a person who started alone and then uses a code leaves nothing behind", async () => {
  const { post, tables } = await running();
  const a = await post({ action: "start", name: "Sam" });
  const alone = await post({ action: "start", name: "Robin" });
  await post({ action: "phone", token: alone.token, subscription: newSubscription() });
  assert.equal((await post({ action: "join", code: a.invite, name: "Robin" }, { "x-person-token": alone.token })).ok, true);
  assert.equal(tables.pairs.length, 1);
  assert.equal(tables.people.length, 2);
  assert.equal(tables.phones.length, 0);
});

test("a phone the push service calls gone is marked through the REST storage", async () => {
  const { post, tables } = await running({ push: () => new Response(null, { status: 410 }) });
  const a = await post({ action: "start", name: "Sam" });
  await post({ action: "phone", token: a.token, subscription: newSubscription() });
  const b = await post({ action: "join", code: a.invite, name: "Robin" });
  assert.ok(tables.phones[0].dead_at);
  assert.equal((await post({ action: "home", token: b.token })).partner.line, "dead");
});

test("a phone that says things by itself works through the REST storage", async () => {
  const { calls, post, tables } = await running();
  const a = await post({ action: "start", name: "Sam" });
  const b = await post({ action: "join", code: a.invite, name: "Robin" });
  await post({ action: "phone", token: a.token, subscription: newSubscription() });
  const place = "Mum & Dad's, 100%";
  const made = await post({ action: "automation_add", token: b.token, kind: "arrive", place });
  assert.equal(made.ok, true, made.error);
  await post({ action: "automation_add", token: b.token, kind: "charging" });
  assert.equal((await post({ action: "automation_add", token: b.token, kind: "charging" })).code, "already_there");
  assert.equal((await post({ action: "automation_add", token: b.token, kind: "arrive", place })).code, "already_there");

  const answers = await Promise.all([1, 2, 3].map(() => post({ key: made.key })));
  assert.deepEqual(answers.map((answer) => answer.sent).sort(), [false, false, true], "one notice, also when three calls come at once");
  assert.equal((await post({ action: "home", token: a.token })).notices[0].text, `Robin arrived at ${place}.`);
  const push = calls.filter((call) => call.url.hostname === "web.push.apple.com");
  assert.deepEqual(push.map((call) => call.headers.TTL), [String(2 * 3600)]);

  // Long ago, written the way the database writes a time.
  Object.assign(tables.automations[0], { first_used_at: "2026-12-01T09:00:00.123+00:00", last_used_at: "2026-12-01T09:00:00.123+00:00" });
  assert.equal((await post({ key: made.key })).sent, true);
  const list = await post({ action: "automations", token: b.token });
  assert.deepEqual(list.places, [place]);
  assert.deepEqual(list.automations.map((one) => [one.kind, one.place, one.uses]), [["arrive", place, 2], ["charging", null, 0]]);
  assert.equal(list.automations[0].first_used_at, "2026-12-01T09:00:00.123Z");

  const fresh = await post({ action: "automation_key", token: b.token, id: made.automation.id });
  assert.equal((await post({ key: made.key })).code, "wrong_key");
  assert.equal((await post({ key: fresh.key })).sent, true);
  assert.equal((await post({ action: "automation_remove", token: a.token, id: made.automation.id })).code, "not_found");
  assert.equal((await post({ action: "automation_remove", token: b.token, id: list.automations[1].id })).ok, true);
  assert.equal((await post({ action: "place_remove", token: b.token, place })).automations_removed, 1);
  assert.equal(tables.automations.length, 0);
  for (const call of calls.filter((one) => one.url.hostname === "project.supabase.co")) {
    for (const key of [made.key, fresh.key]) assert.ok(!call.url.href.includes(key) && !String(call.body).includes(key), "keys never go to the database");
  }
});

test("a thought of you works through the REST storage and the picture store", async () => {
  const { calls, files, post, tables } = await running();
  const a = await post({ action: "start", name: "Sam" });
  const b = await post({ action: "join", code: a.invite, name: "Robin" });
  await post({ action: "phone", token: b.token, subscription: newSubscription() });
  const quote = await post({ action: "post", token: a.token, type: "quote", text: "Sam's \"moon\", & 100%\n<b>twice</b>" });
  assert.equal(quote.ok, true, quote.error);
  assert.equal(quote.sent_to_phone, true);

  const id = randomUUID();
  const sent = await post({ action: "post", token: a.token, type: "picture", picture: JPEG, words: "For you", id });
  assert.equal(sent.ok, true, sent.error);
  const path = `${tables.pairs[0].id}/${tables.people[0].id}/${id}.jpg`;
  assert.deepEqual([...files.keys()], [path]);
  assert.deepEqual(files.get(path), jpegBytes());
  assert.equal(sent.post.link, `https://project.supabase.co/storage/v1/object/sign/pictures/${path}?token=3600`);
  // The first try got as far as the picture, and then the connection broke. The second one goes through.
  tables.posts.pop();
  assert.equal((await post({ action: "post", token: a.token, type: "picture", picture: JPEG, words: "For you", id })).sent_to_phone, true);
  assert.equal((await post({ action: "post", token: a.token, type: "picture", picture: JPEG, words: "For you", id })).post.id, id);
  assert.equal(tables.posts.length, 2);

  // Two at the same moment, and the times in the way the database writes them.
  for (const person of tables.people) person.created_at = "2026-12-20T09:00:00+00:00";
  for (const row of tables.posts) row.created_at = "2026-12-25T09:00:00+00:00";
  let home = await post({ action: "home", token: b.token });
  assert.equal(home.posts.unopened.length, 2);
  assert.equal(home.posts.from_me, null);
  assert.match(home.posts.from_partner.at, /Z$/);
  await post({ action: "seen", token: b.token, ids: [id] });
  home = await post({ action: "home", token: b.token });
  assert.deepEqual(home.posts.unopened.map((one) => one.text), ["Sam's \"moon\", & 100%\n<b>twice</b>"]);

  for (let i = 0; i < 18; i++) tables.posts.push({ ...tables.posts[0], id: randomUUID(), created_at: `2026-12-24T09:00:${10 + i}+00:00` });
  tables.posts.push({ ...tables.posts[0], id: randomUUID(), created_at: "2026-12-23T09:00:00+00:00" });
  const first = await post({ action: "kept", token: b.token });
  assert.equal(first.posts.length, 20);
  const second = await post({ action: "kept", token: b.token, after: first.next });
  assert.deepEqual([second.posts.length, second.next], [1, null]);
  assert.equal(new Set([...first.posts, ...second.posts].map((one) => one.id)).size, 21);
  assert.deepEqual((await post({ action: "kept", token: b.token, type: "picture" })).posts.map((one) => one.id), [id]);

  assert.equal((await post({ action: "remove", token: b.token, id })).code, "not_found");
  assert.equal(files.size, 1);
  assert.equal((await post({ action: "remove", token: a.token, id })).ok, true);
  assert.equal(files.size, 0);
  for (const call of calls.filter((one) => one.url.pathname.startsWith("/storage/"))) {
    assert.equal(call.headers.apikey, "sb_secret_test");
    assert.equal(call.headers.Authorization, "Bearer sb_secret_test");
    assert.ok(!call.url.href.includes("sb_secret_test"));
  }
});

test("without the picture store the rest still works, and the log says what is wrong", async (t) => {
  const written = [];
  t.mock.method(console, "error", (...words) => written.push(words.join(" ")));
  const { fetchFn, tables, files } = standIn();
  let broken = false;
  const office = postOfficeFromEnvironment(await settings(), (address, options) =>
    broken && String(address).includes("/storage/") ? Response.json({ statusCode: "403", error: "Unauthorized", message: `no access to ${address}` }, { status: 400 }) : fetchFn(address, options));
  const post = async (body) => (await office(new Request(ADDRESS, { method: "POST", body: JSON.stringify(body) }))).json();
  const a = await post({ action: "start", name: "Sam" });
  const b = await post({ action: "join", code: a.invite, name: "Robin" });
  const { post: sent } = await post({ action: "post", token: a.token, type: "picture", picture: JPEG });
  broken = true;
  const home = await post({ action: "home", token: b.token });
  assert.equal(home.ok, true);
  assert.deepEqual([home.posts.unopened[0].id, home.posts.unopened[0].link], [sent.id, null]);
  assert.equal((await post({ action: "post", token: a.token, type: "picture", picture: JPEG })).code, "office_problem");
  assert.equal(tables.posts.length, 1, "no post without its picture");
  assert.equal((await post({ action: "remove", token: a.token, id: sent.id })).code, "office_problem");
  assert.deepEqual([tables.posts.length, files.size], [1, 1], "it can be removed another time");
  assert.match(written.join("\n"), /picture store answered 400 on POST: Unauthorized/);
  assert.ok(!written.join("\n").includes(sent.id), "the log names no picture");
});

test("an older project with only the service role key works too", async () => {
  const { calls, fetchFn } = standIn();
  const office = postOfficeFromEnvironment(await settings({ SUPABASE_SECRET_KEYS: undefined }), fetchFn);
  assert.equal((await office(new Request(ADDRESS))).status, 200);
  assert.equal(calls[0].headers.apikey, "old-key");
  assert.equal(calls[0].headers.Authorization, "Bearer old-key");
});

test("opening the address says what is missing, and shows no secret", async (t) => {
  t.mock.method(console, "error", () => {});
  const check = async (extra, database = standIn()) => {
    const env = await settings(extra);
    const reply = await postOfficeFromEnvironment(env, database.fetchFn)(new Request(ADDRESS));
    const text = await reply.text();
    for (const secret of ["sb_secret_test", "old-key", env("VAPID_PRIVATE_KEY")?.trim()]) if (secret) assert.ok(!text.includes(secret));
    return { status: reply.status, ...JSON.parse(text) };
  };
  assert.deepEqual((await check({})).checks, { push_keys: "ok", push_contact: "ok", database: "ok", pictures: "ok" });
  for (const wrong of [{ missing: ["bucket"] }, { open: true }]) {
    const reply = await check({}, standIn(wrong));
    assert.equal(reply.status, 503);
    assert.match(reply.checks.pictures, /private bucket.*schema\.sql/);
    assert.equal(reply.checks.database, "ok");
  }
  assert.match((await check({ VAPID_PRIVATE_KEY: undefined })).checks.push_keys, /VAPID_PRIVATE_KEY/);
  assert.match((await check({ VAPID_PRIVATE_KEY: "nonsense" })).checks.push_keys, /not pasted correctly|do not belong/);
  assert.match((await check({ VAPID_SUBJECT: "me" })).checks.push_contact, /https/);
  for (const name of Object.keys(COLUMNS)) {
    const without = await check({}, standIn({ missing: [name] }));
    assert.equal(without.status, 503, name);
    assert.match(without.checks.database, /schema\.sql/);
  }
});

test("a problem in the database is logged without what was in the row", async (t) => {
  const written = [];
  t.mock.method(console, "error", (...words) => written.push(words.join(" ")));
  const fetchFn = async () => Response.json({ code: "22P02", message: "invalid input", details: "Key (token_hash)=(very secret) is wrong" }, { status: 400 });
  const office = postOfficeFromEnvironment(await settings(), fetchFn);
  const reply = await office(new Request(ADDRESS, { method: "POST", body: JSON.stringify({ action: "start", name: "Sam" }) }));
  assert.equal(reply.status, 500);
  assert.match(written.join("\n"), /22P02 invalid input/);
  assert.ok(!written.join("\n").includes("very secret"));
});

test("schema.sql locks every table and can run twice", () => {
  const code = SCHEMA.replace(/--.*$/gm, "");
  assert.deepEqual(Object.keys(COLUMNS), ["pairs", "people", "phones", "notices", "posts", "automations", "uses"]);
  const locks = /revoke all\s+on table ([^;]+?)\s+from anon, authenticated;/.exec(code)[1];
  const grants = /grant select, insert, update, delete\s+on table ([^;]+?)\s+to service_role;/.exec(code)[1];
  for (const name of Object.keys(COLUMNS)) {
    assert.match(code, new RegExp(`alter table public\\.${name}\\s+enable row level security;`));
    assert.ok(locks.includes(`public.${name}`) && grants.includes(`public.${name}`), name);
  }
  assert.ok(!/\b(drop|truncate|devices|events)\b|create policy|to (anon|authenticated|public)\b/i.test(code));
  for (const [statement] of code.matchAll(/create (table|index|unique index)[^(;]*|add column[^;]*/g)) assert.match(statement, /if not exists/);
  const bucket = /insert into storage\.buckets \(id, name, public, file_size_limit, allowed_mime_types\)\s+values \('pictures', 'pictures', false, (\d+), array\['image\/jpeg'\]\)\s+on conflict \(id\) do update\s+set public = false,/.exec(code);
  assert.equal(Number(bucket?.[1]), LIMITS.pictureBytes, "the bucket and the post office have the same limit");
});
