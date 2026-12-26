// A small stand-in for Supabase: its tables, its picture store and a push service, all in memory.
// It understands only what the post office uses. It is not a test of Supabase itself.

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { postOfficeFromEnvironment, toBase64Url } from "../supabase/functions/notice/index.ts";
import { ADDRESS } from "./helpers.mjs";

export const SCHEMA = readFileSync(join(import.meta.dirname, "..", "supabase", "schema.sql"), "utf8");

// The columns of each table, read from schema.sql, so a column that is missing there fails here too.
function columnsOf(schema) {
  const tables = {};
  for (const [, name, inside] of schema.matchAll(/create table if not exists public\.(\w+) \(([\s\S]*?)\n\);/g)) {
    tables[name] = inside.split("\n").map((line) => /^ {2}(\w+) +(uuid|text|jsonb|timestamptz|smallint|integer|boolean)/.exec(line)?.[1]).filter(Boolean);
  }
  for (const [, name, column] of schema.matchAll(/alter table public\.(\w+) add column if not exists (\w+) /g)) tables[name].push(column);
  return tables;
}
export const COLUMNS = columnsOf(SCHEMA);
const UNIQUE = { pairs: [["invite_hash"]], people: [["token_hash"], ["pair_id", "seat"]], phones: [["endpoint_hash"]], automations: [["key_hash"]], posts: [["id"]] };

const FIRST = { posts: { seen: false }, people: { places: [] } }; // what a column holds when nobody says

export function standIn({ missing = [], open = false, push = () => new Response(null, { status: 201 }), around = (work) => work() } = {}) {
  const tables = Object.fromEntries(Object.keys(COLUMNS).filter((name) => !missing.includes(name)).map((name) => [name, []]));
  const calls = [];
  const files = new Map();
  const matches = (row, column, filter) => {
    const [, how, value] = /^(\w+)\.(.*)$/s.exec(filter);
    const own = row[column];
    if (how === "eq") return String(own) === value && own !== null;
    if (how === "neq") return String(own) !== value;
    if (how === "is") return value === "null" ? own === null : String(own) === value;
    if (how === "not") return value === "is.null" ? own !== null : assert.fail(`not understood: ${filter}`);
    if (how === "in") return value.slice(1, -1).split(",").includes(String(own));
    if (own === null || own === undefined) return false;
    if (how === "gt") return Date.parse(own) > Date.parse(value);
    if (how === "gte") return Date.parse(own) >= Date.parse(value);
    if (how === "lt") return Date.parse(own) < Date.parse(value);
    if (how === "lte") return Date.parse(own) <= Date.parse(value);
    return assert.fail(`not understood: ${column}=${filter}`);
  };
  // Supabase Storage: the five calls the post office makes, answered the way its documentation says.
  function store(path, { method, headers, body }) {
    if (path === "/bucket/pictures" && method === "GET") {
      return missing.includes("bucket") ? Response.json({ statusCode: "404", error: "Bucket not found", message: "Bucket not found" }, { status: 400 }) : Response.json({ id: "pictures", name: "pictures", public: open });
    }
    if (path === "/object/pictures" && method === "DELETE") {
      return Response.json(JSON.parse(body).prefixes.filter((name) => files.delete(name)).map((name) => ({ name })));
    }
    if (path === "/object/list/pictures" && method === "POST") {
      const { prefix, limit, offset } = JSON.parse(body);
      const inside = [...files.keys()].filter((name) => name.startsWith(`${prefix}/`)).map((name) => name.slice(prefix.length + 1));
      return Response.json([...new Set(inside.map((name) => name.split("/")[0]))].slice(offset, offset + limit).map((name) => ({ name, id: randomUUID() })));
    }
    if (path === "/object/sign/pictures" && method === "POST") {
      const { expiresIn, paths } = JSON.parse(body);
      return Response.json(paths.map((name) => (files.has(name)
        ? { path: name, signedURL: `/object/sign/pictures/${name}?token=${expiresIn}`, error: null }
        : { path: name, signedURL: null, error: "Either the object does not exist or you do not have access to it" })));
    }
    const name = /^\/object\/pictures\/(.+)$/.exec(path)?.[1];
    assert.ok(name && method === "POST", `not understood: ${method} ${path}`);
    assert.equal(headers["Content-Type"], "image/jpeg");
    assert.equal(headers["x-upsert"], "false");
    if (files.has(name)) return Response.json({ statusCode: "409", error: "Duplicate", message: "The resource already exists" }, { status: 400 });
    files.set(name, new Uint8Array(body));
    return Response.json({ Key: `pictures/${name}`, Id: randomUUID() });
  }

  // "around" can break a call before or after it did its work.
  const fetchFn = (address, options) => around(() => reply(address, options), String(address));

  async function reply(address, options) {
    const url = new URL(address);
    calls.push({ url, ...options });
    if (url.hostname === "web.push.apple.com") return push(url);
    assert.equal(url.origin, "https://project.supabase.co");
    if (url.pathname.startsWith("/storage/v1/")) return store(url.pathname.slice("/storage/v1".length), options);
    const name = url.pathname.replace("/rest/v1/", "");
    const table = tables[name];
    if (!table) return Response.json({ code: "42P01", message: "relation does not exist" }, { status: 404 });
    const { order, limit, select, offset, on_conflict } = Object.fromEntries(url.searchParams);
    const filters = [...url.searchParams].filter(([name]) => !["order", "limit", "select", "offset", "on_conflict"].includes(name));
    const body = options.body && JSON.parse(options.body);
    for (const column of [...filters.map(([column]) => column), ...(select ?? "id").split(","), ...Object.keys(body ?? {}), ...(order ? [order.split(".")[0]] : [])]) {
      assert.ok(COLUMNS[name].includes(column), `${name} has no column ${column}`);
    }
    let rows = table.filter((row) => filters.every(([column, filter]) => matches(row, column, filter)));

    if (options.method === "POST") {
      const known = on_conflict && table.find((row) => row[on_conflict] === body[on_conflict]);
      if (known) {
        assert.match(options.headers.Prefer, /resolution=merge-duplicates/);
        return Response.json([Object.assign(known, body)], { status: 200 });
      }
      const taken = (UNIQUE[name] ?? []).some((columns) =>
        table.some((row) => columns.every((column) => row[column] !== null && row[column] === body[column])))
        // The index automations_once, where an empty place counts as a place.
        || (name === "automations" && table.some((row) => ["person_id", "kind", "place"].every((column) => row[column] === body[column])));
      if (taken) return Response.json({ code: "23505", message: "duplicate key value violates unique constraint" }, { status: 409 });
      // The database answers with its own way of writing a time.
      const row = { ...Object.fromEntries(COLUMNS[name].map((column) => [column, null])), id: randomUUID(), created_at: "2026-12-25T09:00:00+00:00", ...FIRST[name], ...body };
      table.push(row);
      return Response.json([row], { status: 201 });
    }
    if (options.method === "PATCH") for (const row of rows) Object.assign(row, body);
    if (options.method === "DELETE") {
      const lose = (from, gone) => {
        for (let i = tables[from].length - 1; i >= 0; i--) if (gone(tables[from][i])) tables[from].splice(i, 1);
      };
      lose(name, (row) => rows.includes(row));
      if (name === "pairs") lose("people", (row) => rows.some((pair) => pair.id === row.pair_id));
      for (const child of ["phones", "automations", "notices", "posts"]) lose(child, (row) => !tables.people.some((person) => person.id === row.person_id));
    }
    if (order?.startsWith("created_at.desc")) rows = rows.toSorted((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || (order.endsWith("id.desc") && b.id > a.id ? 1 : -1));
    if (order === "created_at.asc") rows = rows.toSorted((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
    if (order === "seat.asc") rows = rows.toSorted((a, b) => a.seat - b.seat);
    if (order === "id.asc") rows = rows.toSorted((a, b) => (a.id < b.id ? -1 : 1));
    if (options.headers.Prefer.includes("return=minimal")) return new Response(null, { status: 204 });
    // Supabase never answers with more than 1000 rows, whatever the limit says.
    return Response.json(rows.slice(Number(offset ?? 0)).slice(0, Math.min(1000, Number(limit ?? 1000))));
  }
  return { tables, calls, files, fetchFn };
}

export async function settings(extra = {}) {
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

export async function running(options) {
  const database = standIn(options);
  const office = postOfficeFromEnvironment(await settings(), database.fetchFn);
  const post = async (body, headers) => {
    const reply = await office(new Request(ADDRESS, { method: "POST", headers, body: JSON.stringify(body) }));
    return { status: reply.status, ...(await reply.json()) };
  };
  return { ...database, office, post };
}
