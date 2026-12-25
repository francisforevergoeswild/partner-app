// Makes the key pair that lets the post office send push notifications (VAPID, P-256).
//
//   node tools/make-push-keys.mjs <file for the private key>
//
// The private key goes into that file and is never printed. The public key is printed.
// An existing file is never overwritten: new keys would cut off every phone that is subscribed.

import { existsSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const target = process.argv[2] && resolve(process.argv[2]);
const project = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function stop(text) {
  console.error(text);
  process.exit(1);
}

if (!target) stop("Say where the private key goes: node tools/make-push-keys.mjs <file>");
const inside = relative(project, target);
if (!inside.startsWith("..") && !isAbsolute(inside)) stop("Pick a place outside this project folder. The folder is public.");
if (existsSync(target)) stop("That file already exists. Nothing was changed.");

const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const publicKey = Buffer.from(await crypto.subtle.exportKey("raw", pair.publicKey)).toString("base64url");
const { d: privateKey } = await crypto.subtle.exportKey("jwk", pair.privateKey);

writeFileSync(target, privateKey, { flag: "wx", mode: 0o600 });
console.log("Private key written to the file you gave. Keep it secret.");
console.log("Public key, for config.js and for the secret VAPID_PUBLIC_KEY:");
console.log(publicKey);
