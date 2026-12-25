// The post office.
//
// One Supabase Edge Function. It registers phones, takes in notices, and passes each notice on
// to the other phones in the same room as a Web Push notification.
//
// Everything is in this one file on purpose, so it can be pasted into the function editor of the
// Supabase dashboard as it is. It imports nothing. The same file runs in Node for the tests.
//
// Every call is a POST with a JSON body to the one address of this function:
//   { "action": "register", "room": "...", "label": "...", "subscription": { ... } }
//   { "action": "events" }
//   { "kind": "arrive", "place": "Work" }          (sending a notice is the default action)
// The secret token of a phone goes in the "x-device-token" header or in the body as "token".
// It is refused in the address, because addresses end up in logs.
// A GET answers whether the post office is set up correctly. It never shows a secret.

declare const Deno: any;

type Bytes = Uint8Array;

export interface PushSubscriptionData {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export interface Device {
  id: string;
  room: string;
  label: string;
  token_hash: string;
  subscription: PushSubscriptionData | null;
  endpoint_hash: string | null;
  created_at: string;
}

export interface NoticeEvent {
  id: string;
  device_id: string;
  room: string;
  label: string;
  kind: string;
  place: string | null;
  source: string;
  created_at: string;
  delivery: Delivery | null;
}

export interface Delivery {
  sent: number;
  gone: number;
  failed: number;
  results: { outcome: string; status: number; ms: number; reason: string }[];
}

export interface PostOfficeStorage {
  addDevice(row: Omit<Device, "id">): Promise<Device>;
  updateDevice(id: string, patch: Partial<Device>): Promise<void>;
  findDeviceByTokenHash(hash: string): Promise<Device | null>;
  listRoomDevices(room: string): Promise<Device[]>;
  forgetEndpoint(endpointHash: string): Promise<void>;
  countDevicesSince(since: string, enough: number): Promise<number>;
  addEvent(row: Omit<NoticeEvent, "id">): Promise<NoticeEvent>;
  setDelivery(eventId: string, delivery: Delivery): Promise<void>;
  countEventsSince(deviceId: string, since: string, enough: number): Promise<number>;
  listRoomEvents(room: string, limit: number): Promise<NoticeEvent[]>;
  ping(): Promise<void>;
}

export interface VapidKeys {
  publicKey: string; // base64url, 65 bytes, uncompressed point
  privateKey: string; // base64url, 32 bytes
  subject: string; // "https://..." or "mailto:..."
}

export interface PushResult {
  outcome: "sent" | "gone" | "failed";
  status: number;
  reason: string;
}

export const LIMITS = {
  noticesPerMinute: 10,
  noticesPerDay: 200,
  newDevicesPerHour: 40,
  devicesPerRoom: 6,
  bodyCharacters: 8192,
  roomMin: 6,
  roomMax: 40,
  labelMax: 30,
  placeMax: 40,
  eventsShown: 20,
};

// ---------------------------------------------------------------------------
// Small helpers for bytes
// ---------------------------------------------------------------------------

const encoder = new TextEncoder();

export function toBase64Url(bytes: Bytes): string {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

export function fromBase64Url(text: string): Bytes {
  const plain = atob(text.trim().replaceAll("-", "+").replaceAll("_", "/"));
  const bytes = new Uint8Array(plain.length);
  for (let i = 0; i < plain.length; i++) bytes[i] = plain.charCodeAt(i);
  return bytes;
}

function joinBytes(...parts: Bytes[]): Bytes {
  const joined = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    joined.set(part, at);
    at += part.length;
  }
  return joined;
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

// ---------------------------------------------------------------------------
// Device tokens. A token is 32 random bytes. Only its hash is ever stored.
// ---------------------------------------------------------------------------

const TOKEN_PREFIX = "pa1_";
const TOKEN_SHAPE = /^pa1_[A-Za-z0-9_-]{43}$/;

export function makeToken(): string {
  return TOKEN_PREFIX + toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}

export function hashToken(token: string): Promise<string> {
  return sha256Hex(token);
}

// ---------------------------------------------------------------------------
// Web Push: payload encryption (RFC 8291, with the aes128gcm coding of RFC 8188)
// ---------------------------------------------------------------------------

const RECORD_SIZE = 4096;
// One record holds the 86 byte header, the text, one padding byte and the 16 byte tag.
export const MAX_PAYLOAD_BYTES = RECORD_SIZE - 86 - 1 - 16;

async function hkdf(salt: Bytes, key: Bytes, info: Bytes, length: number): Promise<Bytes> {
  const material = await crypto.subtle.importKey("raw", key as BufferSource, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: salt as BufferSource, info: info as BufferSource },
    material,
    length * 8,
  );
  return new Uint8Array(bits);
}

// `fixed` exists only so the tests can use the known salt and key pair of the RFC example.
export async function encryptPayload(
  payload: Bytes,
  subscriptionKeys: { p256dh: string; auth: string },
  fixed: { salt?: Bytes; senderKeys?: CryptoKeyPair } = {},
): Promise<Bytes> {
  if (payload.length > MAX_PAYLOAD_BYTES) throw new Error("The notification is too long to send.");

  const receiverPublic = fromBase64Url(subscriptionKeys.p256dh);
  const authSecret = fromBase64Url(subscriptionKeys.auth);
  const curve = { name: "ECDH", namedCurve: "P-256" };

  const senderKeys = fixed.senderKeys ??
    (await crypto.subtle.generateKey(curve, true, ["deriveBits"])) as CryptoKeyPair;
  const salt = fixed.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const senderPublic = new Uint8Array(await crypto.subtle.exportKey("raw", senderKeys.publicKey));

  const receiverKey = await crypto.subtle.importKey("raw", receiverPublic as BufferSource, curve, false, []);
  const sharedSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: "ECDH", public: receiverKey }, senderKeys.privateKey, 256),
  );

  const keyInfo = joinBytes(encoder.encode("WebPush: info\0"), receiverPublic, senderPublic);
  const inputKey = await hkdf(authSecret, sharedSecret, keyInfo, 32);
  const contentKey = await hkdf(salt, inputKey, encoder.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, inputKey, encoder.encode("Content-Encoding: nonce\0"), 12);

  const aesKey = await crypto.subtle.importKey("raw", contentKey as BufferSource, "AES-GCM", false, ["encrypt"]);
  // 0x02 marks the last (and only) record.
  const padded = joinBytes(payload, new Uint8Array([2]));
  const encrypted = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce as BufferSource }, aesKey, padded as BufferSource),
  );

  const recordSize = new Uint8Array(4);
  new DataView(recordSize.buffer).setUint32(0, RECORD_SIZE);
  return joinBytes(salt, recordSize, new Uint8Array([senderPublic.length]), senderPublic, encrypted);
}

// ---------------------------------------------------------------------------
// Web Push: saying who we are (VAPID, RFC 8292)
// ---------------------------------------------------------------------------

const ES256 = { name: "ECDSA", namedCurve: "P-256" };
const ES256_SIGN = { name: "ECDSA", hash: "SHA-256" };
const VAPID_LIFETIME_SECONDS = 12 * 60 * 60;

export async function makeVapidToken(audience: string, vapid: VapidKeys, nowSeconds: number): Promise<string> {
  const point = fromBase64Url(vapid.publicKey);
  if (point.length !== 65 || point[0] !== 4) throw new Error("The public push key has the wrong shape.");
  const signingKey = await crypto.subtle.importKey(
    "jwk",
    {
      kty: "EC",
      crv: "P-256",
      x: toBase64Url(point.slice(1, 33)),
      y: toBase64Url(point.slice(33, 65)),
      d: vapid.privateKey.trim(),
    },
    ES256,
    false,
    ["sign"],
  );
  const part = (value: unknown) => toBase64Url(encoder.encode(JSON.stringify(value)));
  const unsigned = part({ typ: "JWT", alg: "ES256" }) + "." +
    part({ aud: audience, exp: nowSeconds + VAPID_LIFETIME_SECONDS, sub: vapid.subject });
  const signature = await crypto.subtle.sign(ES256_SIGN, signingKey, encoder.encode(unsigned));
  return unsigned + "." + toBase64Url(new Uint8Array(signature));
}

// Apple asks senders not to make a new token more often than once per hour, so tokens are reused.
const vapidTokens = new Map<string, { token: string; goodUntil: number }>();

async function reusedVapidToken(audience: string, vapid: VapidKeys, nowSeconds: number): Promise<string> {
  const name = [audience, vapid.subject, vapid.publicKey, vapid.privateKey].join("\n");
  const known = vapidTokens.get(name);
  if (known && known.goodUntil > nowSeconds) return known.token;
  const token = await makeVapidToken(audience, vapid, nowSeconds);
  vapidTokens.set(name, { token, goodUntil: nowSeconds + VAPID_LIFETIME_SECONDS / 2 });
  return token;
}

// Signs something with the private key and checks it with the public key.
export async function pushKeysProblem(vapid: VapidKeys): Promise<string | null> {
  try {
    const token = await makeVapidToken("https://example.com", vapid, 0);
    const [head, claims, signature] = token.split(".");
    const publicKey = await crypto.subtle.importKey(
      "raw",
      fromBase64Url(vapid.publicKey) as BufferSource,
      ES256,
      false,
      ["verify"],
    );
    const good = await crypto.subtle.verify(
      ES256_SIGN,
      publicKey,
      fromBase64Url(signature) as BufferSource,
      encoder.encode(head + "." + claims),
    );
    return good ? null : "VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY do not belong together";
  } catch {
    return "VAPID_PUBLIC_KEY or VAPID_PRIVATE_KEY was not pasted correctly";
  }
}

// ---------------------------------------------------------------------------
// Web Push: sending
// ---------------------------------------------------------------------------

// The post office only ever posts to real push services. Without this list, anybody could register
// a made up "subscription" and make the function call an address of their choice.
const PUSH_SERVICES = [
  "push.apple.com",
  "fcm.googleapis.com",
  "push.services.mozilla.com",
  "notify.windows.com",
];

export function isPushServiceAddress(address: string): boolean {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return false;
  }
  return url.protocol === "https:" && url.port === "" && url.username === "" &&
    PUSH_SERVICES.some((host) => url.hostname === host || url.hostname.endsWith("." + host));
}

export async function sendWebPush(options: {
  subscription: PushSubscriptionData;
  payload: string;
  vapid: VapidKeys;
  ttlSeconds?: number;
  fetchFn?: typeof fetch;
  nowSeconds?: number;
}): Promise<PushResult> {
  const { subscription, payload, vapid, ttlSeconds = 24 * 60 * 60, fetchFn = fetch } = options;
  const nowSeconds = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  try {
    const body = await encryptPayload(encoder.encode(payload), subscription.keys);
    const token = await reusedVapidToken(new URL(subscription.endpoint).origin, vapid, nowSeconds);
    const answer = await fetchFn(subscription.endpoint, {
      method: "POST",
      headers: {
        "Authorization": `vapid t=${token}, k=${vapid.publicKey.trim()}`,
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        "TTL": String(ttlSeconds),
        "Urgency": "high",
      },
      body: body as BodyInit,
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
    });
    const text = (await answer.text()).slice(0, 200);
    if (answer.ok) return { outcome: "sent", status: answer.status, reason: "" };
    // 404 and 410 mean the subscription no longer exists.
    const gone = answer.status === 404 || answer.status === 410;
    return { outcome: gone ? "gone" : "failed", status: answer.status, reason: text };
  } catch (error) {
    const reason = error instanceof Error ? error.name : "unknown error";
    return { outcome: "failed", status: 0, reason };
  }
}

// ---------------------------------------------------------------------------
// The words of a notice
// ---------------------------------------------------------------------------

const KINDS: Record<string, (label: string, place: string | null) => string> = {
  hello: (label) => `${label} says hello`,
  arrive: (label, place) => place ? `${label} arrived at ${place}` : `${label} arrived`,
  leave: (label, place) => place ? `${label} left ${place}` : `${label} left`,
  charging: (label) => `${label} started charging`,
  unplugged: (label) => `${label} stopped charging`,
};

// Words a person is likely to type by hand in Shortcuts.
const KIND_ALIASES: Record<string, string> = { arrived: "arrive", left: "leave", charger: "charging" };

export function noticeText(event: { label: string; kind: string; place: string | null }): string {
  return (KINDS[event.kind] ?? KINDS.hello)(event.label, event.place);
}

// ---------------------------------------------------------------------------
// The request handler
// ---------------------------------------------------------------------------

const ANSWER_HEADERS = {
  // Any page may call. That is safe because nothing works without a device token, and the
  // browser never adds one by itself (no cookies are used).
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, x-device-token",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
  "Cache-Control": "no-store",
};

class Refusal extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function answer(status: number, body: unknown): Response {
  return Response.json(body, { status, headers: ANSWER_HEADERS });
}

function readLine(value: unknown, name: string, max: number, min = 1): string {
  if (typeof value !== "string") throw new Refusal(400, `"${name}" is missing.`);
  // Control characters and text direction overrides have no place in a notification.
  const line = value.replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, " ")
    .replace(/\s+/g, " ").trim();
  const length = [...line].length;
  if (length < min) {
    throw new Refusal(400, min > 1 ? `"${name}" needs at least ${min} characters.` : `"${name}" is empty.`);
  }
  if (length > max) throw new Refusal(400, `"${name}" can have at most ${max} characters.`);
  return line;
}

function readSubscription(value: any, allowed: (address: string) => boolean): PushSubscriptionData {
  const endpoint = value?.endpoint;
  const p256dh = value?.keys?.p256dh;
  const auth = value?.keys?.auth;
  const wrong = new Refusal(400, "The push subscription is not complete. Turn notifications on again.");
  if (typeof endpoint !== "string" || typeof p256dh !== "string" || typeof auth !== "string") throw wrong;
  if (endpoint.length > 2000) throw wrong;
  try {
    const point = fromBase64Url(p256dh);
    if (point.length !== 65 || point[0] !== 4 || fromBase64Url(auth).length !== 16) throw wrong;
  } catch {
    throw wrong;
  }
  if (!allowed(endpoint)) throw new Refusal(400, "This browser uses a push service that is not on the list.");
  return { endpoint, keys: { p256dh, auth } };
}

export interface PostOfficeParts {
  storage: PostOfficeStorage;
  push: (subscription: PushSubscriptionData, payload: string) => Promise<PushResult>;
  publicKey: string;
  health: () => Promise<Record<string, string>>;
  allowedEndpoint?: (address: string) => boolean;
  now?: () => number;
}

export function createPostOffice(parts: PostOfficeParts): (request: Request) => Promise<Response> {
  const { storage, push, publicKey, health } = parts;
  const allowedEndpoint = parts.allowedEndpoint ?? isPushServiceAddress;
  const now = parts.now ?? Date.now;
  const ago = (seconds: number) => new Date(now() - seconds * 1000).toISOString();

  async function whoIsCalling(request: Request, body: any): Promise<Device> {
    const given = request.headers.get("x-device-token") ?? body.token;
    if (typeof given !== "string" || given.trim() === "") {
      throw new Refusal(401, 'The secret token is missing. Send it as "token" in the JSON body.');
    }
    const token = given.trim();
    const device = TOKEN_SHAPE.test(token) ? await storage.findDeviceByTokenHash(await hashToken(token)) : null;
    if (!device) {
      throw new Refusal(401, "The post office does not know this secret token. Copy it again from the app.");
    }
    return device;
  }

  async function register(request: Request, body: any): Promise<Response> {
    const room = readLine(body.room, "room code", LIMITS.roomMax, LIMITS.roomMin).toLowerCase();
    const label = readLine(body.label, "name", LIMITS.labelMax);
    const subscription = readSubscription(body.subscription, allowedEndpoint);
    const endpoint_hash = await sha256Hex(subscription.endpoint);

    // A phone that already has a token keeps it, so its Shortcuts go on working.
    const returning = request.headers.has("x-device-token") || body.token !== undefined;
    const known = returning ? await whoIsCalling(request, body) : null;

    if (!known && await storage.countDevicesSince(ago(3600), LIMITS.newDevicesPerHour) >= LIMITS.newDevicesPerHour) {
      throw new Refusal(429, "Too many new phones in the last hour. Try again later.");
    }
    const others = (await storage.listRoomDevices(room))
      .filter((d) => d.id !== known?.id && d.subscription && d.endpoint_hash !== endpoint_hash);
    if (others.length >= LIMITS.devicesPerRoom) {
      throw new Refusal(403, "This room is full. Pick another room code.");
    }

    // The same browser may not sit in two places at once, or it would get its own notices.
    await storage.forgetEndpoint(endpoint_hash);

    if (known) {
      await storage.updateDevice(known.id, { room, label, subscription, endpoint_hash });
      return answer(200, { ok: true, id: known.id, room, label, others: others.length });
    }
    const token = makeToken();
    const device = await storage.addDevice({
      room,
      label,
      token_hash: await hashToken(token),
      subscription,
      endpoint_hash,
      created_at: new Date(now()).toISOString(),
    });
    return answer(201, { ok: true, id: device.id, token, room, label, others: others.length });
  }

  async function send(request: Request, body: any): Promise<Response> {
    const device = await whoIsCalling(request, body);

    const typed = readLine(body.kind, "kind", 20).toLowerCase();
    const kind = KIND_ALIASES[typed] ?? typed;
    if (!Object.hasOwn(KINDS, kind)) {
      throw new Refusal(400, `"kind" is "${typed}". It has to be one of: ${Object.keys(KINDS).join(", ")}.`);
    }
    const place = body.place === undefined || body.place === null || String(body.place).trim() === ""
      ? null
      : readLine(body.place, "place", LIMITS.placeMax);
    // The app says "tap". Shortcuts does not have to say anything.
    const source = body.source === "tap" ? "tap" : "shortcut";

    if (await storage.countEventsSince(device.id, ago(60), LIMITS.noticesPerMinute) >= LIMITS.noticesPerMinute) {
      throw new Refusal(429, `At most ${LIMITS.noticesPerMinute} notices per minute. Wait a moment.`);
    }
    if (await storage.countEventsSince(device.id, ago(86400), LIMITS.noticesPerDay) >= LIMITS.noticesPerDay) {
      throw new Refusal(429, `At most ${LIMITS.noticesPerDay} notices per day.`);
    }

    const event = await storage.addEvent({
      device_id: device.id,
      room: device.room,
      label: device.label,
      kind,
      place,
      source,
      created_at: new Date(now()).toISOString(),
      delivery: null,
    });
    const text = noticeText(event);
    const payload = JSON.stringify({ id: event.id, text, source, at: event.created_at });

    const targets = (await storage.listRoomDevices(device.room)).filter((d) => d.id !== device.id && d.subscription);
    const results = await Promise.all(targets.map(async (target) => {
      const started = Date.now();
      const result = await push(target.subscription!, payload);
      if (result.outcome === "gone" && target.endpoint_hash) await storage.forgetEndpoint(target.endpoint_hash);
      return { ...result, ms: Date.now() - started };
    }));
    const count = (outcome: string) => results.filter((r) => r.outcome === outcome).length;
    const delivery: Delivery = { sent: count("sent"), gone: count("gone"), failed: count("failed"), results };
    await storage.setDelivery(event.id, delivery);

    return answer(200, { ok: true, text, sent: delivery.sent, gone: delivery.gone, failed: delivery.failed });
  }

  async function events(request: Request, body: any): Promise<Response> {
    const device = await whoIsCalling(request, body);
    const list = await storage.listRoomEvents(device.room, LIMITS.eventsShown);
    const others = (await storage.listRoomDevices(device.room)).filter((d) => d.id !== device.id && d.subscription);
    return answer(200, {
      ok: true,
      room: device.room,
      label: device.label,
      notifications: device.subscription !== null,
      others: others.map((d) => d.label),
      events: list.map((event) => ({
        id: event.id,
        mine: event.device_id === device.id,
        text: noticeText(event),
        source: event.source,
        at: event.created_at,
        delivery: event.delivery,
      })),
    });
  }

  return async function handle(request: Request): Promise<Response> {
    try {
      const url = new URL(request.url);
      if (url.searchParams.has("token") || request.url.includes(TOKEN_PREFIX)) {
        throw new Refusal(400, "Never put the secret token in the address. Send it in the JSON body.");
      }
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: ANSWER_HEADERS });
      if (request.method === "GET") {
        const checks = await health();
        const ok = Object.values(checks).every((check) => check === "ok");
        return answer(ok ? 200 : 503, { ok, post_office: ok ? "open" : "not ready", checks, push_public_key: publicKey });
      }
      if (request.method !== "POST") throw new Refusal(405, "Use POST. In Shortcuts, set Method to POST.");

      const text = await request.text();
      if (text.length > LIMITS.bodyCharacters) throw new Refusal(413, "The message is too long.");
      let body: any;
      try {
        body = JSON.parse(text);
      } catch {
        body = null;
      }
      if (typeof body !== "object" || body === null || Array.isArray(body)) {
        throw new Refusal(400, "The body is not JSON. In Shortcuts, set Request Body to JSON.");
      }
      // Field names typed on a phone often start with a capital letter or end with a space.
      body = Object.fromEntries(Object.entries(body).map(([name, value]) => [name.trim().toLowerCase(), value]));

      const action = body.action ?? "send";
      if (action === "register") return await register(request, body);
      if (action === "events") return await events(request, body);
      if (action === "send") return await send(request, body);
      throw new Refusal(400, '"action" has to be register, send or events.');
    } catch (error) {
      if (error instanceof Refusal) return answer(error.status, { ok: false, error: error.message });
      console.error("post office:", error instanceof Error ? error.message : "unknown error");
      return answer(500, { ok: false, error: "The post office had a problem on its side. Its log says why." });
    }
  };
}

// ---------------------------------------------------------------------------
// Storage in Supabase, over its REST interface
// ---------------------------------------------------------------------------

export function restStorage(options: { url: string; headers: Record<string, string>; fetchFn?: typeof fetch }): PostOfficeStorage {
  const { url, headers, fetchFn = fetch } = options;

  async function call(method: string, table: string, query: Record<string, string>, body?: unknown): Promise<any[]> {
    const address = `${url.replace(/\/+$/, "")}/rest/v1/${table}?${new URLSearchParams(query)}`;
    const reply = await fetchFn(address, {
      method,
      headers: { ...headers, "Content-Type": "application/json", "Prefer": "return=representation" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    const text = await reply.text();
    if (!reply.ok) throw new Error(`database answered ${reply.status} on ${method} ${table}: ${text.slice(0, 300)}`);
    return text ? JSON.parse(text) : [];
  }

  return {
    async addDevice(row) {
      return (await call("POST", "devices", {}, row))[0];
    },
    async updateDevice(id, patch) {
      await call("PATCH", "devices", { id: `eq.${id}` }, patch);
    },
    async findDeviceByTokenHash(hash) {
      return (await call("GET", "devices", { token_hash: `eq.${hash}`, limit: "1" }))[0] ?? null;
    },
    listRoomDevices(room) {
      return call("GET", "devices", { room: `eq.${room}`, order: "created_at.asc" });
    },
    async forgetEndpoint(endpointHash) {
      await call("PATCH", "devices", { endpoint_hash: `eq.${endpointHash}` }, { subscription: null, endpoint_hash: null });
    },
    async countDevicesSince(since, enough) {
      return (await call("GET", "devices", { select: "id", created_at: `gte.${since}`, limit: String(enough) })).length;
    },
    async addEvent(row) {
      return (await call("POST", "events", {}, row))[0];
    },
    async setDelivery(eventId, delivery) {
      await call("PATCH", "events", { id: `eq.${eventId}` }, { delivery });
    },
    async countEventsSince(deviceId, since, enough) {
      const query = { select: "id", device_id: `eq.${deviceId}`, created_at: `gte.${since}`, limit: String(enough) };
      return (await call("GET", "events", query)).length;
    },
    listRoomEvents(room, limit) {
      return call("GET", "events", { room: `eq.${room}`, order: "created_at.desc", limit: String(limit) });
    },
    async ping() {
      await call("GET", "devices", { select: "id", limit: "1" });
      await call("GET", "events", { select: "id", limit: "1" });
    },
  };
}

// Supabase gives every function its own keys. The new kind ("secret keys") goes only in the
// "apikey" header. The old service_role key is a fallback for older projects.
export function databaseHeaders(env: (name: string) => string | undefined): Record<string, string> | null {
  try {
    const keys = JSON.parse(env("SUPABASE_SECRET_KEYS") ?? "{}");
    const key = keys.default ?? Object.values(keys)[0];
    if (typeof key === "string" && key) return { apikey: key };
  } catch {
    // Not the expected JSON. The fallback below still applies.
  }
  const old = env("SUPABASE_SERVICE_ROLE_KEY");
  return old ? { apikey: old, Authorization: `Bearer ${old}` } : null;
}

export function postOfficeFromEnvironment(
  env: (name: string) => string | undefined,
  fetchFn: typeof fetch = fetch,
): (request: Request) => Promise<Response> {
  const vapid: VapidKeys = {
    publicKey: (env("VAPID_PUBLIC_KEY") ?? "").trim(),
    privateKey: (env("VAPID_PRIVATE_KEY") ?? "").trim(),
    subject: (env("VAPID_SUBJECT") ?? "").trim(),
  };
  const storage = restStorage({ url: env("SUPABASE_URL") ?? "", headers: databaseHeaders(env) ?? {}, fetchFn });

  return createPostOffice({
    storage,
    publicKey: vapid.publicKey,
    push: (subscription, payload) => sendWebPush({ subscription, payload, vapid, fetchFn }),
    async health() {
      const missing = ["VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY"].filter((name) => !env(name));
      let database = "ok";
      try {
        await storage.ping();
      } catch (error) {
        console.error("post office:", error instanceof Error ? error.message : "unknown error");
        database = "cannot read the tables. Did schema.sql run?";
      }
      return {
        push_keys: missing.length ? `missing: ${missing.join(", ")}` : await pushKeysProblem(vapid) ?? "ok",
        push_contact: /^(https:\/\/|mailto:)\S+\.\S+$/.test(vapid.subject)
          ? "ok"
          : "VAPID_SUBJECT has to start with https:// or mailto:",
        database,
      };
    },
  });
}

// On Supabase this starts the function. In Node there is no Deno, so the tests can import the file.
// The settings are read on every call, so a secret that was corrected is used right away.
if (typeof Deno !== "undefined" && typeof Deno.serve === "function") {
  Deno.serve((request: Request) => postOfficeFromEnvironment((name) => Deno.env.get(name))(request));
}
