// What several test files share. Not a test itself.

import assert from "node:assert/strict";
import { createECDH, randomBytes } from "node:crypto";
import { createPostOffice } from "../supabase/functions/notice/index.ts";
import { memoryPictures } from "../tools/memory-pictures.mjs";
import { memoryStorage } from "../tools/memory-storage.mjs";

export const ADDRESS = "https://project.example/functions/v1/notice";

// A real JPEG of 8 by 6 points, drawn on a canvas, with nothing hidden in it.
export const JPEG = "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABsSFBcUERsXFhceHBsgKEIrKCUlKFE6PTBCYFVlZF9VXVtqeJmBanGQc1tdhbWGkJ6jq62rZ4C8ybqmx5moq6T/2wBDARweHigjKE4rK06kbl1upKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKT/wAARCAAGAAgDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAABAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCwAlEv/9k=";
export const jpegBytes = () => new Uint8Array(Buffer.from(JPEG, "base64"));
export const base64 = (bytes) => Buffer.from(bytes).toString("base64");

// One of the hidden pieces of a JPEG, for example 0xe1 for the block that can hold a position.
export const piece = (marker, content) => Buffer.concat([Buffer.from([0xff, marker, (content.length + 2) >> 8, (content.length + 2) & 255]), Buffer.from(content)]);
// The same picture with more in it, right behind the start.
export const withPieces = (jpeg, ...pieces) => new Uint8Array(Buffer.concat([jpeg.subarray(0, 2), ...pieces, jpeg.subarray(2)]));

export function newSubscription() {
  const ecdh = createECDH("prime256v1");
  return {
    endpoint: `https://web.push.apple.com/${randomBytes(12).toString("hex")}`,
    keys: { p256dh: ecdh.generateKeys().toString("base64url"), auth: randomBytes(16).toString("base64url") },
  };
}

// A post office with storage in memory, a clock the test can turn, and a push service that only writes down.
export function setUp(storage = memoryStorage()) {
  const pushed = [];
  const clock = { now: Date.parse("2026-12-25T09:00:00Z") };
  const outcomes = new Map(); // push address to what the push service answers
  const pictures = memoryPictures({ now: () => clock.now });
  const office = createPostOffice({
    storage,
    pictures,
    publicKey: "public",
    callerSalt: "salt",
    health: async () => ({ database: "ok" }),
    now: () => clock.now,
    push: async (subscription, payload, waitSeconds) => {
      pushed.push({ endpoint: subscription.endpoint, waitSeconds, ...JSON.parse(payload) });
      return outcomes.get(subscription.endpoint) ?? { outcome: "sent", status: 201, reason: "" };
    },
  });

  async function post(body, headers = {}, address = ADDRESS) {
    const text = typeof body === "string" ? body : JSON.stringify(body);
    const reply = await office(new Request(address, { method: "POST", headers, body: text }));
    return { status: reply.status, headers: reply.headers, ...(await reply.json()) };
  }

  // Two people who are paired, each with a phone that gets notifications.
  async function pair({ first = "Sam", second = "Robin", nicknames = true, phones = true } = {}) {
    const a = await post({ action: "start", name: first });
    assert.equal(a.status, 201, a.error);
    const b = await post({ action: "join", code: a.invite, name: second });
    assert.equal(b.status, 201, b.error);
    if (nicknames) {
      await post({ action: "me", token: a.token, nickname: "Mochi" });
      await post({ action: "me", token: b.token, nickname: "Bean" });
    }
    if (phones) {
      for (const person of [a, b]) {
        person.subscription = newSubscription();
        const saved = await post({ action: "phone", token: person.token, subscription: person.subscription });
        assert.equal(saved.status, 200, saved.error);
      }
    }
    return { a, b };
  }

  const tap = (person, kind, text) => post({ token: person.token, kind, text, source: "tap" });
  const home = (person) => post({ token: person.token, action: "home" });

  return { storage, pictures, pushed, clock, outcomes, office, post, pair, tap, home };
}
