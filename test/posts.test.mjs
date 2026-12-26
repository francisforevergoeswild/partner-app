// "Thought of you": a quote, a song, a picture. First the post office, then what the app does with them.

import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { cleanJpeg, fromBase64Url, LIMITS, POST_TYPES, wordsForPost } from "../supabase/functions/notice/index.ts";
import { base64, JPEG, jpegBytes, piece, setUp, withPieces } from "./helpers.mjs";
import * as app from "../js/jpeg.js";
import { createLinks, createSending, homePosts, MOST, songLink, tidy, TYPES } from "../js/posts.js";
import { lightEnough, LONGEST_SIDE, MOST_BYTES } from "../js/picture.js";
import { createOffice } from "../js/api.js";

const QUOTE = { type: "quote", text: "The moon over there is the same one.", from: "A postcard" };
const SONG = { type: "song", title: "Slow Boat", artist: "The Paper Kites Club", link: "https://music.example/track/1?a=b", words: "The second verse is us." };
const PICTURE = { type: "picture", picture: JPEG, words: "I took this picture for you" };

async function two(options) {
  const office = setUp();
  const people = await office.pair(options);
  const send = (person, given) => office.post({ action: "post", token: person.token, ...given });
  const kept = (person, given = {}) => office.post({ action: "kept", token: person.token, ...given });
  const seen = (person, ids) => office.post({ action: "seen", token: person.token, ids });
  const remove = (person, id) => office.post({ action: "remove", token: person.token, id });
  return { ...office, ...people, send, kept, seen, remove };
}

// ---------------------------------------------------------------- keeping and showing

test("a quote, a song and a picture come back to both people with everything in them", async () => {
  const { a, b, send, kept, home, clock, pictures } = await two();
  for (const given of [QUOTE, SONG, PICTURE]) {
    clock.now += 1000;
    const sent = await send(a, given);
    assert.equal(sent.status, 201, sent.error);
    assert.equal(sent.sent_to_phone, true);
  }
  for (const [person, mine] of [[a, true], [b, false]]) {
    const { posts, next } = await kept(person);
    assert.equal(next, null);
    assert.deepEqual(posts.map((one) => one.type), ["picture", "song", "quote"], "newest first");
    assert.ok(posts.every((one) => one.mine === mine));
    const [picture, song, quote] = posts;
    assert.deepEqual([quote.text, quote.from], [QUOTE.text, QUOTE.from]);
    assert.deepEqual([song.title, song.artist, song.link, song.words], [SONG.title, SONG.artist, SONG.link, SONG.words]);
    assert.deepEqual([picture.words, picture.width, picture.height], [PICTURE.words, 8, 6]);
    assert.deepEqual(pictures.open(picture.link), jpegBytes());
    assert.equal(picture.link_until, "2026-12-25T10:00:03.000Z");
  }
  const mine = await home(a);
  const theirs = await home(b);
  assert.deepEqual([mine.posts.unopened, mine.posts.from_partner, mine.posts.from_me.type], [[], null, "picture"]);
  assert.deepEqual([theirs.posts.unopened.map((one) => one.type), theirs.posts.from_partner.type, theirs.posts.from_me], [["picture", "song", "quote"], "picture", null]);
  assert.ok(pictures.open(theirs.posts.unopened[0].link));
});

test("what can be left out can be left out", async () => {
  const { a, send } = await two();
  const quote = await send(a, { type: "quote", text: "Hi", from: "  " });
  assert.equal(quote.post.from, null);
  const song = await send(a, { type: "song", title: "Hi", artist: "", link: null });
  assert.deepEqual([song.post.artist, song.post.link, song.post.words], [null, null, null]);
  assert.equal((await send(a, { type: "picture", picture: JPEG })).post.words, null);
});

test("every field has an end, counted in whole characters", async () => {
  const { a, send } = await two();
  const ends = [
    [QUOTE, "text", LIMITS.quoteMax, 500], [QUOTE, "from", LIMITS.quoteFromMax, 80],
    [SONG, "title", LIMITS.songMax, 120], [SONG, "artist", LIMITS.artistMax, 80], [SONG, "words", LIMITS.wordsMax, 200], [PICTURE, "words", LIMITS.wordsMax, 200],
  ];
  for (const [given, field, most, ordered] of ends) {
    assert.equal(most, ordered, `the limit of the order for ${field}`);
    const good = await send(a, { ...given, [field]: "\u{1F319}".repeat(most) });
    assert.equal(good.status, 201, `${given.type} ${field}: ${good.error}`);
    assert.equal((await send(a, { ...given, [field]: "\u{1F319}".repeat(most + 1) })).code, "too_long", `${given.type} ${field}`);
  }
  const link = (length) => `https://music.example/${"x".repeat(length - 22)}`;
  assert.equal((await send(a, { ...SONG, link: link(300) })).status, 201);
  assert.equal((await send(a, { ...SONG, link: link(301) })).code, "too_long");
  for (const [given, field] of [[QUOTE, "text"], [SONG, "title"]]) {
    for (const nothing of [undefined, null, "", " \n ", 7, {}]) assert.equal((await send(a, { ...given, [field]: nothing })).code, "missing_text", `${field} ${nothing}`);
  }
  for (const type of [undefined, "film", "constructor", 1]) assert.equal((await send(a, { ...QUOTE, type })).code, "bad_type");
});

test("only an https link is taken, and it stays text", async () => {
  const { a, send } = await two();
  const bad = ["http://music.example/1", "javascript:alert(1)", "data:text/html,hi", "music.example/1", "ftp://music.example", "https://", "https://localhost/1",
    "https://music.example@evil.example/", "https://a:b@example.com/", "https://music.example/a b", "HTTPS", 7];
  for (const link of bad) {
    const reply = await send(a, { ...SONG, link });
    assert.ok(["bad_link", "missing_text"].includes(reply.code), String(link));
    assert.equal(songLink(String(link)), null, `the app refuses ${link} too`);
  }
  const reply = await send(a, { ...SONG, link: " https://Open.Music.example/track/1?si=2#x " });
  assert.equal(reply.post.link, "https://open.music.example/track/1?si=2#x");
  assert.deepEqual(songLink(reply.post.link), { href: reply.post.link, host: "open.music.example" });
  assert.equal(songLink("https://xn--80ak6aa92e.example/").host, "xn--80ak6aa92e.example", "letters that look like others are shown as what they are");
});

test("HTML stays plain text, and the lines of a poem stay lines", async () => {
  const { a, b, send, kept } = await two();
  const html = "<img src=x onerror=alert(1)> & <b>\"hi\"</b>";
  await send(a, { type: "quote", text: html, from: html });
  await send(a, { type: "song", title: html, artist: html, words: html });
  await send(a, { ...PICTURE, words: html });
  const { posts } = await kept(b);
  for (const one of posts) for (const field of ["text", "from", "title", "artist", "words"]) if (field in one) assert.equal(one[field], html, `${one.type} ${field}`);

  const poem = " One  line \r\n\r\n\r\n\r\n and\tanother\u202e \u0000";
  const reply = await send(a, { type: "quote", text: poem, from: "two\nlines" });
  assert.deepEqual([reply.post.text, reply.post.from], ["One line\n\nand another", "two lines"]);
  assert.equal(tidy(" One  line \r\n\r\n\r\n\r\n and\tanother "), reply.post.text, "the app shows the same before it is sent");
});

// ---------------------------------------------------------------- pictures

test("what is not a JPEG, or not a whole one, is refused and not stored", async () => {
  const { a, send, kept, pictures } = await two();
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  const bad = [png, Buffer.from("<svg onload=alert(1)>"), Buffer.from("\xff\xd8\xff\xe0hello", "latin1"), jpegBytes().subarray(0, 200), jpegBytes().subarray(0, -2), Buffer.from([0xff, 0xd8, 0xff, 0xd9])];
  for (const bytes of bad) assert.equal((await send(a, { type: "picture", picture: base64(bytes) })).code, "bad_picture", base64(bytes).slice(0, 20));
  for (const picture of ["%%%", "not base64!"]) assert.equal((await send(a, { type: "picture", picture })).code, "bad_picture");
  for (const picture of [undefined, null, "", 5, {}]) assert.equal((await send(a, { type: "picture", picture })).code, "missing_picture");
  assert.equal(pictures.files.size, 0);
  assert.deepEqual((await kept(a)).posts, []);
});

// A JPEG with a drawing of this many bytes. Long enough for the limits, and still a whole file.
function heavy(length) {
  const small = jpegBytes();
  return new Uint8Array(Buffer.concat([small.subarray(0, -2), Buffer.alloc(length - small.length), small.subarray(-2)]));
}

test("a picture that is too heavy or too wide is refused, and only a picture may be long", async () => {
  const { a, send, post, pictures } = await two();
  assert.equal(LIMITS.pictureBytes, 500 * 1024);
  assert.equal((await send(a, { type: "picture", picture: base64(heavy(500 * 1024)) })).status, 201);
  assert.equal((await send(a, { type: "picture", picture: base64(heavy(500 * 1024 + 1)) })).code, "picture_too_large");
  assert.equal((await send(a, { type: "picture", picture: "A".repeat(1_000_000) })).code, "too_long");

  const wide = jpegBytes();
  const size = Buffer.from(wide).indexOf(Buffer.from([0xff, 0xc0]));
  wide.set([LIMITS.pictureSide >> 8, LIMITS.pictureSide & 255], size + 7);
  assert.equal((await send(a, { type: "picture", picture: base64(wide) })).status, 201);
  wide.set([(LIMITS.pictureSide + 1) >> 8, (LIMITS.pictureSide + 1) & 255], size + 7);
  assert.equal((await send(a, { type: "picture", picture: base64(wide) })).code, "picture_too_large");
  assert.equal(pictures.files.size, 2);

  assert.equal((await send(a, { ...QUOTE, more: "x".repeat(9000) })).code, "too_long");
  assert.equal((await post({ action: "home", token: a.token, type: "picture", picture: "x".repeat(9000) })).code, "too_long");
});

test("nothing hidden in a picture gets into the store, and both sides clean the same way", async () => {
  const { a, send, pictures } = await two();
  const position = piece(0xe1, Buffer.from("Exif\0\0MM\0*GPS 12.345 N 98.765 W"));
  const plain = jpegBytes();
  const hidden = {
    position: withPieces(plain, position),
    "a position behind the first block": new Uint8Array(Buffer.concat([plain.subarray(0, 20), position, plain.subarray(20)])),
    "a note and a color profile": withPieces(plain, piece(0xfe, Buffer.from("GPS note")), piece(0xe2, Buffer.from("ICC_PROFILE\0GPS"))),
    "something behind the end": new Uint8Array(Buffer.concat([plain, Buffer.from("GPS behind the end"), plain])),
    "a small copy in the first block": withPieces(plain, piece(0xe0, Buffer.from("JFXX\0\x10GPS small copy"))),
    "filling before a block": withPieces(plain, Buffer.from([0xff]), position),
  };
  for (const [name, bytes] of Object.entries(hidden)) {
    const reply = await send(a, { type: "picture", picture: base64(bytes) });
    assert.equal(reply.status, 201, `${name}: ${reply.error}`);
    assert.deepEqual(pictures.open(reply.post.link), plain, name);
    assert.deepEqual(app.cleanJpeg(bytes), cleanJpeg(bytes), name);
    assert.ok(!Buffer.from(app.cleanJpeg(bytes).bytes).includes("GPS"), name);
  }
  // Whatever the damage: no crash, no endless loop, and the same answer on both sides.
  const whole = hidden.position;
  for (let at = 0; at < whole.length; at++) {
    const broken = whole.slice();
    broken[at] ^= 0xff;
    for (const bytes of [whole.subarray(0, at), broken]) assert.deepEqual(app.cleanJpeg(bytes), cleanJpeg(bytes), `at ${at}`);
  }
  assert.equal(app.toBase64(heavy(30_000)), base64(heavy(30_000)));
  assert.deepEqual(fromBase64Url(app.toBase64(plain)), plain);
});

test("a link to a picture leads to the right one, and runs out after an hour", async () => {
  const { a, b, send, kept, clock, pictures, storage } = await two();
  const asked = [];
  const { links } = pictures;
  pictures.links = (paths, seconds) => {
    asked.push({ paths, seconds });
    return links(paths, seconds);
  };
  const { post } = await send(a, PICTURE);
  const { pair_id, person_id } = await storage.findPost(post.id);
  assert.deepEqual([...pictures.files.keys()], [`${pair_id}/${person_id}/${post.id}.jpg`]);
  const other = await kept(b);
  assert.deepEqual(asked.at(-1), { paths: [`${pair_id}/${person_id}/${post.id}.jpg`], seconds: 3600 });
  assert.ok(pictures.open(other.posts[0].link));
  clock.now += 3600 * 1000;
  assert.equal(pictures.open(other.posts[0].link), null);
  const again = await kept(b, { id: post.id });
  assert.equal(again.posts.length, 1);
  assert.deepEqual(pictures.open(again.posts[0].link), jpegBytes());
  await send(a, QUOTE);
  const before = asked.length;
  await kept(b, { type: "quote" });
  assert.equal(asked.length, before, "no link is made when there is no picture");
});

// ---------------------------------------------------------------- the notification

test("the notification says what kind of thing waits, and nothing of what is in it", async () => {
  const { a, b, send, post, pushed } = await two();
  const secrets = Object.fromEntries(Object.entries({ text: 1, from: 1, title: 1, artist: 1, words: 1 }).map(([name]) => [name, `secret-${name}`]));
  for (const type of Object.keys(POST_TYPES)) {
    pushed.length = 0;
    await send(a, { type, ...secrets, link: "https://secret.example/", picture: JPEG });
    assert.equal(pushed.length, 1);
    const { title, body, endpoint, waitSeconds, kind } = pushed[0];
    assert.deepEqual([title, body, kind, waitSeconds], [`Your Bean thought of you: a ${type}.`, "", "post", 24 * 3600]);
    assert.equal(endpoint, b.subscription.endpoint);
    assert.ok(!/secret|https?:\/\/(?!web\.push)/.test(JSON.stringify(pushed[0])), JSON.stringify(pushed[0]));
  }
  await post({ action: "me", token: b.token, nickname: "" });
  await send(a, QUOTE);
  assert.equal(pushed.at(-1).title, "Sam thought of you: a quote.");
  assert.equal(wordsForPost("song", "Mochi", "Sam").text, "Your Mochi thought of you: a song.");
});

test("without a phone the post is there all the same, and the sender hears the truth", async () => {
  const { a, b, send, home } = await two({ phones: false });
  assert.equal((await send(a, QUOTE)).sent_to_phone, false);
  assert.equal((await home(b)).posts.unopened.length, 1);
});

// ---------------------------------------------------------------- pages and the filter

test("what was kept comes in pages, newest first, with nothing twice and nothing left out", async () => {
  const { a, b, send, kept, clock } = await two();
  const ids = [];
  for (let i = 0; i < 45; i++) {
    if (i % 10 === 0) clock.now += 25 * 3600 * 1000;
    if (i % 3) clock.now += 1000; // some of them at the very same moment
    const reply = await send(i % 2 ? a : b, i % 5 ? QUOTE : SONG);
    assert.equal(reply.status, 201, reply.error);
    ids.push(reply.post.id);
  }
  for (const [given, expected] of [[{}, ids], [{ type: "song" }, ids.filter((_, i) => i % 5 === 0)], [{ type: "picture" }, []]]) {
    const found = [];
    const times = [];
    let next;
    let pages = 0;
    do {
      const page = await kept(a, { ...given, ...(next ? { after: next } : {}) });
      assert.equal(page.status, 200, page.error);
      assert.ok(page.posts.length <= LIMITS.postsPerPage);
      found.push(...page.posts.map((one) => one.id));
      times.push(...page.posts.map((one) => one.at));
      next = page.next;
      pages++;
    } while (next && pages < 9);
    assert.deepEqual([...new Set(found)].sort(), [...expected].sort());
    assert.equal(pages, Math.max(1, Math.ceil(expected.length / LIMITS.postsPerPage)));
    assert.deepEqual(times, times.toSorted().reverse());
  }
  assert.equal((await kept(a)).posts.length, 20);
  for (const after of ["", "2", 7, "2026-12-25T09:00:00.000Z", `2026-99-25T09:00:00.000Z_${randomUUID()}`, `x_${randomUUID()}`, "2026-12-25T09:00:00.000Z_x&pair_id=eq.1"]) {
    assert.ok(["bad_page", "not_found"].includes((await kept(a, { after })).code), String(after));
  }
  assert.equal((await kept(a, { type: "film" })).code, "bad_type");
});

// ---------------------------------------------------------------- opened, and who hears about it

test("opening works only for what was sent to me, and nobody writes down when", async () => {
  const { a, b, send, seen, home, kept, storage, clock } = await two();
  const { post } = await send(a, QUOTE);
  assert.equal((await seen(a, [post.id])).ok, true);
  assert.equal((await storage.findPost(post.id)).seen, false, "my own post is not opened by me");
  assert.equal((await kept(b)).posts[0].is_new, true);
  const before = JSON.stringify(storage);
  clock.now = Date.parse("2027-03-04T05:06:07Z");
  await seen(b, [post.id, randomUUID()]);
  assert.equal((await storage.findPost(post.id)).seen, true);
  assert.equal(JSON.stringify(storage), before.replace('"seen":false', '"seen":true'), "nothing else is kept about it, not even the time");
  const now = await home(b);
  assert.deepEqual([now.posts.unopened, now.posts.from_partner.is_new], [[], false]);
  for (const ids of [undefined, "x", [], {}]) assert.equal((await seen(b, ids)).ok, true);
  assert.equal((await seen(b, ["x"])).code, "not_found");
});

test("the one who sent it never finds out whether it was opened", async () => {
  const { a, b, send, seen, home, kept } = await two();
  const id = randomUUID();
  const sent = await send(a, { ...PICTURE, id });
  // The links are new every time, with or without somebody opening anything.
  const all = async () => JSON.stringify([await home(a), await kept(a), await kept(a, { id }), await send(a, { ...PICTURE, id })], (name, value) => (name === "link" ? 0 : value));
  const before = await all();
  await seen(b, [id]);
  assert.equal(await all(), before);
  assert.ok(!/"seen|is_new|opened"/.test(JSON.stringify(sent.post)) && !("is_new" in (await kept(a)).posts[0]));
});

test("the home screen gets at most five new ones, the newest", async () => {
  const { a, b, send, seen, home, clock } = await two();
  const ids = [];
  for (let i = 0; i < 7; i++) {
    clock.now += 1000;
    ids.unshift((await send(a, { ...QUOTE, text: `Number ${i}` })).post.id);
  }
  assert.deepEqual((await home(b)).posts.unopened.map((one) => one.id), ids.slice(0, 5));
  await seen(b, ids.slice(0, 5));
  assert.deepEqual((await home(b)).posts.unopened.map((one) => one.id), ids.slice(5));
});

// ---------------------------------------------------------------- taking it away

test("only the one who sent it can remove it, and the picture goes with it", async () => {
  const { a, b, send, remove, kept, home, pictures } = await two();
  const { post } = await send(a, PICTURE);
  const other = await send(a, { ...PICTURE, words: "stays" });
  assert.equal((await remove(b, post.id)).code, "not_found");
  assert.equal(pictures.files.size, 2);
  const { link } = (await kept(b)).posts.find((one) => one.id === post.id);
  assert.equal((await remove(a, post.id)).ok, true);
  assert.equal(pictures.open(link), null, "an old link does not bring it back");
  assert.deepEqual([...pictures.files.keys()].map((path) => path.split("/")[2]), [`${other.post.id}.jpg`]);
  for (const person of [a, b]) assert.deepEqual((await kept(person)).posts.map((one) => one.words), ["stays"]);
  assert.equal((await home(b)).posts.unopened.length, 1);
  assert.equal((await remove(a, post.id)).code, "not_found");
});

// ---------------------------------------------------------------- limits and other people

test("twenty in a day, and then tomorrow again", async () => {
  const { a, b, send, clock, storage, tap } = await two();
  assert.equal(LIMITS.postsPerDay, 20);
  const id = randomUUID();
  await send(a, { ...QUOTE, id });
  for (let i = 1; i < 20; i++) assert.equal((await send(a, QUOTE)).status, 201);
  const full = await send(a, QUOTE);
  assert.deepEqual([full.status, full.code], [429, "too_many_posts"]);
  assert.equal((await send(a, { ...QUOTE, id })).status, 200, "one that is there already is not a new one");
  assert.equal((await send(b, QUOTE)).status, 201, "each person counts alone");
  assert.equal((await tap(a, "hello")).ok, true, "and notices count apart from this");
  clock.now += 24 * 3600 * 1000 + 1000;
  assert.equal((await send(a, QUOTE)).status, 201);
  assert.equal((await storage.listPosts({ pair_id: (await storage.findPost(id)).pair_id, limit: 100 })).length, 22);
});

test("the same post sent twice is one post and one notification", async () => {
  const { a, b, send, kept, pushed } = await two();
  pushed.length = 0;
  const id = randomUUID();
  const first = await send(a, { ...PICTURE, id });
  const second = await send(a, { ...PICTURE, id });
  assert.deepEqual([first.status, second.status, second.post.id], [201, 200, id]);
  assert.ok(!("sent_to_phone" in second));
  const other = randomUUID();
  const both = await Promise.all([1, 2, 3].map(() => send(a, { ...QUOTE, id: other })));
  assert.deepEqual(both.map((reply) => reply.post.id), [other, other, other]);
  assert.equal((await kept(b)).posts.length, 2);
  assert.equal(pushed.length, 2);
  assert.equal((await send(b, { ...QUOTE, id })).code, "not_found", "nobody else can use that id");
  assert.equal((await send(a, { ...QUOTE, id: "../x" })).code, "not_found");
});

test("a person in another pair can reach none of it", async () => {
  const { a, pair, send, kept, seen, remove, home, pictures, storage, post } = await two();
  const { a: stranger } = await pair({ first: "Kim", second: "Lee" });
  const { post: picture } = await send(a, PICTURE);
  const asked = [];
  const { links } = pictures;
  pictures.links = (paths, seconds) => {
    asked.push(...paths);
    return links(paths, seconds);
  };
  assert.deepEqual((await kept(stranger)).posts, []);
  assert.equal((await kept(stranger, { id: picture.id })).code, "not_found");
  assert.deepEqual((await kept(stranger, { after: `2030-01-01T00:00:00.000Z_${picture.id}` })).posts, []);
  assert.deepEqual((await home(stranger)).posts, { unopened: [], from_partner: null, from_me: null });
  assert.equal((await remove(stranger, picture.id)).code, "not_found");
  assert.equal((await send(stranger, { ...PICTURE, id: picture.id })).code, "not_found");
  await seen(stranger, [picture.id]);
  assert.equal((await storage.findPost(picture.id)).seen, false);
  assert.deepEqual([asked, pictures.files.size], [[], 1], "not even a link was asked for");
  for (const action of ["post", "kept", "seen"]) {
    assert.equal((await post({ action, ...QUOTE })).code, "no_token");
    assert.equal((await post({ action, ...QUOTE, token: `pa1_${"x".repeat(43)}` })).code, "unknown_token");
  }
});

test("with nobody on the other side there is nothing to send, and nothing is stored", async () => {
  const { post, pictures } = setUp();
  const alone = await post({ action: "start", name: "Sam" });
  assert.equal((await post({ action: "post", token: alone.token, ...PICTURE })).code, "no_partner");
  assert.equal(pictures.files.size, 0);
  assert.deepEqual((await post({ action: "home", token: alone.token })).posts, { unopened: [], from_partner: null, from_me: null });
});

// ---------------------------------------------------------------- the app

test("the app and the post office agree on the kinds and the limits", () => {
  assert.deepEqual(TYPES, Object.keys(POST_TYPES));
  assert.deepEqual(MOST, {
    quote: { text: LIMITS.quoteMax, from: LIMITS.quoteFromMax },
    song: { title: LIMITS.songMax, artist: LIMITS.artistMax, link: LIMITS.linkMax, words: LIMITS.wordsMax },
    picture: { words: LIMITS.wordsMax },
  });
  assert.equal(LONGEST_SIDE, LIMITS.pictureSide);
  assert.ok(MOST_BYTES <= 350 * 1024 && MOST_BYTES < LIMITS.pictureBytes);
  // The largest call the app can make, with the longest words around the picture.
  assert.ok(Math.ceil(MOST_BYTES / 3) * 4 + 5000 < LIMITS.bodyBytes / 2);
});

test("a picture gets lighter step by step, first in quality, then in size", async () => {
  // An encoder that behaves like a real one: more points and more quality make more bytes.
  const encoder = (weight, tried) => async (size, quality) => {
    tried.push([size.width, size.height, quality]);
    return heavy(Math.max(400, Math.round(size.width * size.height * quality * weight)));
  };
  let tried = [];
  const light = await lightEnough({ width: 3024, height: 4032 }, encoder(0.05, tried));
  assert.deepEqual(tried, [[1200, 1600, 0.86]], "the first try is good enough");
  assert.ok(light.bytes.length <= MOST_BYTES);
  tried = [];
  const grainy = await lightEnough({ width: 4032, height: 3024 }, encoder(0.4, tried));
  assert.ok(grainy.bytes.length <= MOST_BYTES);
  assert.ok(tried.length > 5 && tried.every(([width]) => width <= 1600));
  assert.ok(tried.every(([width], i) => i === 0 || width <= tried[i - 1][0]), "never larger again");
  tried = [];
  await lightEnough({ width: 640, height: 480 }, encoder(0.05, tried));
  assert.deepEqual(tried[0].slice(0, 2), [640, 480], "a small picture is not blown up");
  tried = [];
  await assert.rejects(lightEnough({ width: 640, height: 480 }, encoder(90, tried)));
  assert.equal(tried.length, 5, "the same size is not tried twice");
  tried = [];
  await lightEnough({ width: 9000, height: 20 }, encoder(0.05, tried));
  assert.deepEqual(tried[0].slice(0, 2), [1600, 4]);
  await assert.rejects(lightEnough({ width: 800, height: 600 }, async () => new Uint8Array()), "a phone that cannot write a JPEG");
});

test("the app keeps a link while it is good, and asks once it is not", async () => {
  let now = Date.parse("2026-12-25T09:00:00Z");
  const asked = [];
  const at = (minutes) => new Date(now + minutes * 60_000).toISOString();
  const links = createLinks({
    address: "https://project.example/functions/v1/notice", now: () => now,
    ask: async (action, body) => {
      asked.push([action, body]);
      return { posts: [{ id: "1", type: "picture", link: "https://project.example/fresh", link_until: at(60) }] };
    },
  });
  const post = { id: "1", type: "picture", link: "https://project.example/one", link_until: at(60) };
  links.learn([null, { id: "2", type: "song", link: "https://project.example/x", link_until: at(60) }, post]);
  assert.equal(links.of(post), post.link);
  links.learn([{ ...post, link: "https://project.example/two" }]);
  assert.equal(links.of(post), post.link, "the same picture is not loaded again");
  now += 51 * 60_000;
  links.learn([{ ...post, link: "https://project.example/three", link_until: at(60) }]);
  assert.equal(links.of(post), "https://project.example/three", "a new one before the old one runs out");
  now += 61 * 60_000;
  assert.equal(links.of(post), null);
  assert.equal(await links.fresh(post), "https://project.example/fresh");
  assert.deepEqual(asked, [["kept", { id: "1" }]]);
  assert.equal(links.of(post), "https://project.example/fresh");
  assert.equal(links.of({ id: "2" }), null, "the link of a song is not a picture");

  for (const link of ["https://evil.example/1", "https://project.example.evil.example/", "http://project.example/1", "javascript:1", "", null, undefined]) {
    links.learn([{ id: "3", type: "picture", link, link_until: at(60) }]);
    assert.equal(links.of({ id: "3" }), null, `a picture never comes from ${link}`);
  }
});

test("a second try has the same id, and changed words get a new one", () => {
  let n = 0;
  const sending = createSending(() => `id-${++n}`);
  assert.equal(sending.idFor(QUOTE), "id-1");
  assert.equal(sending.idFor({ ...QUOTE }), "id-1");
  assert.equal(sending.idFor({ ...QUOTE, text: "Other" }), "id-2");
  sending.done();
  assert.equal(sending.idFor({ ...QUOTE, text: "Other" }), "id-3", "the same words again, on purpose, are a new post");
});

test("an answer from before this version does not break the home screen", () => {
  for (const home of [undefined, null, {}, { posts: [] }, { posts: null }]) assert.deepEqual(homePosts(home), { unopened: [], from_partner: null, from_me: null });
});

test("a picture on its way tells how far it is, and a problem has the same words as everywhere", async () => {
  const parts = [];
  const answers = [{ ok: true, json: async () => ({ ok: true, post: 1 }) }, { ok: false, json: async () => ({ ok: false, code: "too_many_posts" }) }, null];
  const call = createOffice({ address: "https://office.example/notice", token: () => "secret", fetchFn: () => assert.fail("not this way"), sendFn: async (address, { headers, body, onProgress }) => {
    assert.deepEqual([address, headers["x-person-token"], JSON.parse(body)], ["https://office.example/notice", "secret", { action: "post", type: "picture" }]);
    onProgress(0.5);
    return answers.shift() ?? Promise.reject(new Error("no connection"));
  } });
  const send = () => call("post", { type: "picture" }, { onProgress: (part) => parts.push(part) });
  assert.equal((await send()).post, 1);
  await assert.rejects(send(), { code: "too_many_posts" });
  await assert.rejects(send(), { code: "offline" });
  assert.deepEqual(parts, [0.5, 0.5, 0.5]);
});
