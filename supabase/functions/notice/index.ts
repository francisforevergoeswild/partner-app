// The post office.
//
// One Supabase Edge Function in the middle of two phones. It pairs two people with a code, takes in
// notices, and passes each notice on to the other person as a Web Push notification. It also keeps
// what they send each other as a "thought of you": a quote, a song or a picture.
//
// Everything is in this one file on purpose, so it can be pasted into the function editor of the
// Supabase dashboard as it is. It imports nothing. The same file runs in Node for the tests.
//
// Every call is a POST with a JSON body to the one address of this function:
//   { "action": "start", "name": "..." }                       a new pair, answers with a token and an invite code
//   { "action": "join", "code": "ABCD-EFGH", "name": "..." }   the second person, answers with a token
//   { "action": "invite" }                                     a fresh invite code
//   { "action": "me", "nickname": "Mochi" }                    also "name", "cat", "paused"
//   { "action": "phone", "subscription": { ... } }             where to send notifications, null when it cannot
//   { "action": "home" }                                       everything the home screen shows
//   { "kind": "say", "text": "is going home now", "source": "tap" }     a notice, the default action
//   { "action": "post", "type": "quote", "text": "...", "from": "..." }    a thought of you. "from" can be left out
//   { "action": "post", "type": "song", "title": "...", "artist": "...", "link": "https://...", "words": "..." }
//   { "action": "post", "type": "picture", "picture": "<a JPEG in base64>", "words": "..." }
//       An "id" made by the app can go along. The same post sent twice is then still one post.
//   { "action": "kept", "type": "song", "after": "..." }       what the pair kept, newest first. Both can be left out
//   { "action": "kept", "id": "..." }                          only this one, with a fresh link to its picture
//   { "action": "seen", "ids": ["..."] }                       I opened these. The one who sent them is never told
//   { "action": "remove", "id": "..." }                        takes back one of my own notices or posts
//   { "action": "place_add", "place": "Home" }                 a name for a place, "place_remove" takes it away again
//   { "action": "automation_add", "kind": "arrive", "place": "Home" }   answers once with a key for a Shortcut
//   { "action": "automations" }                                my places and my automations, never their keys
//   { "action": "automation_key", "id": "..." }                a fresh key, the old one stops working
//   { "action": "automation_remove", "id": "..." }
//   { "action": "leave" }                                      deletes me and everything I ever sent, for good
//   { "key": "..." }                                           what a Shortcut sends: the one notice of that key
// The secret token of a person goes in the "x-person-token" header or in the body as "token".
// A Shortcut never holds that token. It holds the key of one automation, which can send that one
// notice and read nothing. Both are refused in the address, because addresses end up in logs.
// A GET answers whether the post office is set up correctly. It never shows a secret.
//
// Errors come as { ok: false, code, error }. The code is for the app, the sentence is for a person.

declare const Deno: any;
declare const EdgeRuntime: any;

type Bytes = Uint8Array;

export interface PushSubscriptionData {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export interface Pair {
  id: string;
  created_at: string;
  invite_hash: string | null;
  invite_expires_at: string | null;
  completed_at: string | null; // when the first code was used. Empty means nobody ever joined
}

export interface Person {
  id: string;
  pair_id: string;
  seat: number;
  name: string;
  partner_nickname: string | null;
  token_hash: string;
  cat: Record<string, unknown> | null;
  paused_at: string | null;
  places: string[]; // names only, never a position
  created_at: string;
  leaving_at: string | null; // set while everything of this person is being deleted
  partner_left_at: string | null; // when the person on the other side left
}

// One thing a person's phone says by itself, with a key of its own.
export interface Automation {
  id: string;
  person_id: string;
  kind: string;
  place: string | null;
  key_hash: string;
  created_at: string;
  first_used_at: string | null; // the first notice that came in with this key
  last_used_at: string | null;
  uses: number;
}

export interface Phone {
  id: string;
  person_id: string;
  subscription: PushSubscriptionData;
  endpoint_hash: string;
  created_at: string;
  last_ok_at: string | null;
  dead_at: string | null;
}

export interface Notice {
  id: string;
  pair_id: string;
  person_id: string;
  kind: string;
  place: string | null;
  text: string | null;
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

export interface Post {
  id: string;
  pair_id: string;
  person_id: string; // who sent it
  type: string;
  body: Record<string, unknown>; // the fields of its type, see POST_TYPES
  created_at: string;
  seen: boolean; // the other one opened it. Only the other one ever learns that, and nobody learns when.
}

export interface PostFilter {
  pair_id: string; // never without a pair, so nobody can reach into another one
  by?: string; // only what this person sent
  type?: string;
  unopened?: boolean;
  since?: string; // nothing older than this
  before?: { at: string; id: string }; // everything older than this post, for the next page
  limit: number;
}

// Everything older than these times goes.
export interface Ends {
  notices: string; // when it was sent
  phones: string; // when it was last known to be dead
  codes: string; // when the invite code ran out
  waiting: string; // the same, for a pair nobody ever joined
  uses: string; // when it was counted
}

export interface PostOfficeStorage {
  addPair(row: Omit<Pair, "id">): Promise<Pair>;
  updatePair(id: string, patch: Partial<Pair>): Promise<void>;
  // Takes its people, phones, notices, posts and automations along. Only one caller ever gets true.
  deletePair(id: string): Promise<boolean>;
  findInvite(inviteHash: string): Promise<Pair | null>;
  // Uses the invite code up. Only one caller ever gets the pair back, also when two ask at once.
  claimInvite(inviteHash: string, now: string): Promise<Pair | null>;

  addPerson(row: Omit<Person, "id">): Promise<Person | null>; // null when that seat is taken
  updatePerson(id: string, patch: Partial<Person>): Promise<void>;
  findPersonByTokenHash(hash: string): Promise<Person | null>;
  findPerson(id: string): Promise<Person | null>;
  listPeople(pairId: string): Promise<Person[]>;
  // Takes the phones, notices, posts and automations of this person along, all in one step. Only one caller ever gets true.
  removePerson(id: string): Promise<boolean>;
  listLeaving(before: string, limit: number): Promise<Person[]>; // who started to leave and is still here

  findPhoneByEndpoint(endpointHash: string): Promise<Phone | null>;
  // One phone per person: replaces the others of that person, and takes the address from anybody else.
  savePhone(row: Omit<Phone, "id">): Promise<void>;
  updatePhone(id: string, patch: Partial<Phone>): Promise<void>;
  listPhones(personIds: string[]): Promise<Phone[]>;

  addNotice(row: Omit<Notice, "id">): Promise<Notice>;
  setDelivery(noticeId: string, delivery: Delivery): Promise<void>;
  listNotices(personId: string, since: string, limit: number): Promise<Notice[]>;
  removeNotice(id: string, personId: string): Promise<boolean>;

  addPost(row: Post): Promise<Post | null>; // null when that id is taken
  findPost(id: string): Promise<Post | null>;
  listPosts(filter: PostFilter): Promise<Post[]>; // newest first
  hasPictures(most: number, pairId?: string): Promise<boolean>; // are there this many, in one pair or in all of them?
  markPostsSeen(ids: string[], pairId: string, readerId: string): Promise<void>; // never the reader's own
  removePost(id: string, personId: string): Promise<boolean>;

  addAutomation(row: Omit<Automation, "id">): Promise<Automation | null>; // null when this person has the same one
  listAutomations(personId: string): Promise<Automation[]>; // oldest first
  findAutomationByKeyHash(keyHash: string): Promise<Automation | null>;
  updateAutomation(id: string, personId: string, patch: Partial<Automation>): Promise<Automation | null>;
  // Writes a use down, but only if nobody wrote one since "known" was read. So of two calls at the same
  // moment exactly one gets true.
  claimAutomation(known: Automation, patch: Partial<Automation>): Promise<boolean>;
  removeAutomation(id: string, personId: string): Promise<boolean>;
  removeAutomationsOfPlace(personId: string, place: string): Promise<number>;

  // What the limits count. One row for each time, told apart by the hash.
  addUse(row: { who: string; created_at: string }): Promise<string>; // answers with its id
  listUses(who: string, since: string, limit: number): Promise<string[]>; // only the times
  removeUse(id: string): Promise<void>;
  forgetUses(who: string[]): Promise<void>;

  forgetOld(ends: Ends): Promise<void>;

  ping(): Promise<void>;
}

// Where the pictures are. Nobody gets one without a link from here, and a link runs out.
export interface PictureStore {
  put(path: string, picture: Bytes): Promise<void>; // never writes over a picture that is there
  links(paths: string[], seconds: number): Promise<Record<string, string>>; // a missing picture has no link
  list(folder: string, limit: number): Promise<string[]>; // whole paths
  remove(paths: string[]): Promise<void>; // fine when they are gone already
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
  noticesPerMinute: 20,
  noticesPerDay: 300,
  newPairsPerHour: 100, // of everybody together
  newPairsPerHourFromOnePlace: 10, // one place is one internet address, so often one home
  newPairsPerDayFromOnePlace: 30,
  wrongCodesPerHour: 10,
  wrongKeysPerHour: 10,
  callsPerMinuteFromOnePlace: 300,
  automations: 30, // of one person
  places: 15, // of one person
  sameNoticeSeconds: 120, // Shortcuts can fire twice for one arrival
  inviteHours: 48,
  bodyCharacters: 8192,
  bodyBytes: 1_000_000, // a call that brings a picture. 500 KB are about 683,000 characters in base64
  nameMax: 30,
  nicknameMax: 30,
  placeMax: 30,
  sayMax: 80,
  noticesShown: 10, // of each person
  postsPerDay: 20,
  quoteMax: 500,
  quoteFromMax: 80,
  songMax: 120,
  artistMax: 80,
  linkMax: 300,
  wordsMax: 200, // a few words of their own, with a song or a picture
  pictureBytes: 500 * 1024, // the app stays under 350 KB. The bucket in schema.sql has the same end
  pictureSide: 1600, // the longest side. A small file can hold a giant picture that stops a phone
  linkSeconds: 3600, // how long a link to a picture works
  picturesPerDayFromOnePlace: 60,
  picturesPerPair: 500,
  picturesOfAll: 1900, // at 500 KB each this stays under the 1 GB of the free plan of Supabase
  postsPerPage: 20,
  newPostsShown: 5,
  noticeDays: 30, // then a notice is deleted
  deadPhoneDays: 30, // then the address of a phone that cannot be reached is deleted
  oldCodeDays: 7, // an old code still gets the answer "too old" for this long
  waitingDays: 30, // then somebody whose code nobody used is deleted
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
// The key of one automation looks different, so one can never be taken for the other.
const KEY_PREFIX = "key1_";
const KEY_SHAPE = /^key1_[A-Za-z0-9_-]{43}$/;

const secret = (prefix: string) => prefix + toBase64Url(crypto.getRandomValues(new Uint8Array(32)));

export function makeToken(): string {
  return secret(TOKEN_PREFIX);
}

export function makeAutomationKey(): string {
  return secret(KEY_PREFIX);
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
// Invite codes. 8 characters without look-alikes, shown as ABCD-EFGH.
// ---------------------------------------------------------------------------

const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0, O, 1, I, L
const CODE_LENGTH = 8;

export function makeInviteCode(): string {
  // Bytes above the last full round of the alphabet are thrown away, so every character is equally likely.
  const fair = 256 - (256 % CODE_ALPHABET.length);
  let code = "";
  while (code.length < CODE_LENGTH) {
    for (const byte of crypto.getRandomValues(new Uint8Array(16))) {
      if (byte < fair && code.length < CODE_LENGTH) code += CODE_ALPHABET[byte % CODE_ALPHABET.length];
    }
  }
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

// Takes a code the way people type it: any case, with or without the hyphen, with stray spaces.
export function readInviteCode(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 40) return null;
  const code = value.toUpperCase().replace(/[^\p{L}\p{N}]/gu, "");
  return code.length === CODE_LENGTH && [...code].every((c) => CODE_ALPHABET.includes(c)) ? code : null;
}

// ---------------------------------------------------------------------------
// The words of a notice. They are made for the person who reads them.
// ---------------------------------------------------------------------------

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

interface NoticeKind {
  by: "tap" | "shortcut" | "system"; // who may make it
  waits: number; // seconds a push may wait for a phone that is offline
  what: (notice: { place: string | null; text: string | null }) => string; // the rest of the sentence after the name
  more?: string; // a second sentence
  mine?: { what: string; more?: string }; // the same for the one who sent it, where it reads differently
  plainName?: boolean; // say the partner's own name, not the nickname
  whose?: boolean; // it is about something of theirs: "Your Mochi's battery is low."
  needsPlace?: boolean;
}

// "no_data" stays a tap for ever. Said by a phone on its own it would be a lie.
export const NOTICE_KINDS: Record<string, NoticeKind> = {
  hello: { by: "tap", waits: DAY, what: () => "says hello", mine: { what: "said hello" } },
  say: { by: "tap", waits: 2 * HOUR, what: (notice) => notice.text ?? "" },
  no_data: {
    by: "tap",
    waits: 12 * HOUR,
    what: () => "has no data right now",
    more: "They said they will text you once they can.",
    mine: { what: "no data right now", more: "You said you will text once you can." },
  },
  pause: { by: "tap", waits: DAY, what: () => "paused sharing" },
  resume: { by: "tap", waits: DAY, what: () => "is sharing again", mine: { what: "sharing again" } },
  arrive: { by: "shortcut", waits: 2 * HOUR, needsPlace: true, what: (notice) => `arrived at ${notice.place}` },
  leave: { by: "shortcut", waits: 2 * HOUR, needsPlace: true, what: (notice) => `left ${notice.place}` },
  asleep: { by: "shortcut", waits: HOUR, what: () => "went to sleep" },
  awake: { by: "shortcut", waits: HOUR, what: () => "woke up" },
  battery_low: { by: "shortcut", waits: HOUR, whose: true, what: () => "battery is low", mine: { what: "your battery is low" } },
  driving: { by: "shortcut", waits: 2 * HOUR, what: () => "started driving" },
  charging: { by: "shortcut", waits: HOUR, whose: true, what: () => "phone is charging", mine: { what: "your phone is charging" } },
  joined: { by: "system", waits: DAY, what: () => "joined", more: "You two are paired.", plainName: true },
};

export interface Words {
  who: string; // "Your Mochi"
  what: string; // "is going home now."
  more: string; // a second sentence, or empty
  text: string; // all of it
}

type NoticeParts = Pick<Notice, "kind" | "place" | "text">;

function endSentence(text: string): string {
  return /[.!?\u2026\u3002]$/.test(text) ? text : `${text}.`;
}

// What the reader sees about the partner. Without a nickname it is the partner's own name, without "Your".
export function wordsForPartner(notice: NoticeParts, nickname: string | null, partnerName: string): Words {
  const kind = NOTICE_KINDS[notice.kind];
  const name = nickname && !kind.plainName ? `Your ${nickname}` : partnerName;
  const who = kind.whose ? `${name}'s` : name;
  const what = endSentence(kind.what(notice));
  const more = kind.more ?? "";
  return { who, what, more, text: [who, what, more].filter(Boolean).join(" ") };
}

// What the sender sees about the same notice. It never holds the nickname the partner uses.
export function wordsForMe(notice: NoticeParts): Words {
  const kind = NOTICE_KINDS[notice.kind];
  const what = endSentence(kind.mine?.what ?? kind.what(notice));
  const more = (kind.mine ? kind.mine.more : kind.more) ?? "";
  return { who: "You:", what, more, text: ["You:", what, more].filter(Boolean).join(" ") };
}

// The phone cuts off a long headline, so a long sentence goes into the body, which has more room.
const HEADLINE_MAX = 60;

function notification(about: { id: string; kind: string; created_at: string }, words: Words, how: string): string {
  const headline = `${words.who} ${words.what}`;
  const long = headline.length > HEADLINE_MAX;
  return JSON.stringify({
    id: about.id,
    kind: about.kind,
    title: long ? words.who : headline,
    body: long ? words.text : words.more,
    how,
    at: isoTime(about.created_at),
  });
}

// What a phone shows when a post arrives. Only what kind of thing is waiting, and nothing of what is
// in it. A lock screen is not private.
const POST_WAITS = DAY;

export function wordsForPost(type: string, nickname: string | null, partnerName: string): Words {
  const who = nickname ? `Your ${nickname}` : partnerName;
  const what = `thought of you: a ${type}.`;
  return { who, what, more: "", text: `${who} ${what}` };
}

// What the one who stays hears, once, when the other one has deleted everything.
export function wordsForLeft(name: string): Words {
  return { who: name, what: "left.", more: "Their things are gone.", text: `${name} left. Their things are gone.` };
}

function isoTime(time: string): string {
  return new Date(time).toISOString();
}

// ---------------------------------------------------------------------------
// Reading what comes in
// ---------------------------------------------------------------------------

const ANSWER_HEADERS = {
  // Any page may call. That is safe because nothing works without a person's token, and the
  // browser never adds one by itself (no cookies are used).
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, x-person-token",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
  "Cache-Control": "no-store",
};

class Refusal extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function answer(status: number, body: unknown): Response {
  return Response.json(body, { status, headers: ANSWER_HEADERS });
}

// Characters nobody can see, and those that turn the direction of a text around, have no place in a
// name or a notification. Three things need some of them and keep them: an emoji made of several, the
// flags of England, Scotland and Wales, and scripts whose letters join, like Persian or Hindi.
// The app does the same before it sends (js/tidy.js), so it shows what will really arrive.
const EMOJI = "\\p{Extended_Pictographic}[\\uFE0E\\uFE0F]?\\p{Emoji_Modifier}?";
const JOINS = "[" + ["Arab", "Syrc", "Deva", "Beng", "Guru", "Gujr", "Orya", "Taml", "Telu", "Knda", "Mlym", "Sinh", "Khmr", "Mymr", "Mong"]
  .map((script) => `\\p{scx=${script}}`).join("") + "]";
const NEEDED = `\\u{1F3F4}[\\u{E0061}-\\u{E007A}]{5}\\u{E007F}|${EMOJI}(?:\\u200D${EMOJI})*|[0-9#*]\\uFE0F\\u20E3|${JOINS}[\\u200C\\u200D](?=${JOINS})`;
const UNSEEN = new RegExp(`(${NEEDED})|[\\p{Default_Ignorable_Code_Point}\\uFFF9-\\uFFFB]`, "gu");
// These count as letters or signs, and still show nothing.
const BLANK = /[\p{Cc}\p{Zl}\p{Zp}\p{Cs}\u2800\uFFFC\u{1D159}\u{13441}\u{13442}]/gu;

// Empty when there is nothing in it that somebody could see.
export function tidyLine(text: string): string {
  const line = text
    .replace(BLANK, " ")
    .replace(UNSEEN, (_, needed) => needed ?? "")
    .replace(/(\p{M}{4})\p{M}+/gu, "$1") // a tower of accents grows over the lines above it
    .replace(/\s+/g, " ").trim();
  return /[\p{L}\p{N}\p{P}\p{S}]/u.test(line) ? line : "";
}

// Keeps the lines of a poem, but never more than one empty line in a row.
function tidyLines(text: string): string {
  return text.split(/\r\n?|[\n\u2028\u2029]/).map(tidyLine).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function readLine(value: unknown, what: string, max: number, tidy = tidyLine): string {
  if (typeof value !== "string") throw new Refusal(400, "missing_text", `${what} is missing.`);
  const tooLong = new Refusal(400, "too_long", `${what} can have at most ${max} characters.`);
  if (value.length > LIMITS.bodyCharacters) throw tooLong;
  const line = tidy(value);
  if (line === "") throw new Refusal(400, "missing_text", `${what} is empty.`);
  if ([...line].length > max) throw tooLong;
  return line;
}

// For what a person can leave out.
function readMaybe(value: unknown, what: string, max: number): string | null {
  const left = value === undefined || value === null || (typeof value === "string" && value.length <= LIMITS.bodyCharacters && tidyLine(value) === "");
  return left ? null : readLine(value, what, max);
}

const readPlace = (value: unknown) => readLine(value, "The place", LIMITS.placeMax);
const samePlace = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function readId(value: unknown): string {
  if (typeof value === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)) return value;
  throw new Refusal(404, "not_found", "That one is not there any more.");
}

function readSubscription(value: any, allowed: (address: string) => boolean): PushSubscriptionData {
  const endpoint = value?.endpoint;
  const p256dh = value?.keys?.p256dh;
  const auth = value?.keys?.auth;
  const wrong = new Refusal(400, "bad_phone", "This phone could not be added. Turn notifications on again.");
  if (![endpoint, p256dh, auth].every((part) => typeof part === "string" && /^[!-~]{1,2000}$/.test(part))) throw wrong;
  try {
    const point = fromBase64Url(p256dh);
    if (point.length !== 65 || point[0] !== 4 || fromBase64Url(auth).length !== 16 || p256dh.length + auth.length > 200) throw wrong;
  } catch {
    throw wrong;
  }
  if (!allowed(endpoint)) {
    throw new Refusal(400, "bad_push_service", "This browser uses a push service that is not on the list.");
  }
  return { endpoint, keys: { p256dh, auth } };
}

// A cat comes from one phone and is drawn on the other, so only a small flat list of plain words,
// colors and switches gets through. What the words mean is up to the app.
function readCat(value: unknown): Record<string, unknown> | null {
  if (value === null) return null;
  const wrong = new Refusal(400, "bad_cat", "This cat could not be saved.");
  if (typeof value !== "object" || Array.isArray(value)) throw wrong;
  const entries = Object.entries(value as object);
  const good = entries.length <= 24 && entries.every(([name, choice]) =>
    /^[a-z][a-z_]{0,23}$/i.test(name) && !(name in {}) &&
    (typeof choice === "boolean" || (typeof choice === "string" && /^#?[a-z0-9 _-]{0,32}$/i.test(choice))));
  if (!good) throw wrong;
  return Object.fromEntries(entries);
}

// ---------------------------------------------------------------------------
// A thought of you: a quote, a song, a picture
// ---------------------------------------------------------------------------

// A link is only ever text here. The post office never opens it, and the app shows it as something to tap.
function readLink(value: unknown): string | null {
  const typed = readMaybe(value, "The link", LIMITS.linkMax);
  if (!typed) return null;
  let link: URL | null = null;
  try {
    link = new URL(typed);
  } catch {
    // Not an address at all.
  }
  // A name in front of the host only exists to make an address look like another one.
  if (link?.protocol !== "https:" || link.username || link.password || !link.hostname.includes(".") || typed.includes(" ")) {
    throw new Refusal(400, "bad_link", "The link has to start with https://.");
  }
  if (link.href.length > LIMITS.linkMax) throw new Refusal(400, "too_long", `The link can have at most ${LIMITS.linkMax} characters.`);
  return link.href;
}

// Walks through a JPEG piece by piece. Gives back its size and the same picture without anything that
// is hidden in it: where it was taken, with which phone, notes, small copies, and whatever hangs on
// behind the end. Null when it is not a whole JPEG. The app does the same before it sends (js/jpeg.js).
export function cleanJpeg(given: Bytes): { bytes: Bytes; width: number; height: number } | null {
  if (given[0] !== 0xff || given[1] !== 0xd8) return null;
  const kept = [given.subarray(0, 2)];
  let [width, height, at, drawn] = [0, 0, 2, false];
  while (at + 2 <= given.length) {
    if (given[at] !== 0xff) return null;
    const marker = given[at + 1];
    if (marker === 0xff) { // only filling
      at++;
      continue;
    }
    if (marker === 0xd9) { // the end
      if (!drawn || !width || !height) return null;
      kept.push(given.subarray(at, at + 2));
      return { bytes: joinBytes(...kept), width, height };
    }
    const length = (given[at + 2] << 8) | given[at + 3];
    let end = at + 2 + length;
    if (!(length >= 2) || end > given.length) return null;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      height = (given[at + 5] << 8) | given[at + 6];
      width = (given[at + 7] << 8) | given[at + 8];
    }
    if (marker === 0xda) { // the drawing itself goes on until the next real marker
      drawn = true;
      while (end < given.length && !(given[end] === 0xff && given[end + 1] !== 0 && !(given[end + 1] >= 0xd0 && given[end + 1] <= 0xd7))) end++;
    }
    // Two short blocks say how to read the colors, and nothing else. All others of their kind are left out.
    const plain = (marker === 0xe0 && length === 16) || (marker === 0xee && length === 14);
    const extra = marker === 0xfe || (marker >= 0xe0 && marker <= 0xef);
    if (plain || !extra) kept.push(given.subarray(at, end));
    at = end;
  }
  return null;
}

function readPicture(value: unknown): { bytes: Bytes; width: number; height: number } {
  if (typeof value !== "string" || value === "") throw new Refusal(400, "missing_picture", "The picture is missing.");
  let bytes: Bytes;
  try {
    bytes = fromBase64Url(value);
  } catch {
    throw new Refusal(400, "bad_picture", "This is not a JPEG picture.");
  }
  const tooLarge = new Refusal(413, "picture_too_large", "This picture is too large.");
  if (bytes.length > LIMITS.pictureBytes) throw tooLarge;
  const picture = cleanJpeg(bytes);
  if (!picture) throw new Refusal(400, "bad_picture", "This is not a JPEG picture.");
  if (Math.max(picture.width, picture.height) > LIMITS.pictureSide) throw tooLarge;
  return picture;
}

type NewPost = { body: Record<string, unknown>; picture?: Bytes };

export const POST_TYPES: Record<string, (given: any) => NewPost> = {
  quote: (given) => ({
    body: {
      text: readLine(given.text, "The quote", LIMITS.quoteMax, tidyLines),
      from: readMaybe(given.from, "Who said it", LIMITS.quoteFromMax),
    },
  }),
  song: (given) => ({
    body: {
      title: readLine(given.title, "The name of the song", LIMITS.songMax),
      artist: readMaybe(given.artist, "The artist", LIMITS.artistMax),
      link: readLink(given.link),
      words: readMaybe(given.words, "Your own words", LIMITS.wordsMax),
    },
  }),
  picture: (given) => {
    const { bytes, width, height } = readPicture(given.picture);
    return { picture: bytes, body: { words: readMaybe(given.words, "Your own words", LIMITS.wordsMax), width, height } };
  },
};

function readType(value: unknown): string {
  if (typeof value === "string" && Object.hasOwn(POST_TYPES, value)) return value;
  throw new Refusal(400, "bad_type", `"type" has to be one of: ${Object.keys(POST_TYPES).join(", ")}.`);
}

// Each person has a folder, so everything they ever sent can be found and deleted without looking at the posts.
const pictureFolder = (one: { pair_id: string; person_id: string }) => `${one.pair_id}/${one.person_id}`;
const picturePath = (post: Pick<Post, "id" | "pair_id" | "person_id">) => `${pictureFolder(post)}/${post.id}.jpg`;

// Where the next page starts: the time and the id of the last post of this one.
const pageMark = (post: Post) => `${isoTime(post.created_at)}_${post.id}`;

function readPageMark(value: unknown): { at: string; id: string } {
  const [at, id, more] = typeof value === "string" ? value.split("_") : [];
  if (more !== undefined || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(at ?? "") || Number.isNaN(Date.parse(at))) {
    throw new Refusal(400, "bad_page", "There is no such page.");
  }
  return { at, id: readId(id) };
}

// Reads no more than fits. A body can be much longer than it says, or not say how long it is.
async function readBody(request: Request, most: number): Promise<string | null> {
  if (Number(request.headers.get("content-length")) > most) return null;
  const reader = request.body?.getReader();
  const parts: Bytes[] = [];
  let length = 0;
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > most) {
      await reader.cancel().catch(() => {});
      return null;
    }
    parts.push(value);
  }
  return new TextDecoder().decode(joinBytes(...parts));
}

// Where a call comes from, only for the limits. Somebody with IPv6 has a whole network of addresses, so
// those count by their first half.
const NOWHERE = "unknown"; // on Supabase every call has an address, on your own computer none has
export function callerPlace(headers: Headers): string {
  const given = headers.get("cf-connecting-ip") ?? headers.get("x-forwarded-for")?.split(",")[0] ?? "";
  const address = given.trim().toLowerCase();
  const four = /\d+(\.\d+){3}/.exec(address);
  if (four || !address.includes(":")) return four?.[0] ?? NOWHERE;
  const [front, back] = address.split("::");
  const groups = front.split(":").filter(Boolean);
  if (back !== undefined) {
    const end = back.split(":").filter(Boolean);
    while (groups.length + end.length < 8) groups.push("0");
    groups.push(...end);
  }
  return groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, "")).join(":");
}

// ---------------------------------------------------------------------------
// The request handler
// ---------------------------------------------------------------------------

export interface PostOfficeParts {
  storage: PostOfficeStorage;
  pictures: PictureStore;
  push: (subscription: PushSubscriptionData, payload: string, waitSeconds: number) => Promise<PushResult>;
  publicKey: string;
  health: () => Promise<Record<string, string>>;
  callerSalt: string; // mixed into the hash of a caller's address, so the hash says nothing by itself
  later?: (work: Promise<void>) => void; // for what may go on after the answer. Without it the answer waits
  allowedEndpoint?: (address: string) => boolean;
  now?: () => number;
}

type Line = "on" | "dead" | "none";

// Only ever the short text of a problem, never what somebody sent.
const logged = (error: unknown) => console.error("post office:", error instanceof Error ? error.message : "unknown error");

export function createPostOffice(parts: PostOfficeParts): (request: Request) => Promise<Response> {
  const { storage, pictures, push, publicKey, health, callerSalt } = parts;
  const allowedEndpoint = parts.allowedEndpoint ?? isPushServiceAddress;
  const now = parts.now ?? Date.now;
  const time = (secondsFromNow = 0) => new Date(now() + secondsFromNow * 1000).toISOString();

  async function whoIsCalling(request: Request, body: any): Promise<Person> {
    const given = request.headers.get("x-person-token") ?? body.token;
    if (typeof given !== "string" || given.trim() === "") {
      throw new Refusal(401, "no_token", 'The secret key is missing. Send it as "token" in the JSON body.');
    }
    const token = given.trim();
    const person = TOKEN_SHAPE.test(token) ? await storage.findPersonByTokenHash(await hashToken(token)) : null;
    if (!person) {
      throw new Refusal(401, "unknown_token", "The post office does not know this secret key. Copy it again from the app.");
    }
    // Somebody who is being deleted can only do one thing more, and that is to finish it.
    if (person.leaving_at && body.action !== "leave") {
      throw new Refusal(409, "leaving", "You started to delete everything, and it is not finished yet.");
    }
    return person;
  }

  const otherOf = async (person: Person) => (await storage.listPeople(person.pair_id)).find((other) => other.id !== person.id) ?? null;

  // From the moment somebody starts to leave, they are not the partner of anybody any more.
  async function partnerOf(person: Person): Promise<Person | null> {
    const other = await otherOf(person);
    return other?.leaving_at ? null : other;
  }

  async function addPerson(pairId: string, seat: number, name: string): Promise<{ person: Person; token: string } | null> {
    const token = makeToken();
    const person = await storage.addPerson({
      pair_id: pairId,
      seat,
      name,
      partner_nickname: null,
      token_hash: await hashToken(token),
      cat: null,
      paused_at: null,
      places: [],
      created_at: time(),
      leaving_at: null,
      partner_left_at: null,
    });
    return person && { person, token };
  }

  // ------------------------------------------------------------- limits

  // Who did what, in a way that says nothing to somebody who reads the table.
  const nameOfUse = (what: string, who: string) => sha256Hex(`${callerSalt}\n${what}\n${who}`);
  const placeOf = (request: Request) => callerPlace(request.headers);

  // Counts one use, or refuses it. What was sent and taken back again still counts, and so does the
  // pair somebody left. The row is written before the counting, so of a thousand calls at the same
  // moment never more get through than the limit says. Gives back a way to take the use back.
  async function use(what: string, who: string, limits: { seconds: number; most: number; no: () => Refusal }[]): Promise<() => Promise<void>> {
    const name = await nameOfUse(what, who);
    const check = async (most: (limit: { most: number }) => number) => {
      const since = time(-Math.max(...limits.map((limit) => limit.seconds)));
      const times = await storage.listUses(name, since, Math.max(...limits.map((limit) => limit.most)) + 1);
      for (const limit of limits) {
        const from = now() - limit.seconds * 1000;
        if (times.filter((at) => Date.parse(at) >= from).length > most(limit)) throw limit.no();
      }
    };
    await check((limit) => limit.most - 1); // whoever is over the limit already leaves no new row behind
    const id = await storage.addUse({ who: name, created_at: time() });
    const takeBack = () => storage.removeUse(id);
    try {
      await check((limit) => limit.most);
    } catch (error) {
      await takeBack();
      throw error;
    }
    return takeBack;
  }

  // Stops somebody who calls again and again without a pause. Only this one running copy of the post
  // office knows this count, so it is a brake and not a lock. The limits above are the locks.
  let calls = { minute: 0, from: new Map<string, number>() };
  function brake(request: Request): void {
    const minute = Math.floor(now() / 60_000);
    if (calls.minute !== minute) calls = { minute, from: new Map() };
    const place = placeOf(request);
    const count = (calls.from.get(place) ?? 0) + 1;
    calls.from.set(place, count);
    if (place !== NOWHERE && count > LIMITS.callsPerMinuteFromOnePlace) {
      throw new Refusal(429, "too_fast", "That was very fast. Wait a minute, then try again.");
    }
  }

  async function newInvite(): Promise<{ code: string; expires: string; row: Pick<Pair, "invite_hash" | "invite_expires_at"> }> {
    const code = makeInviteCode();
    const expires = time(LIMITS.inviteHours * HOUR);
    return { code, expires, row: { invite_hash: await sha256Hex(readInviteCode(code)!), invite_expires_at: expires } };
  }

  // ------------------------------------------------------------- pairing

  async function start(request: Request, body: any): Promise<Response> {
    const name = readLine(body.name, "Your name", LIMITS.nameMax);
    const no = () => new Refusal(429, "too_many_pairs", "Many people started in the last hour. Try again a little later.");
    // First by place, so somebody who only tries to use the whole number up stops at their own.
    if (placeOf(request) !== NOWHERE) {
      await use("start", placeOf(request), [
        { seconds: HOUR, most: LIMITS.newPairsPerHourFromOnePlace, no },
        { seconds: DAY, most: LIMITS.newPairsPerDayFromOnePlace, no },
      ]);
    }
    await use("start", "everybody", [{ seconds: HOUR, most: LIMITS.newPairsPerHour, no }]);
    const invite = await newInvite();
    const pair = await storage.addPair({ created_at: time(), completed_at: null, ...invite.row });
    const added = await addPerson(pair.id, 1, name);
    if (!added) throw new Error("a new pair already had a first person");
    return answer(201, { ok: true, token: added.token, name, invite: invite.code, invite_expires_at: invite.expires });
  }

  async function invite(request: Request, body: any): Promise<Response> {
    const person = await whoIsCalling(request, body);
    const other = await otherOf(person);
    if (other && !other.leaving_at) throw new Refusal(409, "pair_full", "You two are already paired.");
    if (other) await clearAway(other); // their chair has to be free first
    const fresh = await newInvite();
    await storage.updatePair(person.pair_id, fresh.row);
    return answer(200, { ok: true, invite: fresh.code, invite_expires_at: fresh.expires });
  }

  async function join(request: Request, body: any): Promise<Response> {
    const name = readLine(body.name, "Your name", LIMITS.nameMax);

    // Somebody who started a pair of their own first, and then got a code, leaves the empty pair.
    const returning = request.headers.has("x-person-token") || body.token !== undefined;
    const before = returning ? await whoIsCalling(request, body) : null;
    if (before && await partnerOf(before)) throw new Refusal(409, "already_paired", "You are already in a pair.");

    const code = readInviteCode(body.code);
    if (!code) throw new Refusal(400, "bad_code", "This is not a whole code. It has 8 letters and numbers.");
    // Every try counts first, and a right one is taken back. So many tries at the same moment do not help either.
    const rightAfterAll = await use("code", placeOf(request), [{
      seconds: HOUR,
      most: LIMITS.wrongCodesPerHour,
      no: () => new Refusal(429, "too_many_codes", "Too many wrong codes. Wait an hour, then try again."),
    }]);

    const hash = await sha256Hex(code);
    const invited = await storage.findInvite(hash);
    if (!invited) throw new Refusal(404, "bad_code", "This code does not work. Check it, or ask for a new one.");
    if (Date.parse(invited.invite_expires_at ?? "") <= now()) throw new Refusal(404, "old_code", "This code is too old. Ask for a new one.");
    await rightAfterAll();
    if (before?.pair_id === invited.id) throw new Refusal(409, "own_code", "This is your own code. Send it to your partner.");

    const pair = await storage.claimInvite(hash, time());
    if (!pair) throw new Refusal(404, "bad_code", "This code does not work. Check it, or ask for a new one.");
    const others = await storage.listPeople(pair.id);
    const [host] = others;
    if (!host || host.leaving_at) throw new Refusal(404, "bad_code", "This code does not work. Check it, or ask for a new one.");
    const free = [1, 2].find((seat) => !others.some((other) => other.seat === seat));
    const added = free ? await addPerson(pair.id, free, name) : null;
    if (!added) throw new Refusal(409, "pair_full", "This pair already has two people.");

    // The chair is taken now, and only this answer holds the token for it. So nothing that goes wrong
    // from here on may cost the answer.
    const welcome = async () => {
      if (host.partner_left_at) {
        // Whoever sat here before is history, and so is the nickname that was meant for them.
        host.partner_nickname = null;
        await storage.updatePerson(host.id, { partner_left_at: null, partner_nickname: null });
      }
      await deliver(await storage.addNotice({
        pair_id: pair.id,
        person_id: added.person.id,
        kind: "joined",
        place: null,
        text: null,
        source: "tap",
        created_at: time(),
        delivery: null,
      }), added.person, host);
    };
    await welcome().catch(logged);
    // The old chair of somebody who sat alone. Where this stops in the middle, the next clean up goes on.
    if (before) await clearAway(before).catch(logged);
    return answer(201, { ok: true, token: added.token, name, partner: { name: host.name } });
  }

  // ------------------------------------------------------------- me and my phone

  async function me(request: Request, body: any): Promise<Response> {
    const person = await whoIsCalling(request, body);
    const patch: Partial<Person> = {};
    if (body.name !== undefined) patch.name = readLine(body.name, "Your name", LIMITS.nameMax);
    if (body.nickname !== undefined) {
      // Empty takes the nickname away. One that only looks empty is refused, like everywhere else.
      const none = body.nickname === null || (typeof body.nickname === "string" && body.nickname.trim() === "");
      patch.partner_nickname = none ? null : readLine(body.nickname, "The nickname", LIMITS.nicknameMax);
    }
    if (body.cat !== undefined) patch.cat = readCat(body.cat);
    if (body.paused !== undefined && typeof body.paused !== "boolean") {
      throw new Refusal(400, "bad_pause", '"paused" has to be true or false.');
    }
    if (Object.keys(patch).length === 0 && body.paused === undefined) {
      throw new Refusal(400, "nothing_to_change", "There is nothing to change.");
    }
    if (Object.keys(patch).length > 0) {
      await storage.updatePerson(person.id, patch);
      Object.assign(person, patch);
    }
    if (body.paused !== undefined) await setPaused(person, await partnerOf(person), body.paused);
    return answer(200, {
      ok: true,
      me: { name: person.name, nickname: person.partner_nickname, cat: person.cat, paused_at: person.paused_at },
    });
  }

  // The switch always works. The partner hears about it once, and only when something really changed.
  async function setPaused(person: Person, partner: Person | null, paused: boolean): Promise<Notice | null> {
    if (paused === (person.paused_at !== null)) return null;
    person.paused_at = paused ? time() : null;
    await storage.updatePerson(person.id, { paused_at: person.paused_at });
    if (!partner) return null;
    try {
      await countNotice(person);
    } catch (error) {
      if (error instanceof Refusal) return null;
      throw error;
    }
    return await makeNotice(person, partner, paused ? "pause" : "resume", null);
  }

  async function phone(request: Request, body: any): Promise<Response> {
    const person = await whoIsCalling(request, body);
    if (body.subscription === null) {
      // The person took the permission back. The partner should see that this phone is silent.
      for (const known of await storage.listPhones([person.id])) {
        if (!known.dead_at) await storage.updatePhone(known.id, { dead_at: time() });
      }
      return answer(200, { ok: true, line: "dead" });
    }
    const subscription = readSubscription(body.subscription, allowedEndpoint);
    const endpoint_hash = await sha256Hex(subscription.endpoint);
    // An address the push service called gone stays gone. Only a fresh one helps.
    if ((await storage.findPhoneByEndpoint(endpoint_hash))?.dead_at) {
      throw new Refusal(409, "dead_phone", "Notifications stopped on this phone. Turn them on again.");
    }
    await storage.savePhone({
      person_id: person.id,
      subscription,
      endpoint_hash,
      created_at: time(),
      last_ok_at: null,
      dead_at: null,
    });
    return answer(200, { ok: true, line: "on" });
  }

  function lineOf(person: Person, phones: Phone[]): Line {
    const own = phones.filter((known) => known.person_id === person.id);
    return own.some((known) => !known.dead_at) ? "on" : own.length > 0 ? "dead" : "none";
  }

  // ------------------------------------------------------------- notices

  const countNotice = (person: Person) => use("notice", person.id, [
    { seconds: MINUTE, most: LIMITS.noticesPerMinute, no: () => new Refusal(429, "too_many", "That was a lot at once. Wait a minute.") },
    { seconds: DAY, most: LIMITS.noticesPerDay, no: () => new Refusal(429, "too_many_today", "That was a lot for one day. Try again tomorrow.") },
  ]);

  async function makeNotice(
    person: Person,
    partner: Person,
    kind: string,
    text: string | null,
    place: string | null = null,
  ): Promise<Notice> {
    const notice = await storage.addNotice({
      pair_id: person.pair_id,
      person_id: person.id,
      kind,
      place,
      text,
      source: NOTICE_KINDS[kind].by === "shortcut" ? "shortcut" : "tap",
      created_at: time(),
      delivery: null,
    });
    notice.delivery = await deliver(notice, person, partner);
    return notice;
  }

  async function deliver(notice: Notice, writer: Person, reader: Person): Promise<Delivery> {
    const { by, waits } = NOTICE_KINDS[notice.kind];
    const how = by === "tap" ? "said it" : by === "shortcut" ? "by itself" : "";
    const words = wordsForPartner(notice, reader.partner_nickname, writer.name);
    const delivery = await ringPhones(reader, notification(notice, words, how), waits);
    await storage.setDelivery(notice.id, delivery);
    return delivery;
  }

  async function ringPhones(reader: Person, payload: string, waits: number): Promise<Delivery> {
    const targets = (await storage.listPhones([reader.id])).filter((target) => !target.dead_at);
    const results = await Promise.all(targets.map(async (target) => {
      const started = Date.now();
      const result = await push(target.subscription, payload, waits);
      if (result.outcome === "gone") await storage.updatePhone(target.id, { dead_at: time() });
      if (result.outcome === "sent") await storage.updatePhone(target.id, { last_ok_at: time() });
      return { ...result, ms: Date.now() - started };
    }));
    const count = (outcome: string) => results.filter((result) => result.outcome === outcome).length;
    return { sent: count("sent"), gone: count("gone"), failed: count("failed"), results };
  }

  async function say(request: Request, body: any): Promise<Response> {
    const person = await whoIsCalling(request, body);
    const kind = readLine(body.kind, '"kind"', 20).toLowerCase();
    // What a phone says by itself only comes in with the key of an automation. The token of the
    // person opens everything, so it has no place in a Shortcut.
    if (Object.hasOwn(NOTICE_KINDS, kind) && NOTICE_KINDS[kind].by === "shortcut") {
      throw new Refusal(403, "key_only", 'This notice needs a key of its own. Make one in the app under "By itself".');
    }
    if (!Object.hasOwn(NOTICE_KINDS, kind) || NOTICE_KINDS[kind].by === "system") {
      const known = Object.keys(NOTICE_KINDS).filter((name) => NOTICE_KINDS[name].by === "tap");
      throw new Refusal(400, "bad_kind", `"kind" has to be one of: ${known.join(", ")}.`);
    }
    // These are a person speaking. An automation that says them would be a lie.
    if (body.source !== "tap") {
      throw new Refusal(403, "tap_only", "This notice is only ever sent by a tap in the app.");
    }
    const text = kind === "say" ? readLine(body.text, "Your sentence", LIMITS.sayMax) : null;

    const partner = await partnerOf(person);
    if (!partner) throw new Refusal(409, "no_partner", "Nobody is on the other side yet.");

    let notice: Notice | null;
    if (kind === "pause" || kind === "resume") {
      notice = await setPaused(person, partner, kind === "pause");
    } else {
      await countNotice(person);
      notice = await makeNotice(person, partner, kind, text);
    }
    return answer(200, { ok: true, paused_at: person.paused_at, notice: notice && shown(notice, person, partner) });
  }

  // ------------------------------------------------------------- by itself

  // A Shortcut calls with nothing but its key. The answer tells how it went, and nothing about anybody.
  async function ring(request: Request, body: any): Promise<Response> {
    // A key that was pasted can bring a space or a line break along.
    const key = typeof body.key === "string" ? body.key.replace(/\s+/g, "") : "";
    const known = KEY_SHAPE.test(key) ? await storage.findAutomationByKeyHash(await sha256Hex(key)) : null;
    const person = known && await storage.findPerson(known.person_id);
    if (!known || !person || person.leaving_at) {
      // The limit only slows down wrong keys. A right one always gets through, also when an old
      // shortcut in the same house keeps calling with a key that was removed.
      await use("key", placeOf(request), [{
        seconds: HOUR,
        most: LIMITS.wrongKeysPerHour,
        no: () => new Refusal(429, "too_many_keys", "Too many wrong keys. Wait an hour, then try again."),
      }]);
      throw new Refusal(401, "wrong_key", "This key does not work. Make a new one in the app and paste it into the shortcut.");
    }

    const dropped = (code: string, message: string) => answer(200, { ok: true, sent: false, code, message });
    const justSent = () => dropped("just_sent", "This went out a moment ago, so it was not sent a second time.");
    if (person.paused_at) return dropped("paused", "You paused sharing, so nothing was sent.");
    if (known.last_used_at && now() - Date.parse(known.last_used_at) < LIMITS.sameNoticeSeconds * 1000) return justSent();
    const partner = await partnerOf(person);
    if (!partner) throw new Refusal(409, "no_partner", "Nobody is on the other side yet.");
    const notCounted = await countNotice(person);
    const patch = { first_used_at: known.first_used_at ?? time(), last_used_at: time(), uses: known.uses + 1 };
    if (!await storage.claimAutomation(known, patch)) {
      await notCounted();
      return justSent();
    }
    await makeNotice(person, partner, known.kind, null, known.place);
    return answer(200, { ok: true, sent: true, message: "Sent." });
  }

  const listed = ({ id, kind, place, created_at, first_used_at, last_used_at, uses }: Automation) => ({
    id,
    kind,
    place,
    created_at: isoTime(created_at),
    first_used_at: first_used_at && isoTime(first_used_at),
    last_used_at: last_used_at && isoTime(last_used_at),
    uses,
  });

  async function automations(request: Request, body: any): Promise<Response> {
    const person = await whoIsCalling(request, body);
    const mine = await storage.listAutomations(person.id);
    return answer(200, { ok: true, places: person.places, paused_at: person.paused_at, automations: mine.map(listed) });
  }

  // Gives back the name as it is saved. "home" and "Home" are one place.
  async function keepPlace(person: Person, name: string): Promise<string> {
    const known = person.places.find((place) => samePlace(place, name));
    if (known) return known;
    if (person.places.length >= LIMITS.places) {
      throw new Refusal(409, "too_many_places", `You have ${LIMITS.places} places already. Remove one first.`);
    }
    person.places = [...person.places, name];
    await storage.updatePerson(person.id, { places: person.places });
    return name;
  }

  async function placeAdd(request: Request, body: any): Promise<Response> {
    const person = await whoIsCalling(request, body);
    const place = await keepPlace(person, readPlace(body.place));
    return answer(200, { ok: true, place, places: person.places });
  }

  // The automations of a place go with it. A key without a card in the app could not be found again.
  async function placeRemove(request: Request, body: any): Promise<Response> {
    const person = await whoIsCalling(request, body);
    const name = readPlace(body.place);
    const known = person.places.find((place) => samePlace(place, name));
    if (!known) throw new Refusal(404, "not_found", "That one is not there any more.");
    const removed = await storage.removeAutomationsOfPlace(person.id, known);
    const places = person.places.filter((place) => place !== known);
    await storage.updatePerson(person.id, { places });
    return answer(200, { ok: true, places, automations_removed: removed });
  }

  async function automationAdd(request: Request, body: any): Promise<Response> {
    const person = await whoIsCalling(request, body);
    const kind = readLine(body.kind, '"kind"', 20).toLowerCase();
    const known = Object.hasOwn(NOTICE_KINDS, kind) ? NOTICE_KINDS[kind] : null;
    if (known?.by === "tap") throw new Refusal(403, "tap_only", "This notice is only ever sent by a tap in the app.");
    if (known?.by !== "shortcut") {
      const all = Object.keys(NOTICE_KINDS).filter((name) => NOTICE_KINDS[name].by === "shortcut");
      throw new Refusal(400, "bad_kind", `"kind" has to be one of: ${all.join(", ")}.`);
    }
    const typed = known.needsPlace ? readPlace(body.place) : null;
    if ((await storage.listAutomations(person.id)).length >= LIMITS.automations) {
      throw new Refusal(409, "too_many_automations", `You have ${LIMITS.automations} of these already. Remove one first.`);
    }
    const place = typed && await keepPlace(person, typed);
    const key = makeAutomationKey();
    const added = await storage.addAutomation({
      person_id: person.id,
      kind,
      place,
      key_hash: await sha256Hex(key),
      created_at: time(),
      first_used_at: null,
      last_used_at: null,
      uses: 0,
    });
    if (!added) throw new Refusal(409, "already_there", "This one is there already. Make a new key for it instead.");
    return answer(201, { ok: true, key, automation: listed(added) });
  }

  // The counting starts again with a fresh key, so "it works" is always said about the key that is in use.
  async function automationKey(request: Request, body: any): Promise<Response> {
    const person = await whoIsCalling(request, body);
    const key = makeAutomationKey();
    const fresh = { key_hash: await sha256Hex(key), first_used_at: null, last_used_at: null, uses: 0 };
    const changed = await storage.updateAutomation(readId(body.id), person.id, fresh);
    if (!changed) throw new Refusal(404, "not_found", "That one is not there any more.");
    return answer(200, { ok: true, key, automation: listed(changed) });
  }

  async function automationRemove(request: Request, body: any): Promise<Response> {
    const person = await whoIsCalling(request, body);
    if (!await storage.removeAutomation(readId(body.id), person.id)) {
      throw new Refusal(404, "not_found", "That one is not there any more.");
    }
    return answer(200, { ok: true });
  }

  function shown(notice: Notice, reader: Person, partner: Person | null) {
    const mine = notice.person_id === reader.id;
    const words = mine ? wordsForMe(notice) : wordsForPartner(notice, reader.partner_nickname, partner?.name ?? "");
    return {
      id: notice.id,
      mine,
      kind: notice.kind,
      ...words,
      source: NOTICE_KINDS[notice.kind].by === "system" ? null : notice.source,
      at: isoTime(notice.created_at),
      // Only for my own: did the push service take it for my partner's phone?
      ...(mine ? { sent_to_phone: (notice.delivery?.sent ?? 0) > 0 } : {}),
    };
  }

  // ------------------------------------------------------------- thought of you

  async function post(request: Request, body: any): Promise<Response> {
    const person = await whoIsCalling(request, body);
    const type = readType(body.type);
    const id = body.id === undefined ? crypto.randomUUID() : readId(body.id).toLowerCase();
    const made = POST_TYPES[type](body);
    const partner = await partnerOf(person);
    if (!partner) throw new Refusal(409, "no_partner", "Nobody is on the other side yet.");

    // The answer to the first try can get lost on the way. The second try is then not a second post.
    const again = async (): Promise<Response | null> => {
      const known = await storage.findPost(id);
      if (!known) return null;
      if (known.person_id !== person.id) throw new Refusal(404, "not_found", "That one is not there any more.");
      return answer(200, { ok: true, post: await shownPost(known, person) });
    };
    const before = await again();
    if (before) return before;
    if (made.picture) await refuseWithoutRoom(person);
    const counted = [await use("post", person.id, [{
      seconds: DAY,
      most: LIMITS.postsPerDay,
      no: () => new Refusal(429, "too_many_posts", `You sent ${LIMITS.postsPerDay} in one day. Keep the next one for tomorrow.`),
    }])];
    const notCounted = () => Promise.all(counted.map((takeBack) => takeBack()));
    const row: Post = { id, pair_id: person.pair_id, person_id: person.id, type, body: made.body, created_at: time(), seen: false };
    let added: Post | null;
    try {
      if (made.picture) {
        if (placeOf(request) !== NOWHERE) {
          counted.push(await use("picture", placeOf(request), [{
            seconds: DAY,
            most: LIMITS.picturesPerDayFromOnePlace,
            no: () => new Refusal(429, "too_many_pictures", "That was a lot of pictures for one day. A quote or a song still works."),
          }]));
        }
        // The picture goes first. So there is never a post whose picture is missing.
        await pictures.put(picturePath(row), made.picture);
      }
      added = await storage.addPost(row);
    } catch (error) {
      // Nothing was sent, so nothing counts, and no picture stays behind that nobody can see. It may only
      // go when there really is no post: the row can be there although the answer of the table got lost.
      await notCounted().catch(logged);
      if (made.picture) await storage.findPost(id).then((known) => known ?? pictures.remove([picturePath(row)])).catch(logged);
      throw error;
    }
    if (!added) { // the same post came in twice at the same moment
      await notCounted();
      return (await again())!;
    }
    const words = wordsForPost(type, partner.partner_nickname, person.name);
    const payload = notification({ id, kind: "post", created_at: added.created_at }, words, "");
    const { sent } = await ringPhones(partner, payload, POST_WAITS);
    return answer(201, { ok: true, post: await shownPost(added, person), sent_to_phone: sent > 0 });
  }

  // Pictures are the only thing here that needs real room, and the free room of a post office is small.
  async function refuseWithoutRoom(person: Person): Promise<void> {
    if (await storage.hasPictures(LIMITS.picturesPerPair, person.pair_id)) {
      throw new Refusal(409, "pair_pictures_full", `You two keep ${LIMITS.picturesPerPair} pictures. Remove an old one of yours first.`);
    }
    if (await storage.hasPictures(LIMITS.picturesOfAll)) {
      throw new Refusal(507, "no_room", "There is no room for more pictures right now. A quote or a song still works.");
    }
  }

  // How posts look to one of the two. The links to pictures are made here, and only for posts of the reader's own pair.
  // Whether a post was opened is only ever told to the one who received it. A "seen" without an
  // answer is what sets a mind spinning, so the sender gets no such thing, on purpose.
  async function shownPosts(posts: Post[], reader: Person) {
    const paths = posts.filter((one) => one.type === "picture" && one.pair_id === reader.pair_id).map(picturePath);
    const until = time(LIMITS.linkSeconds);
    let links: Record<string, string> = {};
    try {
      if (paths.length > 0) links = await pictures.links([...new Set(paths)], LIMITS.linkSeconds);
    } catch (error) {
      logged(error); // without the picture store the rest of the home screen still has to work
    }
    return posts.map((one) => {
      const mine = one.person_id === reader.id;
      return {
        ...one.body,
        id: one.id,
        type: one.type,
        mine,
        at: isoTime(one.created_at),
        ...(mine ? {} : { is_new: !one.seen }),
        ...(one.type === "picture" ? { link: links[picturePath(one)] ?? null, link_until: until } : {}),
      };
    });
  }
  const shownPost = async (one: Post, reader: Person) => (await shownPosts([one], reader))[0];

  async function kept(request: Request, body: any): Promise<Response> {
    const person = await whoIsCalling(request, body);
    // Somebody who is leaving right now is gone for the other one already, also when the last bit takes longer.
    const onlyMine = Boolean((await otherOf(person))?.leaving_at);
    if (body.id !== undefined) {
      const one = await storage.findPost(readId(body.id));
      const isOurs = one?.pair_id === person.pair_id && Date.parse(one.created_at) >= Date.parse(person.created_at);
      if (!isOurs || (onlyMine && one!.person_id !== person.id)) throw new Refusal(404, "not_found", "That one is not there any more.");
      return answer(200, { ok: true, posts: await shownPosts([one!], person), next: null });
    }
    // What was sent before somebody came was meant for whoever was there before them.
    const filter: PostFilter = { pair_id: person.pair_id, since: isoTime(person.created_at), limit: LIMITS.postsPerPage + 1 };
    if (onlyMine) filter.by = person.id;
    if (body.type !== undefined) filter.type = readType(body.type);
    if (body.after !== undefined) filter.before = readPageMark(body.after);
    // One more than fits on the page tells whether there is another one.
    const found = await storage.listPosts(filter);
    const page = found.slice(0, LIMITS.postsPerPage);
    return answer(200, { ok: true, posts: await shownPosts(page, person), next: found.length > page.length ? pageMark(page.at(-1)!) : null });
  }

  async function seen(request: Request, body: any): Promise<Response> {
    const person = await whoIsCalling(request, body);
    const ids = Array.isArray(body.ids) ? body.ids.slice(0, LIMITS.postsPerPage).map(readId) : [];
    if (ids.length > 0) await storage.markPostsSeen(ids, person.pair_id, person.id);
    // Always the same answer, so it tells nothing about the posts themselves.
    return answer(200, { ok: true });
  }

  async function home(request: Request, body: any): Promise<Response> {
    const person = await whoIsCalling(request, body);
    const other = await otherOf(person);
    const partner = other?.leaving_at ? null : other;
    const leftAt = partner ? null : other?.leaving_at ?? person.partner_left_at;
    const everybody = partner ? [person, partner] : [person];
    const mySince = Date.parse(person.created_at);
    const posts = (by: Person | null, filter: Partial<PostFilter>) =>
      by ? storage.listPosts({ pair_id: person.pair_id, by: by.id, since: isoTime(person.created_at), limit: 1, ...filter }) : [];
    const noticesSince = new Date(Math.max(mySince, now() - LIMITS.noticeDays * DAY * 1000)).toISOString();
    const [phones, mine, unopened, fromPartner, fromMe, ...lists] = await Promise.all([
      storage.listPhones(everybody.map((one) => one.id)),
      storage.listAutomations(person.id),
      posts(partner, { unopened: true, limit: LIMITS.newPostsShown }),
      posts(partner, {}),
      posts(person, {}),
      ...everybody.map((one) => storage.listNotices(one.id, noticesSince, LIMITS.noticesShown)),
    ]) as [Phone[], Automation[], Post[], Post[], Post[], ...Notice[][]];
    const shownNow = await shownPosts([...unopened, ...fromPartner, ...fromMe], person);
    const myPhone = phones.find((known) => known.person_id === person.id && !known.dead_at);
    return answer(200, {
      ok: true,
      now: time(),
      complete: partner !== null,
      // The person on the other side deleted everything. "gone" is only true once nothing is left.
      left: leftAt && { at: isoTime(leftAt), gone: other === null },
      me: {
        name: person.name,
        nickname: person.partner_nickname,
        cat: person.cat,
        paused_at: person.paused_at && isoTime(person.paused_at),
        line: lineOf(person, phones),
        last_ok_at: myPhone?.last_ok_at ? isoTime(myPhone.last_ok_at) : null,
        automations: { made: mine.length, working: mine.filter((one) => one.first_used_at).length },
      },
      partner: partner && {
        name: partner.name,
        cat: partner.cat,
        paused_at: partner.paused_at && isoTime(partner.paused_at),
        line: lineOf(partner, phones),
      },
      // Kinds this version does not know are left out instead of breaking the answer.
      notices: lists.flat()
        .filter((notice) => Object.hasOwn(NOTICE_KINDS, notice.kind))
        .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
        .map((notice) => shown(notice, person, partner)),
      posts: {
        unopened: shownNow.slice(0, unopened.length),
        from_partner: shownNow.slice(unopened.length, unopened.length + fromPartner.length)[0] ?? null,
        from_me: shownNow.slice(unopened.length + fromPartner.length)[0] ?? null,
      },
    });
  }

  // Posts stay until the one who sent them removes them, one by one in here, or all of them with "leave".
  async function remove(request: Request, body: any): Promise<Response> {
    const person = await whoIsCalling(request, body);
    const id = readId(body.id);
    if (await storage.removeNotice(id, person.id)) return answer(200, { ok: true });
    const mine = await storage.findPost(id);
    if (mine?.person_id !== person.id) throw new Refusal(404, "not_found", "That one is not there any more.");
    // The picture goes first. If that fails, the post is still there and the person can try again.
    if (mine!.type === "picture") await pictures.remove([picturePath(mine!)]);
    await storage.removePost(id, person.id);
    return answer(200, { ok: true });
  }

  // ------------------------------------------------------------- delete everything

  // Each step can be done twice, so whatever breaks in the middle, the next try goes on from there. The
  // order is on purpose:
  //   1. Write down that this person leaves. From here on nobody sees anything of them, and it is never forgotten.
  //   2. The picture files. They lie outside the tables, so they have to go while the person can still be found.
  //   3. Tell the row of the partner. After step 4 nobody would know any more why the other chair is empty.
  //   4. The person. The tables take their notices, posts, phones, keys and places along in the same moment.
  //   5. Only then the notification. "Their things are gone" is true by now, and only one caller gets here.
  async function clearAway(person: Person): Promise<void> {
    if (!person.leaving_at) await storage.updatePerson(person.id, { leaving_at: time() });
    await clearPictures(pictureFolder({ pair_id: person.pair_id, person_id: person.id }));
    const other = await otherOf(person);
    if (!other) {
      await storage.deletePair(person.pair_id);
    } else {
      const words = wordsForLeft(other.partner_nickname ?? person.name);
      await storage.updatePerson(other.id, { partner_left_at: time(), partner_nickname: null });
      const mine = await storage.removePerson(person.id);
      // Two who leave at the same moment each see the other one. The last of them closes the door.
      if ((await storage.listPeople(person.pair_id)).length === 0) await storage.deletePair(person.pair_id);
      else if (mine && !other.leaving_at) {
        const payload = notification({ id: crypto.randomUUID(), kind: "left", created_at: time() }, words, "");
        await ringPhones(other, payload, POST_WAITS).catch(logged);
      }
    }
    // A picture that was still on its way in while all this went on.
    await clearPictures(pictureFolder({ pair_id: person.pair_id, person_id: person.id })).catch(logged);
    const counted = ["notice", "post"].map((what) => nameOfUse(what, person.id));
    await storage.forgetUses(await Promise.all(counted)).catch(logged);
  }

  // The store is asked again until it says that nothing is left.
  async function clearPictures(folder: string): Promise<void> {
    const page = 100;
    for (let i = 0; i < 100; i++) {
      const found = await pictures.list(folder, page);
      if (found.length === 0) return;
      await pictures.remove(found);
    }
    throw new Error("the picture store still shows pictures after many tries");
  }

  async function leave(request: Request, body: any): Promise<Response> {
    const person = await whoIsCalling(request, body);
    // If this first step fails, nothing has changed. After it, only the whole truth will do.
    if (!person.leaving_at) {
      person.leaving_at = time();
      await storage.updatePerson(person.id, { leaving_at: person.leaving_at });
    }
    try {
      await clearAway(person);
    } catch (error) {
      logged(error);
      throw new Refusal(503, "leave_unfinished", "Not everything is gone yet. Try again.");
    }
    return answer(200, { ok: true, gone: true });
  }

  // ------------------------------------------------------------- old things go by themselves

  // There is no clock in here that rings at night. Whenever somebody opens the app, what is too old goes,
  // at most once an hour for each running copy of the post office.
  let nextCleanUp = 0;
  async function cleanUp(): Promise<void> {
    if (now() < nextCleanUp) return;
    nextCleanUp = now() + HOUR * 1000;
    await storage.forgetOld({
      notices: time(-LIMITS.noticeDays * DAY),
      phones: time(-LIMITS.deadPhoneDays * DAY),
      codes: time(-LIMITS.oldCodeDays * DAY),
      waiting: time(-LIMITS.waitingDays * DAY),
      uses: time(-DAY),
    });
    // Whoever started to leave and got stuck in the middle. Not the ones who are at it right now.
    for (const person of await storage.listLeaving(time(-5 * MINUTE), 5)) await clearAway(person).catch(logged);
  }

  const ACTIONS: Record<string, (request: Request, body: any) => Promise<Response>> = {
    start,
    invite,
    join,
    me,
    phone,
    home,
    say,
    post,
    kept,
    seen,
    remove,
    leave,
    automations,
    automation_add: automationAdd,
    automation_key: automationKey,
    automation_remove: automationRemove,
    place_add: placeAdd,
    place_remove: placeRemove,
  };

  return async function handle(request: Request): Promise<Response> {
    try {
      const url = new URL(request.url);
      const named = ["token", "key"].some((name) => url.searchParams.has(name));
      if (named || [TOKEN_PREFIX, KEY_PREFIX].some((start) => request.url.includes(start))) {
        throw new Refusal(400, "token_in_address", "Never put the secret key in the address. Send it in the JSON body.");
      }
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: ANSWER_HEADERS });
      brake(request);
      if (request.method === "GET") {
        const checks = await health();
        const ok = Object.values(checks).every((check) => check === "ok");
        return answer(ok ? 200 : 503, { ok, post_office: ok ? "open" : "not ready", checks, push_public_key: publicKey });
      }
      if (request.method !== "POST") throw new Refusal(405, "not_post", "Use POST. In Shortcuts, set Method to POST.");

      const tooLong = new Refusal(413, "too_long", "The message is too long.");
      const text = await readBody(request, LIMITS.bodyBytes);
      if (text === null) throw tooLong;
      let body: any;
      try {
        body = JSON.parse(text);
      } catch {
        body = null;
      }
      // Only a picture needs that much room.
      const roomy = body?.action === "post" && body.type === "picture";
      if (text.length > LIMITS.bodyCharacters && !roomy) throw tooLong;
      if (typeof body !== "object" || body === null || Array.isArray(body)) {
        throw new Refusal(400, "not_json", "The body is not JSON. In Shortcuts, set Request Body to JSON.");
      }
      // Field names typed on a phone often start with a capital letter or end with a space.
      body = Object.fromEntries(Object.entries(body).map(([name, value]) => [name.trim().toLowerCase(), value]));

      // A Shortcut sends only its key.
      if (body.key !== undefined && body.action === undefined) return await ring(request, body);
      const action = body.action ?? (body.kind === undefined ? "" : "say");
      if (typeof action !== "string" || !Object.hasOwn(ACTIONS, action)) {
        throw new Refusal(400, "bad_action", 'Send a "key", or an "action" the post office knows.');
      }
      const reply = await ACTIONS[action](request, body);
      if (action === "home") {
        const work = cleanUp().catch(logged);
        if (parts.later) parts.later(work);
        else await work;
      }
      return reply;
    } catch (error) {
      if (error instanceof Refusal) return answer(error.status, { ok: false, code: error.code, error: error.message });
      logged(error);
      return answer(500, { ok: false, code: "office_problem", error: "The post office had a problem on its side. Its log says why." });
    }
  };
}

// ---------------------------------------------------------------------------
// Storage in Supabase, over its REST interface
// ---------------------------------------------------------------------------

// The newest columns of each table, so that opening the address also shows when only an old schema.sql ran.
const TABLES = {
  pairs: "id,completed_at",
  people: "id,places,leaving_at,partner_left_at",
  phones: "id",
  notices: "id",
  posts: "id,seen",
  automations: "id",
  uses: "id",
};

export function restStorage(options: { url: string; headers: Record<string, string>; fetchFn?: typeof fetch }): PostOfficeStorage {
  const { url, headers, fetchFn = fetch } = options;

  // Answers with the rows, or with null when a unique value was already taken.
  async function ask(
    method: string,
    table: string,
    query: Record<string, string> | string[][],
    body?: unknown,
    prefer = "return=representation",
  ): Promise<any[] | null> {
    const address = `${url.replace(/\/+$/, "")}/rest/v1/${table}?${new URLSearchParams(query)}`;
    const reply = await fetchFn(address, {
      method,
      headers: { ...headers, "Content-Type": "application/json", "Prefer": prefer },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    const text = await reply.text();
    if (reply.ok) return text ? JSON.parse(text) : [];
    if (reply.status === 409 && text.includes("23505")) return null;
    // Only the code and the message. The details can repeat what was in the row.
    let reason = "";
    try {
      const { code, message } = JSON.parse(text);
      reason = `${code ?? ""} ${message ?? ""}`.trim();
    } catch {
      // Not from the database itself. The status says enough.
    }
    throw new Error(`database answered ${reply.status} on ${method} ${table}: ${reason.slice(0, 200)}`);
  }

  async function call(...request: Parameters<typeof ask>): Promise<any[]> {
    const rows = await ask(...request);
    if (rows === null) throw new Error(`database says already taken on ${request[0]} ${request[1]}`);
    return rows;
  }

  return {
    async addPair(row) {
      return (await call("POST", "pairs", {}, row))[0];
    },
    async updatePair(id, patch) {
      await call("PATCH", "pairs", { id: `eq.${id}` }, patch);
    },
    async deletePair(id) {
      return (await call("DELETE", "pairs", { id: `eq.${id}` })).length > 0;
    },
    async findInvite(inviteHash) {
      return (await call("GET", "pairs", { invite_hash: `eq.${inviteHash}`, limit: "1" }))[0] ?? null;
    },
    async claimInvite(inviteHash, now) {
      const query = { invite_hash: `eq.${inviteHash}`, invite_expires_at: `gt.${now}` };
      return (await call("PATCH", "pairs", query, { invite_hash: null, invite_expires_at: null, completed_at: now }))[0] ?? null;
    },

    async addPerson(row) {
      return (await ask("POST", "people", {}, row))?.[0] ?? null;
    },
    async updatePerson(id, patch) {
      await call("PATCH", "people", { id: `eq.${id}` }, patch);
    },
    async findPersonByTokenHash(hash) {
      return (await call("GET", "people", { token_hash: `eq.${hash}`, limit: "1" }))[0] ?? null;
    },
    async findPerson(id) {
      return (await call("GET", "people", { id: `eq.${id}`, limit: "1" }))[0] ?? null;
    },
    listPeople(pairId) {
      return call("GET", "people", { pair_id: `eq.${pairId}`, order: "seat.asc" });
    },
    async removePerson(id) {
      return (await call("DELETE", "people", { id: `eq.${id}` })).length > 0;
    },
    listLeaving(before, limit) {
      return call("GET", "people", { leaving_at: `lt.${before}`, limit: String(limit) });
    },

    async findPhoneByEndpoint(endpointHash) {
      return (await call("GET", "phones", { endpoint_hash: `eq.${endpointHash}`, limit: "1" }))[0] ?? null;
    },
    async savePhone(row) {
      // created_at and last_ok_at stay as they are when the phone is only checking in again.
      const { person_id, subscription, endpoint_hash, dead_at } = row;
      const known = { person_id, subscription, endpoint_hash, dead_at };
      await call("POST", "phones", { on_conflict: "endpoint_hash" }, known, "return=representation,resolution=merge-duplicates");
      await call("DELETE", "phones", { person_id: `eq.${row.person_id}`, endpoint_hash: `neq.${row.endpoint_hash}` });
    },
    async updatePhone(id, patch) {
      await call("PATCH", "phones", { id: `eq.${id}` }, patch);
    },
    listPhones(personIds) {
      return call("GET", "phones", { person_id: `in.(${personIds.join(",")})`, order: "created_at.desc" });
    },

    async addNotice(row) {
      return (await call("POST", "notices", {}, row))[0];
    },
    async setDelivery(noticeId, delivery) {
      await call("PATCH", "notices", { id: `eq.${noticeId}` }, { delivery });
    },
    listNotices(personId, since, limit) {
      return call("GET", "notices", { person_id: `eq.${personId}`, created_at: `gte.${since}`, order: "created_at.desc", limit: String(limit) });
    },
    async removeNotice(id, personId) {
      return (await call("DELETE", "notices", { id: `eq.${id}`, person_id: `eq.${personId}` })).length > 0;
    },

    async addPost(row) {
      return (await ask("POST", "posts", {}, row))?.[0] ?? null;
    },
    async findPost(id) {
      return (await call("GET", "posts", { id: `eq.${id}`, limit: "1" }))[0] ?? null;
    },
    listPosts({ pair_id, by, type, unopened, since, before, limit }) {
      return call("GET", "posts", [
        ["pair_id", `eq.${pair_id}`],
        ...(by ? [["person_id", `eq.${by}`]] : []),
        ...(type ? [["type", `eq.${type}`]] : []),
        ...(unopened ? [["seen", "is.false"]] : []),
        ...(since ? [["created_at", `gte.${since}`]] : []),
        // Two posts of the same moment: better the same one twice than one that is never shown. The app sorts it out.
        ...(before ? [["created_at", `lte.${before.at}`], ["id", `neq.${before.id}`]] : []),
        ["order", "created_at.desc,id.desc"],
        ["limit", String(limit)],
      ]);
    },
    async hasPictures(most, pairId) {
      // Is there one at this place in the row? The database never answers with more than 1000 rows, so counting them would lie.
      const query = { select: "id", type: "eq.picture", ...(pairId ? { pair_id: `eq.${pairId}` } : {}), order: "id.asc", offset: String(most - 1), limit: "1" };
      return (await call("GET", "posts", query)).length > 0;
    },
    async markPostsSeen(ids, pairId, readerId) {
      const query = { id: `in.(${ids.join(",")})`, pair_id: `eq.${pairId}`, person_id: `neq.${readerId}` };
      await call("PATCH", "posts", query, { seen: true });
    },
    async removePost(id, personId) {
      return (await call("DELETE", "posts", { id: `eq.${id}`, person_id: `eq.${personId}` })).length > 0;
    },

    async addAutomation(row) {
      return (await ask("POST", "automations", {}, row))?.[0] ?? null;
    },
    listAutomations(personId) {
      return call("GET", "automations", { person_id: `eq.${personId}`, order: "created_at.asc" });
    },
    async findAutomationByKeyHash(keyHash) {
      return (await call("GET", "automations", { key_hash: `eq.${keyHash}`, limit: "1" }))[0] ?? null;
    },
    async updateAutomation(id, personId, patch) {
      return (await call("PATCH", "automations", { id: `eq.${id}`, person_id: `eq.${personId}` }, patch))[0] ?? null;
    },
    async claimAutomation({ id, key_hash, last_used_at }, patch) {
      const query = {
        id: `eq.${id}`,
        key_hash: `eq.${key_hash}`,
        last_used_at: last_used_at === null ? "is.null" : `eq.${last_used_at}`,
      };
      return (await call("PATCH", "automations", query, patch)).length > 0;
    },
    async removeAutomation(id, personId) {
      return (await call("DELETE", "automations", { id: `eq.${id}`, person_id: `eq.${personId}` })).length > 0;
    },
    async removeAutomationsOfPlace(personId, place) {
      return (await call("DELETE", "automations", { person_id: `eq.${personId}`, place: `eq.${place}` })).length;
    },

    async addUse(row) {
      return (await call("POST", "uses", {}, row))[0].id;
    },
    async listUses(who, since, limit) {
      const query = { select: "created_at", who: `eq.${who}`, created_at: `gte.${since}`, order: "created_at.desc", limit: String(limit) };
      return (await call("GET", "uses", query)).map((row) => row.created_at);
    },
    async removeUse(id) {
      await call("DELETE", "uses", { id: `eq.${id}` });
    },
    async forgetUses(who) {
      await call("DELETE", "uses", { who: `in.(${who.join(",")})` }, undefined, "return=minimal");
    },

    async forgetOld({ notices, phones, codes, waiting, uses }) {
      const forget = (table: string, query: Record<string, string>) => call("DELETE", table, query, undefined, "return=minimal");
      await Promise.all([
        forget("notices", { created_at: `lt.${notices}` }),
        forget("phones", { dead_at: `lt.${phones}` }),
        call("PATCH", "pairs", { invite_expires_at: `lt.${codes}`, invite_hash: "not.is.null" }, { invite_hash: null }, "return=minimal"),
        forget("pairs", { completed_at: "is.null", invite_expires_at: `lt.${waiting}` }),
        forget("uses", { created_at: `lt.${uses}` }),
      ]);
    },

    async ping() {
      await Promise.all(Object.entries(TABLES).map(([table, select]) => call("GET", table, { select, limit: "1" })));
    },
  };
}

// ---------------------------------------------------------------------------
// The pictures in Supabase Storage, over its REST interface
// ---------------------------------------------------------------------------

const BUCKET = "pictures";

export function supabasePictures(options: { url: string; headers: Record<string, string>; fetchFn?: typeof fetch }): PictureStore {
  const { headers, fetchFn = fetch } = options;
  const base = `${options.url.replace(/\/+$/, "")}/storage/v1`;
  // The official client sends the same key in both headers here, so this does too.
  const keys = { Authorization: `Bearer ${headers.apikey}`, ...headers };

  async function ask(method: string, path: string, body?: Bytes | object, more: Record<string, string> = {}): Promise<any> {
    const raw = body instanceof Uint8Array;
    const reply = await fetchFn(base + path, {
      method,
      headers: { ...keys, ...(raw || !body ? {} : { "Content-Type": "application/json" }), ...more },
      body: (raw || !body ? body : JSON.stringify(body)) as BodyInit | undefined,
      signal: AbortSignal.timeout(20_000),
    });
    const text = await reply.text();
    let said: any = null;
    try {
      said = JSON.parse(text);
    } catch {
      // Not from the store itself. The status says enough.
    }
    if (reply.ok) return said;
    // The store says "it is there already" with 409, or with 400 and the number in the text.
    if (reply.status === 409 || String(said?.statusCode) === "409") return "taken";
    throw new Error(`picture store answered ${reply.status} on ${method}: ${String(said?.error ?? said?.code ?? "").slice(0, 100)}`);
  }

  return {
    async put(path, picture) {
      // A path belongs to one post for ever. Taken means an earlier try of the same post got this far.
      await ask("POST", `/object/${BUCKET}/${path}`, picture, { "Content-Type": "image/jpeg", "Cache-Control": "max-age=3600", "x-upsert": "false" });
    },
    async links(paths, seconds) {
      const signed = await ask("POST", `/object/sign/${BUCKET}`, { expiresIn: seconds, paths });
      const good = (Array.isArray(signed) ? signed : []).filter((one) => typeof one?.signedURL === "string" && paths.includes(one.path));
      return Object.fromEntries(good.map((one) => [one.path, base + one.signedURL]));
    },
    async list(folder, limit) {
      const found = await ask("POST", `/object/list/${BUCKET}`, { prefix: folder, limit, offset: 0 });
      if (!Array.isArray(found)) throw new Error("the picture store did not answer with a list");
      return found.map((one) => `${folder}/${one.name}`);
    },
    async remove(paths) {
      await ask("DELETE", `/object/${BUCKET}`, { prefixes: paths });
    },
    async ping() {
      const bucket = await ask("GET", `/bucket/${BUCKET}`);
      if (bucket?.public !== false) throw new Error("the picture store is not private");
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
  const supabase = { url: env("SUPABASE_URL") ?? "", headers: databaseHeaders(env) ?? {}, fetchFn };
  const storage = restStorage(supabase);
  const pictures = supabasePictures(supabase);

  return createPostOffice({
    storage,
    pictures,
    publicKey: vapid.publicKey,
    // A secret the function already has. It saves one more setting, and it never leaves the hash.
    callerSalt: vapid.privateKey,
    later: typeof EdgeRuntime === "undefined" ? undefined : (work) => EdgeRuntime.waitUntil(work),
    push: (subscription, payload, ttlSeconds) => sendWebPush({ subscription, payload, vapid, ttlSeconds, fetchFn }),
    async health() {
      const missing = ["VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY"].filter((name) => !env(name));
      const check = async (work: () => Promise<void>, problem: string) => {
        try {
          await work();
          return "ok";
        } catch (error) {
          logged(error);
          return problem;
        }
      };
      const [database, store] = await Promise.all([
        check(storage.ping, "cannot read the tables. Did schema.sql run?"),
        check(pictures.ping, "cannot open the private bucket for pictures. Did schema.sql run?"),
      ]);
      return {
        push_keys: missing.length ? `missing: ${missing.join(", ")}` : await pushKeysProblem(vapid) ?? "ok",
        push_contact: /^(https:\/\/|mailto:)\S+\.\S+$/.test(vapid.subject)
          ? "ok"
          : "VAPID_SUBJECT has to start with https:// or mailto:",
        database,
        pictures: store,
      };
    },
  });
}

// On Supabase this starts the function. In Node there is no Deno, so the tests can import the file.
// The settings are read on every call, so a secret that was corrected is used right away.
if (typeof Deno !== "undefined" && typeof Deno.serve === "function") {
  Deno.serve((request: Request) => postOfficeFromEnvironment((name) => Deno.env.get(name))(request));
}
