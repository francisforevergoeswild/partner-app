// Screen 6. My partner's cat, the last true thing about them, the notes they sent, and under it my own side.

import { cleanLook } from "../cat.js";
import { note } from "../notes.js";
import { poseOf } from "../pose.js";
import { homePosts } from "../posts.js";
import { errorText, READY_SENTENCES, T } from "../texts.js";
import { when } from "../time.js";
import { agoText, busy, button, cat, doodle, el, face, heading, messageLine } from "../ui.js";

// Mine and my partner's cat both do what the newest notice about them says. On both phones that is the same.
function poseFor(app, mine) {
  const { me, partner, notices } = app.home;
  const { from_me, from_partner } = homePosts(app.home);
  return poseOf({
    paused: (mine ? me : partner).paused_at !== null, notice: notices.find((notice) => notice.mine === mine), post: mine ? from_me : from_partner,
  }, app.now());
}

// "Mochi changed their look." It stands there for a minute, once.
const SECONDS = 60;
let changed = { look: "", seconds: 0 };
const lookIsNews = () => changed.seconds > 0;
function compareLook(app) {
  const look = JSON.stringify(cleanLook(app.home.partner.cat));
  const before = app.store.state.partnerLook;
  if (look === before) return;
  // The first cat that is ever seen here did not change.
  changed = { look, seconds: before ? SECONDS : 0 };
  app.store.remember({ partnerLook: look });
}

// What is on the page depends only on this. The clock changes all the time and does not count.
// A pose can end without any news, so it counts too.
function fingerprint(app) {
  const { now, partner, me, ...rest } = app.home ?? {};
  const all = [rest, partner, { ...me, last_ok_at: 0 }, app.offline, app.silent(), app.store.state.sentences, app.unopened().length,
    ...(partner ? [poseFor(app, true), poseFor(app, false), lookIsNews()] : [])];
  // A picture gets a new link with every answer. It is still the same picture.
  return JSON.stringify(all, function (name, value) {
    return this.type === "picture" && name.startsWith("link") ? 0 : value;
  });
}

const MOST_UNOPENED = 5; // the post office hands out no more than that. There may be more behind them.
const how = (notice) => (notice.source === "tap" ? T.home.saidIt : notice.source === "shortcut" ? T.home.byItself : "");

export function home(app) {
  if (app.home?.partner) compareLook(app);
  const shown = fingerprint(app);
  let asking = false; // while a question is open, nothing moves under the finger
  const screen = el("section", { className: "screen home" }, app.meButton());
  if (app.home?.partner) screen.append(theirSide(app), ...pile(app), mySide(app, (open) => { asking = open; }));
  else screen.append(cat(app.home?.me?.cat, { pose: "phone", kind: "alone" }), heading(T.home.offlineEmpty));
  function update() {
    if (!asking && fingerprint(app) !== shown) app.show();
  }
  return {
    node: screen,
    update,
    // Every second while somebody looks: a walk is over after half an hour, also without a connection.
    lookEvery: () => 0.5,
    look() {
      changed.seconds -= 1;
      update();
    },
  };
}

let heardAt = null; // the time of their newest notice on the page before this one, so the cat only hops for news
function theirSide(app) {
  const { partner, notices } = app.home;
  const name = app.partnerName();
  const now = app.now();
  const [last, ...before] = notices.filter((notice) => !notice.mine);
  const paused = partner.paused_at !== null;
  // Nothing from before the pause may look like now, whatever happened to the notice about the pause.
  const isOver = paused && last && last.kind !== "pause" && last.at <= partner.paused_at;
  if (isOver) before.unshift(last);
  const pauseIsNews = isOver || (paused && last?.kind === "pause"); // then the card itself tells it

  const pose = poseFor(app, false);
  const picture = cat(partner.cat, { pose, size: 196, title: T.home.poses[pose](name) });
  const hops = heardAt !== null && last && last.at > heardAt && pose !== "sleep";
  // The same news for somebody who listens to the screen.
  if (heardAt !== null && last && last.at > heardAt) app.tell([last.text, last.more].filter(Boolean).join(" "));
  heardAt = last?.at ?? "";

  const { from_partner: post } = homePosts(app.home);

  const sentence = isOver ? [`${name} `, el("mark", {}, T.home.pausedNow)] : last
    ? [el("span", {}, last.who, " "), el("mark", {}, last.what)]
    // Before their first notice, a note they sent is the only thing they said.
    : post ? [`${name} `, el("mark", {}, T.home.leftYou)] : T.home.nothingYet(name);
  const pausedSince = [el("b", {}, T.home.paused(when(partner.paused_at ?? 0, now))), " ", T.home.pausedMore];
  // A note they sent is a sign of them too, so "last heard" counts it.
  const heard = [last?.at, post?.at].filter(Boolean).sort().at(-1);
  const meta = heard && el("p", { className: "meta" }, pauseIsNews
    ? pausedSince
    : [[when((last ?? post).at, now), last && how(last)].filter(Boolean).join(", "), ". ", agoText(heard, app.now, T.home.lastHeard)]);

  const line = { dead: T.home.lineDead(name), none: T.home.lineNone(name) }[partner.line];

  return el("div", { className: `their-side${paused ? " paused" : ""}${hops ? " hops" : ""}` },
    picture,
    el("div", { className: "card now" },
      last?.source === "tap" && !isOver && doodle("tail"),
      lookIsNews() && el("p", { className: "hint changed", role: "status" }, T.home.changedLook(name)),
      el("h1", { tabindex: "-1", className: `sentence${!isOver && (last?.text.length ?? 0) > 60 ? " long" : ""}` }, sentence),
      last?.more && !isOver && el("p", { className: "more" }, last.more),
      meta ?? el("p", { className: "meta" }, T.home.nothingYetMore),
      before.length > 0 && el("ul", { className: "earlier", "aria-label": T.home.earlier }, before.slice(0, 2).map((notice) =>
        el("li", {}, face(partner.cat, 30), el("time", { datetime: notice.at }, when(notice.at, now)), el("span", {}, notice.what), el("i", {}, how(notice)))))),
    app.offline && el("p", { className: "note" }, doodle("noData"), el("span", {}, T.home.offline(when(app.home.now, now)))),
    paused && !pauseIsNews && el("p", { className: "note" }, doodle("pause"), el("span", {}, pausedSince)),
    line && el("p", { className: "note" }, doodle("bellOff"), el("span", {}, line)));
}

// What they sent and I did not open yet. The newest lies on top, like paper on a table.
let landed = ""; // the one on top that was shown before, so only a new one moves
function pile(app) {
  const [top, ...under] = app.unopened();
  if (!top) return [];
  const isNew = landed !== top.id;
  if (isNew) app.tell(T.thought.of(app.partnerName()));
  landed = top.id;
  const full = homePosts(app.home).unopened.length === MOST_UNOPENED;
  return [el("div", { className: `pile${under.length > 0 ? " more" : ""}${isNew ? " landing" : ""}` },
    el("button", { type: "button", className: "pile-top", onclick: () => app.go("opened", top) },
      el("span", { className: "note-head" }, face(app.home.partner.cat), el("b", {}, T.thought.of(app.partnerName())), " ", el("time", { datetime: top.at }, when(top.at, app.now()))),
      note(app, top)),
    under.length > 0 && el("p", { className: "hint" }, full ? T.thought.moreUnder : T.thought.under(under.length)))];
}

// The way to send one, and the way to all of them.
function thoughts(app) {
  const { from_partner: theirs, from_me: mine } = homePosts(app.home);
  const last = [theirs, mine].filter(Boolean).sort((a, b) => (a.at < b.at ? 1 : -1))[0];
  const { type, state } = app.posted ?? {};
  return el("div", { className: "stack" },
    el("button", { type: "button", className: "door entry", onclick: () => app.go("thought") },
      doodle("thought"), el("span", {}, el("b", {}, T.thought.entry), el("span", {}, T.thought.entryHint))),
    state && el("p", { className: `message${state === "failed" ? " bad" : state === "going" ? "" : " good"}`, role: "status" }, T.thought.states[state](type)),
    el("button", { type: "button", className: "thing", onclick: () => app.go("kept") },
      doodle("pocket"),
      el("span", {}, el("b", {}, T.kept.title), el("small", {}, last
        ? T.kept.last(T.thought.a[last.type], last.mine ? T.kept.fromYou : T.kept.from(app.partnerName()), when(last.at, app.now()))
        : T.kept.none))));
}

function mySide(app, holdStill) {
  const { store, call, home: { me, notices } } = app;
  const line = messageLine();
  const explain = (error) => errorText(error.code);
  const off = app.offline;

  const chips = [...READY_SENTENCES, ...store.state.sentences].map((text) =>
    button(text, () => app.go("say", { text }), { kind: "chip", disabled: off }));
  chips.push(button(T.home.own, () => app.go("say", { text: "" }), { kind: "chip own", icon: "plus", disabled: off }));

  const hello = button(T.home.hello, () => busy(hello, line, async () => {
    app.sent(await call("say", { kind: "hello", source: "tap" }));
  }, explain), { icon: "paw", disabled: off });
  const noData = button(T.home.noData, () => app.go("say", { kind: "no_data" }), { icon: "noData", disabled: off });

  const paused = me.paused_at !== null && el("p", { className: "note" }, doodle("pause"), el("span", {}, T.home.iPaused(when(me.paused_at, app.now())), " ",
    button(T.home.resume, (event) => busy(event.currentTarget, line, async () => {
      app.sent(await call("say", { kind: "resume", source: "tap" }));
    }, explain), { kind: "link", disabled: off })));

  const silent = app.silent() && el("p", { className: "note" }, doodle("bellOff"), el("span", {}, T.home.myLine, " ",
    button(T.home.myLineButton, () => app.go("notifications"), { kind: "link" })));

  return el("div", { className: "my-side" },
    el("div", { className: "my-head" }, cat(me.cat, { pose: poseFor(app, true), size: 84, title: T.home.myCat(app.partnerName()) }), el("h2", {}, T.home.tell(app.partnerName(), me.name))),
    el("div", { className: "chips" }, chips),
    el("div", { className: "two uneven" }, noData, hello),
    thoughts(app),
    off && el("p", { className: "hint" }, T.home.offlineSending),
    line.node, paused, silent, suggestion(app),
    lastOfMine(app, me, notices.find((notice) => notice.mine), line, holdStill));
}

// Until the phone says its first thing by itself, or the person does not want to hear about it.
function suggestion(app) {
  const { automations, paused_at: paused } = app.home.me;
  if (automations?.working !== 0 || paused || app.store.state.autoLater || app.offline) return null;
  return el("div", { className: "card suggestion" }, doodle("phone"),
    el("div", {}, el("p", {}, el("b", {}, T.home.auto(app.partnerName()))), el("p", { className: "hint" }, T.home.autoHint)),
    el("div", { className: "answers" },
      button(T.home.autoButton, () => app.go("auto"), { kind: "small" }),
      button(T.notNow, () => {
        app.store.remember({ autoLater: true });
        app.show({ stay: true });
      }, { kind: "link" })));
}

function lastOfMine(app, me, notice, line, holdStill) {
  if (!notice) return null;
  const text = el("span", {}, face(me.cat, 30), el("b", {}, `${notice.who} `), notice.what, " ",
    el("small", {}, `${when(notice.at, app.now())}. `, notice.source !== null && (notice.sent_to_phone ? T.home.sentToPhone : T.home.waitsForThem)));
  const row = el("div", { className: `mine${app.justSent === notice.id ? " new" : ""}`, role: "status" }, text);
  if (notice.source === null || app.offline) return row;

  const ask = button(T.home.takeBack, () => {
    holdStill(true);
    const yes = button(T.home.takeBackYes, () => busy(yes, line, async () => {
      await app.call("remove", { id: notice.id });
      holdStill(false);
      await app.refresh();
    }, (error) => errorText(error.code)), { kind: "small" });
    const no = button(T.home.takeBackNo, () => {
      holdStill(false);
      row.replaceChildren(text, ask);
      ask.focus();
    }, { kind: "small" });
    row.replaceChildren(text, el("p", {}, T.home.takeBackSure), el("div", { className: "two" }, no, yes));
    no.focus();
  }, { kind: "link" });
  row.append(ask);
  return row;
}
