// Runs the whole thing on this computer: the page and the post office, with storage in memory.
//
//   node tools/local-post-office.mjs [--port 8787] [--private-key <file>]
//
// Without --private-key it makes throwaway push keys that live until you stop it.
// With --private-key it uses that key together with the public key in config.js.
// The page is served under /partner-app/, like a GitHub Pages project address.

import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createPostOffice, pushKeysProblem, sendWebPush } from "../supabase/functions/notice/index.ts";
import { memoryStorage } from "./memory-storage.mjs";

const { values } = parseArgs({ options: { port: { type: "string", default: "8787" }, "private-key": { type: "string" } } });
const port = Number(values.port);
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const base = "/partner-app/";
const officePath = "/functions/v1/notice";
// The page runs on "localhost" and the post office on "127.0.0.1". To a browser these are two
// different places, so the CORS rules are tried for real.
const officeAddress = `http://127.0.0.1:${port}${officePath}`;

async function pushKeys() {
  const subject = "https://example.com";
  if (values["private-key"]) {
    const publicKey = /pushPublicKey:\s*"([^"]+)"/.exec(readFileSync(join(root, "config.js"), "utf8"))?.[1] ?? "";
    return { subject, publicKey, privateKey: readFileSync(values["private-key"], "utf8").trim() };
  }
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  return {
    subject,
    publicKey: Buffer.from(await crypto.subtle.exportKey("raw", pair.publicKey)).toString("base64url"),
    privateKey: (await crypto.subtle.exportKey("jwk", pair.privateKey)).d,
  };
}

const vapid = await pushKeys();
const problem = await pushKeysProblem(vapid);
if (problem) {
  console.error(problem);
  process.exit(1);
}

const office = createPostOffice({
  storage: memoryStorage(),
  publicKey: vapid.publicKey,
  health: async () => ({ push_keys: "ok", push_contact: "ok", database: "ok" }),
  push: (subscription, payload) => sendWebPush({ subscription, payload, vapid }),
});

const FILES = new Set([
  "index.html", "app.js", "sw.js", "style.css", "manifest.webmanifest",
  "icons/icon-192.png", "icons/icon-512.png", "icons/apple-touch-icon.png",
]);
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".webmanifest": "application/manifest+json", ".png": "image/png",
};

async function answerFor(request, body) {
  const url = new URL(request.url, officeAddress);
  if (url.pathname === officePath) {
    const headers = new Headers();
    for (const [name, value] of Object.entries(request.headers)) headers.set(name, String(value));
    const hasBody = request.method !== "GET" && request.method !== "HEAD" && request.method !== "OPTIONS";
    const reply = await office(new Request(url, { method: request.method, headers, body: hasBody ? body : undefined }));
    console.log(new Date().toLocaleTimeString(), request.method, officePath, reply.status);
    return reply;
  }
  if (url.pathname === "/") return new Response(null, { status: 302, headers: { Location: base } });
  const name = url.pathname === base ? "index.html" : url.pathname.slice(base.length);
  if (url.pathname.startsWith(base) && name === "config.js") {
    const text = `window.PARTNER_APP_CONFIG = ${JSON.stringify({ postOffice: officeAddress, pushPublicKey: vapid.publicKey })};\n`;
    return new Response(text, { headers: { "Content-Type": TYPES[".js"], "Cache-Control": "no-store" } });
  }
  if (!url.pathname.startsWith(base) || !FILES.has(name)) return new Response("Not here.", { status: 404 });
  return new Response(await readFile(join(root, name)), { headers: { "Content-Type": TYPES[extname(name)], "Cache-Control": "no-store" } });
}

createServer(async (request, response) => {
  try {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const reply = await answerFor(request, Buffer.concat(chunks));
    response.writeHead(reply.status, Object.fromEntries(reply.headers));
    response.end(Buffer.from(await reply.arrayBuffer()));
  } catch (error) {
    console.error(error);
    response.writeHead(500).end();
  }
}).listen(port, "127.0.0.1", () => {
  console.log(`The page:        http://localhost:${port}${base}`);
  console.log(`The post office: ${officeAddress}`);
  console.log(values["private-key"] ? "Push keys: the pair of config.js" : "Push keys: throwaway, gone when this stops");
  console.log("Stop with Ctrl+C.");
});
