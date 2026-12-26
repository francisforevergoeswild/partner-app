// Runs the whole thing on this computer: the page and the post office, with storage in memory.
//
//   node tools/local-post-office.mjs [--port 8787] [--private-key <file>]
//
// Without --private-key it makes throwaway push keys that live until you stop it.
// With --private-key it uses that key together with the public key in config.js.
// The page is served under /partner-app/, like a GitHub Pages project address.
// Two tabs can be two people: open the page once as it is, and once with ?as=b at the end.

import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createPostOffice, pushKeysProblem, sendWebPush } from "../supabase/functions/notice/index.ts";
import { memoryPictures } from "./memory-pictures.mjs";
import { memoryStorage } from "./memory-storage.mjs";

const { values } = parseArgs({ options: { port: { type: "string", default: "8787" }, "private-key": { type: "string" } } });
const port = Number(values.port);
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const base = "/partner-app/";
const officePath = "/functions/v1/notice";
// The page runs on "localhost" and the post office on "127.0.0.1". To a browser these are two
// different places, so the CORS rules are tried for real.
const officeAddress = `http://127.0.0.1:${port}${officePath}`;
const picturesPath = "/pictures/";
const pictures = memoryPictures({ address: `http://127.0.0.1:${port}/pictures` });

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
  pictures,
  publicKey: vapid.publicKey,
  callerSalt: randomBytes(16).toString("hex"),
  health: async () => ({ push_keys: "ok", push_contact: "ok", database: "ok", pictures: "ok" }),
  push: async (subscription, payload, ttlSeconds) => {
    const result = await sendWebPush({ subscription, payload, vapid, ttlSeconds });
    console.log(new Date().toLocaleTimeString(), "push", result.outcome, result.status, result.reason);
    return result;
  },
});

// Only the files of the app itself, not the tools or the tests.
const FILES = /^(index\.html|style\.css|sw\.js|manifest\.webmanifest|icons\/[a-z0-9-]+\.png|js\/(screens\/)?[a-z-]+\.js)$/;
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".webmanifest": "application/manifest+json", ".png": "image/png",
};

async function answerFor(request, body) {
  const url = new URL(request.url, officeAddress);
  if (url.pathname === officePath) {
    const headers = new Headers();
    for (const [name, value] of Object.entries(request.headers)) headers.set(name, String(value));
    headers.set("x-forwarded-for", request.socket.remoteAddress ?? "");
    const hasBody = request.method !== "GET" && request.method !== "HEAD" && request.method !== "OPTIONS";
    const reply = await office(new Request(url, { method: request.method, headers, body: hasBody ? body : undefined }));
    console.log(new Date().toLocaleTimeString(), request.method, officePath, reply.status);
    return reply;
  }
  if (url.pathname.startsWith(picturesPath)) {
    const picture = pictures.open(url.pathname);
    if (!picture) return new Response("This link does not work any more.", { status: 400 });
    return new Response(picture, { headers: { "Content-Type": "image/jpeg", "Cache-Control": "max-age=3600" } });
  }
  if (url.pathname === "/") return new Response(null, { status: 302, headers: { Location: base } });
  const name = url.pathname === base ? "index.html" : url.pathname.slice(base.length);
  if (url.pathname.startsWith(base) && name === "config.js") {
    const text = `window.PARTNER_APP_CONFIG = ${JSON.stringify({ postOffice: officeAddress, pushPublicKey: vapid.publicKey })};\n`;
    return new Response(text, { headers: { "Content-Type": TYPES[".js"], "Cache-Control": "no-store" } });
  }
  const file = url.pathname.startsWith(base) && FILES.test(name) && await readFile(join(root, name)).catch(() => null);
  if (!file) return new Response("Not here.", { status: 404 });
  return new Response(file, { headers: { "Content-Type": TYPES[extname(name)], "Cache-Control": "no-store" } });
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
  console.log(`The first person:  http://localhost:${port}${base}`);
  console.log(`The second person: http://localhost:${port}${base}?as=b`);
  console.log(`The post office:   ${officeAddress}`);
  console.log(values["private-key"] ? "Push keys: the pair of config.js" : "Push keys: throwaway, gone when this stops");
  console.log("Stop with Ctrl+C.");
});
