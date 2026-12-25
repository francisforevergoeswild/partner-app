// The whole post office as it is started on Supabase, against a small stand-in for the database.
// The stand-in understands only what the post office uses. It is not a test of Supabase itself.

import test from "node:test";
import assert from "node:assert/strict";
import { createECDH, randomBytes, randomUUID } from "node:crypto";
import { postOfficeFromEnvironment, toBase64Url } from "../supabase/functions/notice/index.ts";

const ADDRESS = "https://project.example/functions/v1/notice";

function standIn({ tables = { devices: [], events: [] } } = {}) {
  const calls = [];
  async function fetchFn(address, options) {
    const url = new URL(address);
    calls.push({ url, ...options });
    if (url.hostname === "web.push.apple.com") return new Response(null, { status: 201 });
    assert.equal(url.origin, "https://project.supabase.co");
    const name = url.pathname.replace("/rest/v1/", "");
    if (!tables[name]) return Response.json({ message: "relation does not exist" }, { status: 404 });
    if (options.method === "POST") {
      const row = { id: randomUUID(), ...JSON.parse(options.body) };
      tables[name].push(row);
      return Response.json([row], { status: 201 });
    }
    let rows = tables[name];
    for (const [key, value] of url.searchParams) {
      if (value.startsWith("eq.")) rows = rows.filter((row) => row[key] === value.slice(3));
      else if (value.startsWith("gte.")) rows = rows.filter((row) => row[key] >= value.slice(4));
      else assert.ok(["order", "limit", "select"].includes(key), `not understood: ${key}=${value}`);
    }
    if (options.method === "PATCH") for (const row of rows) Object.assign(row, JSON.parse(options.body));
    if (url.searchParams.get("order") === "created_at.desc") rows = rows.toReversed();
    return Response.json(rows.slice(0, Number(url.searchParams.get("limit") ?? 1000)));
  }
  return { tables, calls, fetchFn };
}

async function settings(extra = {}) {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const all = {
    SUPABASE_URL: "https://project.supabase.co",
    SUPABASE_SECRET_KEYS: JSON.stringify({ default: "sb_secret_test" }),
    SUPABASE_SERVICE_ROLE_KEY: "old-key",
    VAPID_PUBLIC_KEY: toBase64Url(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey))),
    VAPID_PRIVATE_KEY: `${(await crypto.subtle.exportKey("jwk", pair.privateKey)).d}\n`,
    VAPID_SUBJECT: "https://example.com/app/",
    ...extra,
  };
  return (name) => all[name];
}

function newSubscription() {
  const ecdh = createECDH("prime256v1");
  return {
    endpoint: `https://web.push.apple.com/${randomBytes(12).toString("hex")}`,
    keys: { p256dh: ecdh.generateKeys().toString("base64url"), auth: randomBytes(16).toString("base64url") },
  };
}

test("register, send and list work through the REST storage", async () => {
  const { calls, fetchFn, tables } = standIn();
  const office = postOfficeFromEnvironment(await settings(), fetchFn);
  const post = async (body) => (await office(new Request(ADDRESS, { method: "POST", body: JSON.stringify(body) }))).json();

  const room = "Blue & Moon, 100%";
  const a = await post({ action: "register", room, label: "Phone A", subscription: newSubscription() });
  const b = await post({ action: "register", room, label: "Phone B", subscription: newSubscription() });
  const sent = await post({ token: a.token, kind: "arrive", place: "Work" });
  assert.equal(sent.sent, 1);
  const list = await post({ action: "events", token: b.token });
  assert.equal(list.events[0].text, "Phone A arrived at Work");
  assert.equal(list.events[0].delivery.sent, 1);
  assert.equal(tables.events[0].room, "blue & moon, 100%");

  const push = calls.filter((c) => c.url.hostname === "web.push.apple.com");
  assert.equal(push.length, 1);
  assert.match(push[0].headers.Authorization, /^vapid t=/);
  assert.equal(push[0].headers.apikey, undefined, "the database key never goes to a push service");
  for (const call of calls.filter((c) => c.url.hostname === "project.supabase.co")) {
    assert.equal(call.headers.apikey, "sb_secret_test");
    assert.equal(call.headers.Authorization, undefined);
    assert.ok(!call.url.href.includes(a.token) && !String(call.body).includes(a.token), "a token never goes to the database");
  }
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
  assert.deepEqual((await check({})).checks, { push_keys: "ok", push_contact: "ok", database: "ok" });
  assert.match((await check({ VAPID_PRIVATE_KEY: undefined })).checks.push_keys, /VAPID_PRIVATE_KEY/);
  assert.match((await check({ VAPID_PRIVATE_KEY: "nonsense" })).checks.push_keys, /not pasted correctly|do not belong/);
  assert.match((await check({ VAPID_SUBJECT: "me" })).checks.push_contact, /https/);
  const noTables = await check({}, standIn({ tables: {} }));
  assert.equal(noTables.status, 503);
  assert.match(noTables.checks.database, /schema\.sql/);
});
