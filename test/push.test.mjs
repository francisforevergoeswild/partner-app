// The Web Push sender: encryption, the VAPID token, and what goes over the wire.
// Where possible the check is done with node:crypto, which shares no code with the sender.

import test from "node:test";
import assert from "node:assert/strict";
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from "node:crypto";
import {
  encryptPayload, fromBase64Url, isPushServiceAddress, makeVapidToken, MAX_PAYLOAD_BYTES,
  pushKeysProblem, sendWebPush, toBase64Url,
} from "../supabase/functions/notice/index.ts";

const RFC = {
  plaintext: "V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24",
  asPublic: "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
  asPrivate: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  uaPublic: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  uaPrivate: "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94",
  salt: "DGv6ra1nlYgDCS1FRnbzlw",
  auth: "BTBZMqHH6r4Tts7J_aSIgg",
  message:
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml" +
    "mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT" +
    "pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};

async function keyPair(name, publicText, privateText, use) {
  const point = fromBase64Url(publicText);
  const algorithm = { name, namedCurve: "P-256" };
  const jwk = { kty: "EC", crv: "P-256", x: toBase64Url(point.slice(1, 33)), y: toBase64Url(point.slice(33)), d: privateText };
  return {
    publicKey: await crypto.subtle.importKey("raw", point, algorithm, true, use === "sign" ? ["verify"] : []),
    privateKey: await crypto.subtle.importKey("jwk", jwk, algorithm, true, [use]),
  };
}

// What a phone does with a push message, written with node:crypto only.
function decryptAsPhone(message, privateKey, publicKey, auth) {
  const body = Buffer.from(message);
  const salt = body.subarray(0, 16);
  assert.equal(body.readUInt32BE(16), 4096);
  const senderPublic = body.subarray(21, 21 + body[20]);
  const sealed = body.subarray(21 + body[20]);
  const ecdh = createECDH("prime256v1");
  ecdh.setPrivateKey(privateKey);
  const info = Buffer.concat([Buffer.from("WebPush: info\0"), publicKey, senderPublic]);
  const ikm = Buffer.from(hkdfSync("sha256", ecdh.computeSecret(senderPublic), auth, info, 32));
  const key = Buffer.from(hkdfSync("sha256", ikm, salt, "Content-Encoding: aes128gcm\0", 16));
  const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, "Content-Encoding: nonce\0", 12));
  const decipher = createDecipheriv("aes-128-gcm", key, nonce);
  decipher.setAuthTag(sealed.subarray(-16));
  const padded = Buffer.concat([decipher.update(sealed.subarray(0, -16)), decipher.final()]);
  assert.equal(padded.at(-1), 2);
  return padded.subarray(0, -1).toString("utf8");
}

function newPhone(endpoint = "https://web.push.apple.com/abc") {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const auth = randomBytes(16);
  return {
    subscription: { endpoint, keys: { p256dh: ecdh.getPublicKey().toString("base64url"), auth: auth.toString("base64url") } },
    open: (message) => decryptAsPhone(message, ecdh.getPrivateKey(), ecdh.getPublicKey(), auth),
  };
}

async function newVapid() {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  return {
    vapid: {
      publicKey: toBase64Url(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey))),
      privateKey: jwk.d,
      subject: "https://example.com/app/",
    },
    publicJwk: { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y },
  };
}

function checkSignature(token, publicJwk) {
  const [head, claims, signature] = token.split(".");
  return verify("sha256", Buffer.from(`${head}.${claims}`),
    { key: createPublicKey({ key: publicJwk, format: "jwk" }), dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url"));
}
const decode = (part) => JSON.parse(Buffer.from(part, "base64url"));

test("RFC 8291 Appendix A: the encrypted message matches byte for byte", async () => {
  const senderKeys = await keyPair("ECDH", RFC.asPublic, RFC.asPrivate, "deriveBits");
  const message = await encryptPayload(fromBase64Url(RFC.plaintext), { p256dh: RFC.uaPublic, auth: RFC.auth },
    { salt: fromBase64Url(RFC.salt), senderKeys });
  assert.equal(toBase64Url(message), RFC.message);
});

test("RFC 8291 Appendix A: the phone side used in these tests opens the RFC message", () => {
  const text = decryptAsPhone(fromBase64Url(RFC.message), Buffer.from(RFC.uaPrivate, "base64url"),
    Buffer.from(RFC.uaPublic, "base64url"), Buffer.from(RFC.auth, "base64url"));
  assert.equal(text, "When I grow up, I want to be a watermelon");
});

test("a fresh message opens on the phone, and two messages never look the same", async () => {
  const phone = newPhone();
  const text = "Phone A arrived at Café 猫";
  const first = await encryptPayload(new TextEncoder().encode(text), phone.subscription.keys);
  const second = await encryptPayload(new TextEncoder().encode(text), phone.subscription.keys);
  assert.equal(phone.open(first), text);
  assert.equal(phone.open(second), text);
  assert.notDeepEqual(first, second);
});

test("the longest message fits into 4096 bytes and a longer one is refused", async () => {
  const phone = newPhone();
  const longest = await encryptPayload(new Uint8Array(MAX_PAYLOAD_BYTES).fill(65), phone.subscription.keys);
  assert.equal(longest.length, 4096);
  assert.equal(phone.open(longest).length, MAX_PAYLOAD_BYTES);
  await assert.rejects(encryptPayload(new Uint8Array(MAX_PAYLOAD_BYTES + 1), phone.subscription.keys), /too long/);
});

test("the VAPID token is signed with the private key and carries the right claims", async () => {
  const { vapid, publicJwk } = await newVapid();
  const token = await makeVapidToken("https://web.push.apple.com", vapid, 1_800_000_000);
  assert.ok(checkSignature(token, publicJwk));
  assert.deepEqual(decode(token.split(".")[0]), { typ: "JWT", alg: "ES256" });
  assert.deepEqual(decode(token.split(".")[1]), { aud: "https://web.push.apple.com", exp: 1_800_043_200, sub: "https://example.com/app/" });

  const other = await newVapid();
  assert.equal(checkSignature(token, other.publicJwk), false);
});

test("a wrong pair of push keys is noticed", async () => {
  const one = (await newVapid()).vapid;
  const two = (await newVapid()).vapid;
  assert.equal(await pushKeysProblem(one), null);
  assert.ok(await pushKeysProblem({ ...one, privateKey: two.privateKey }));
  assert.ok(await pushKeysProblem({ ...one, privateKey: "" }));
  assert.ok(await pushKeysProblem({ ...one, publicKey: one.publicKey.slice(5) }));
});

test("a push goes out with the headers Apple asks for, and the token is reused", async () => {
  const { vapid, publicJwk } = await newVapid();
  const phone = newPhone();
  const calls = [];
  const fetchFn = async (address, options) => (calls.push({ address, ...options }), new Response(null, { status: 201 }));
  const send = (nowSeconds) => sendWebPush({ subscription: phone.subscription, payload: '{"text":"hi"}', vapid, fetchFn, nowSeconds });

  assert.deepEqual(await send(1000), { outcome: "sent", status: 201, reason: "" });
  await send(1000 + 3600);
  await send(1000 + 7 * 3600);

  const [first, second, third] = calls;
  assert.equal(first.address, phone.subscription.endpoint);
  assert.equal(first.method, "POST");
  assert.equal(first.redirect, "manual");
  assert.equal(first.headers["Content-Encoding"], "aes128gcm");
  assert.ok(Number(first.headers.TTL) > 0);
  assert.equal(first.headers.Urgency, "high");
  assert.equal(phone.open(first.body), '{"text":"hi"}');

  const [, token, key] = /^vapid t=([^,]+), k=(.+)$/.exec(first.headers.Authorization);
  assert.equal(key, vapid.publicKey);
  assert.ok(checkSignature(token, publicJwk));
  assert.equal(decode(token.split(".")[1]).aud, "https://web.push.apple.com");
  assert.equal(second.headers.Authorization, first.headers.Authorization);
  assert.notEqual(third.headers.Authorization, first.headers.Authorization);
});

test("the answers of a push service are told apart", async () => {
  const { vapid } = await newVapid();
  const { subscription } = newPhone();
  const ask = (fetchFn) => sendWebPush({ subscription, payload: "x", vapid, fetchFn });
  assert.equal((await ask(async () => new Response("", { status: 410 }))).outcome, "gone");
  assert.equal((await ask(async () => new Response("", { status: 404 }))).outcome, "gone");
  assert.deepEqual(await ask(async () => new Response('{"reason":"BadJwtToken"}', { status: 403 })),
    { outcome: "failed", status: 403, reason: '{"reason":"BadJwtToken"}' });
  assert.equal((await ask(async () => { throw new TypeError("no network"); })).outcome, "failed");
});

test("only addresses of real push services are accepted", () => {
  for (const good of ["https://web.push.apple.com/x", "https://fcm.googleapis.com/fcm/send/x", "https://updates.push.services.mozilla.com/wpush/v2/x"]) {
    assert.equal(isPushServiceAddress(good), true, good);
  }
  for (const bad of ["http://web.push.apple.com/x", "https://push.apple.com.evil.example/x", "https://evilpush.apple.com.example/", "https://notpush.apple.com/x",
    "https://web.push.apple.com:8443/x", "https://user@web.push.apple.com/x", "https://127.0.0.1/", "https://localhost/", "nonsense"]) {
    assert.equal(isPushServiceAddress(bad), false, bad);
  }
});
