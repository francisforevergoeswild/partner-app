// Starts the app, keeps it up to date, and shows the screen that comes next.

import { createOffice } from "./api.js";
import * as device from "./device.js";
import { createNotify, isPushKey } from "./notify.js";
import { isSecondPerson, readCode } from "./place.js";
import { createLinks, createSending, homePosts } from "./posts.js";
import { whichScreen } from "./route.js";
import { createStore } from "./store.js";
import { T } from "./texts.js";
import { cat, doodle, el, renewTimes } from "./ui.js";
import { auto } from "./screens/auto.js";
import { autoSteps } from "./screens/auto-steps.js";
import { catMaker, catOffer } from "./screens/cat-maker.js";
import { home } from "./screens/home.js";
import { install } from "./screens/install.js";
import { kept } from "./screens/kept.js";
import { leaving } from "./screens/leave.js";
import { left } from "./screens/left.js";
import { me } from "./screens/me.js";
import { nickname } from "./screens/nickname.js";
import { notifications } from "./screens/notifications.js";
import { opened } from "./screens/opened.js";
import { gone, notSetUp } from "./screens/other.js";
import { privacy } from "./screens/privacy.js";
import { say } from "./screens/say.js";
import { start } from "./screens/start.js";
import { thought } from "./screens/thought.js";
import { waiting } from "./screens/waiting.js";
import { write } from "./screens/write.js";

const SCREENS = { install, start, waiting, nickname, catOffer, notifications, home, catMaker, say, me, auto, autoSteps, thought, write, opened, kept, privacy, left, leaving, gone, notSetUp };
// Screens that are about me and not about my partner. They stay open when my partner leaves.
const ABOUT_ME = ["me", "privacy", "catMaker"];
const SECOND = 1000;

const config = window.PARTNER_APP_CONFIG ?? {};
const second = isSecondPerson(location);
const root = document.getElementById("app");

function memory() {
  try {
    return window.localStorage;
  } catch {
    return { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  }
}
const store = createStore(memory(), second);
const call = createOffice({ address: config.postOffice, token: () => store.state.token });
const notify = createNotify({ call, publicKey: config.pushPublicKey, second });

function newLinks() {
  return createLinks({ address: config.postOffice, ask: call, now: () => app.now() });
}

function isSetUp() {
  try {
    const address = new URL(config.postOffice);
    return (address.protocol === "https:" || location.hostname === "localhost") && isPushKey(config.pushPublicKey);
  } catch {
    return false;
  }
}

let place = null; // a screen the person opened. Empty means: the one that comes next.
let detail; // what that screen was opened with
let depth = 0; // how many screens lie over the home screen
let current = null;
let currentName = "";
let asked = 0; // counts the questions to the post office, so an old answer never covers a newer one
let lastRefresh = 0;
let lastCheckIn = 0;
let lastLook = 0;
let lost = false;

// Reads news out to somebody who listens to the screen, without taking them away from where they are.
const voice = el("p", { className: "only-read", role: "status" });
document.body.append(voice);

const app = {
  store, call, notify, device,
  address: config.postOffice,
  offline: false,
  auto: null, // the last answer about what my phone says by itself. Only the screens about that ask for it.
  installOffer: null,
  justSent: "", // the notice that just went out, to point it out once
  picture: null, // the picture in the form, small and clean already. Only while the app is open.
  posted: null, // how the last quote, song or picture went: { type, state }
  catSaved: false, // my new cat just went out, to say so once
  justLeft: null, // everything was deleted a moment ago: { shortcuts }. To say so once
  sending: createSending(),
  links: newLinks(),

  get home() {
    return store.state.home;
  },
  now: () => Date.now() + store.state.clockOffset,

  // The nickname, or the partner's own name, or null while nobody joined.
  partnerName() {
    return store.state.nickname || app.home?.partner?.name || null;
  },
  // Does this phone get no notifications?
  silent() {
    return notify.permission() !== "granted" || store.state.notify !== "on" || app.home?.me.line !== "on";
  },

  tell(text) {
    voice.textContent = text;
  },

  go(where, what) {
    if (where === null) {
      if (place) return history.back(); // popstate shows the next screen
      return app.show();
    }
    place = where;
    detail = what;
    history.pushState({ place, detail, depth: ++depth }, "");
    app.show();
  },
  // From any screen, however deep.
  goHome() {
    if (depth > 0) return history.go(-depth);
    place = null;
    app.show();
  },

  show({ stay = false } = {}) {
    const name = place ?? whichScreen({ state: store.state, device, lost, ready: isSetUp() });
    const moved = !stay && (name !== currentName || current?.detail !== detail);
    currentName = name;
    current?.leave?.();
    current = SCREENS[name](app, place ? detail : undefined);
    current.detail = detail;
    lastLook = 0;
    document.body.dataset.screen = name;
    const held = moved ? null : placeOfFocus();
    root.replaceChildren(...(current.back ? [backButton()] : []), current.node);
    look();
    if (!moved) return held?.();
    root.classList.remove("arriving");
    void root.offsetWidth; // starts the small arrival again
    root.classList.add("arriving");
    window.scrollTo(0, 0);
    (current.focus ?? root.querySelector("h1"))?.focus({ preventScroll: true });
  },

  async refresh() {
    if (!store.state.token || lost) return;
    lastRefresh = Date.now();
    if (store.state.leaving) return app.leave().catch(() => {}); // it goes on by itself
    const mine = ++asked;
    try {
      const answer = await call("home");
      if (mine !== asked) return;
      app.offline = false;
      noticeWhoLeft(answer);
      store.remember({
        home: answer, clockOffset: Date.parse(answer.now) - Date.now(),
        paired: answer.complete, name: answer.me.name, nickname: answer.me.nickname ?? "",
      });
      const { unopened, from_partner, from_me } = homePosts(answer);
      app.links.learn([...unopened, from_partner, from_me]);
      // Opened here, but the post office does not know it yet.
      store.remember({ opened: store.state.opened.filter((id) => unopened.some((post) => post.id === id)) });
      tellOpened();
      lookAfterMyLine(answer.me.line);
    } catch (error) {
      if (mine !== asked) return;
      if (error.code === "leaving") store.remember({ leaving: true });
      else if (error.code !== "unknown_token") app.offline = true;
      else if (store.state.leaveAsked) return forgetEverything();
      else lost = true;
    }
    app.renew();
  },

  // Shows what changed, without moving a screen somebody is typing on.
  renew() {
    renewTimes(root);
    if (lost || store.state.leaving) place = null;
    if (place) return;
    const next = whichScreen({ state: store.state, device, lost, ready: isSetUp() });
    if (next !== currentName) app.show();
    else current.update?.();
  },

  // After something of mine went out.
  sent(answer) {
    if (answer.notice) {
      app.justSent = answer.notice.id;
      setTimeout(() => { app.justSent = ""; }, 5 * SECOND);
      const known = app.home;
      store.remember({ home: { ...known, me: { ...known.me, paused_at: answer.paused_at }, notices: [answer.notice, ...known.notices] } });
    }
    asked++;
    if (place) app.refresh();
    else {
      app.show({ stay: true });
      app.refresh();
    }
  },

  // Sends a quote, a song or a picture. It goes on when the person leaves the form, and then the home
  // screen says how it went.
  async post(content, onProgress) {
    const { type } = content;
    const written = JSON.stringify(store.state.drafts[type]);
    const { picture } = app;
    const tell = (state) => {
      const posted = { type, state };
      app.posted = posted;
      if (state !== "going") setTimeout(() => { if (app.posted === posted) app.posted = null; }, 30 * SECOND);
      if (!place) app.show({ stay: true });
    };
    tell("going");
    try {
      const answer = await call("post", { ...content, id: app.sending.idFor(content) }, { onProgress });
      app.sending.done();
      if (JSON.stringify(store.state.drafts[type]) === written) store.remember({ drafts: { ...store.state.drafts, [type]: {} } });
      if (type === "picture" && app.picture === picture) app.picture = null;
      tell(answer.sent_to_phone ? "sent" : "waits");
      app.refresh();
    } catch (error) {
      tell("failed");
      throw error;
    }
  },

  // What my partner sent and I did not open yet, the newest first.
  unopened: () => homePosts(app.home).unopened.filter((post) => !store.state.opened.includes(post.id)),

  // An opened note leaves the pile right away. The post office hears about it now, or with the next look.
  markOpened(posts) {
    const ids = posts.filter((post) => post.is_new && !store.state.opened.includes(post.id)).map((post) => post.id);
    if (ids.length === 0) return;
    store.remember({ opened: [...store.state.opened, ...ids] });
    tellOpened();
  },

  // Deletes everything of mine. It only says "gone" when the post office does, or when the post office
  // does not know me any more, because then an earlier try worked and only its answer got lost.
  async leave() {
    store.remember({ leaveAsked: true });
    const shortcuts = (app.home?.me?.automations?.made ?? 0) > 0;
    try {
      await call("leave");
    } catch (error) {
      if (["leave_unfinished", "leaving"].includes(error.code)) {
        store.remember({ leaving: true });
        place = null;
        if (currentName !== "leaving") app.show();
        return;
      }
      if (!["unknown_token", "no_token"].includes(error.code)) throw error;
    }
    await forgetEverything(shortcuts);
  },

  startAgain() {
    store.startAgain();
    lost = false;
    place = null;
    app.show();
  },

  dress,

  meButton() {
    return el("button", { type: "button", className: "me-button", "aria-label": T.home.me, onclick: () => app.go("me") },
      cat(app.home?.me?.cat, { size: 52 }));
  },
};

// Nothing of this person stays on the phone: not in its memory, not in this page, not on the lock screen.
async function forgetEverything(shortcuts = false) {
  if (!store.state.token) return; // done already
  asked++; // an answer that is still on its way is for nobody
  store.forgetAll();
  Object.assign(app, { auto: null, justSent: "", picture: null, posted: null, catSaved: false, offline: false, justLeft: { shortcuts } });
  app.sending = createSending();
  app.links = newLinks();
  lost = false;
  place = null;
  detail = undefined;
  depth = 0;
  history.pushState({ place, detail, depth }, ""); // the screens that lay on top cannot come back
  dress();
  app.show();
  await notify.forget().catch(() => {}); // the post office forgot this phone already, so nothing rings either way
}

// My partner deleted everything. Their name disappears with them, so the phone remembers what I called
// them, to say it once more. What they sent goes from this phone too.
function noticeWhoLeft({ left: who, complete }) {
  if (complete) return store.remember({ invitedAgain: false, leftName: "" });
  if (!who || store.state.invitedAgain) return;
  const wasPaired = store.state.paired;
  store.remember({
    leftName: store.state.leftName || app.partnerName() || "", nicknameAsked: false, partnerLook: "", invite: "", inviteUntil: "",
    opened: [], kept: store.state.kept.filter((post) => post.mine),
  });
  if (wasPaired && place && !ABOUT_ME.includes(place)) app.goHome();
}

// When a screen is drawn again under somebody's hands, the same button stays selected.
function placeOfFocus() {
  const nameOf = (node) => `${node.tagName} ${node.id} ${node.getAttribute("aria-label") ?? node.textContent}`;
  const now = document.activeElement;
  if (!now || !root.contains(now)) return null;
  const name = nameOf(now);
  return () => [...root.querySelectorAll(now.tagName)].find((node) => nameOf(node) === name)?.focus({ preventScroll: true });
}

function backButton() {
  return el("button", { type: "button", className: "back", "aria-label": T.back, onclick: () => app.go(null) }, doodle("back"));
}

// Only so the pile knows what is new. My partner does not get to see it, anywhere.
function tellOpened() {
  const ids = store.state.opened.slice(-20);
  if (ids.length > 0) call("seen", { ids }).catch(() => {});
}

// Paper and color, as the person picked them. The bars of the phone around the page follow.
const bars = ["light", "dark"].map((paper) => {
  const tag = document.querySelector(`meta[name="theme-color"][media*="${paper}"]`);
  return { paper, tag, color: tag.content };
});
function dress() {
  const { paper, accent } = store.state;
  const page = document.documentElement;
  if (paper === "auto") delete page.dataset.paper;
  else page.dataset.paper = paper;
  page.dataset.accent = accent;
  for (const bar of bars) bar.tag.content = (bars.find((one) => one.paper === paper) ?? bar).color;
}

// Keeps the way to this phone open, and is honest about it when it is closed.
async function lookAfterMyLine(line) {
  if (store.state.notify !== "on") return;
  const allowed = notify.permission() === "granted";
  try {
    if (!allowed && line === "on") await notify.signOff();
    else if (allowed && line !== "on" && Date.now() - lastCheckIn > 60 * SECOND) await checkIn();
    else return;
    await app.refresh();
  } catch {
    // The next refresh tries again. Until then both people can see that the line is closed.
  }
}

async function checkIn() {
  lastCheckIn = Date.now();
  await notify.checkIn();
}

// "#join=ABCD-EFGH" from an invite link. The code is kept, and leaves the address.
function readInvite() {
  if (!location.hash.startsWith("#join=")) return;
  const code = readCode(location.hash);
  history.replaceState(null, "", location.pathname + location.search);
  if (!code || store.state.paired || code === store.state.invite) return;
  store.remember({ gotCode: code });
  if (store.state.token) app.go("start", { joining: true });
  else if (current) app.show();
}

// Some screens ask for something of their own, every few seconds while they are open.
function look() {
  if (!current.look || Date.now() - lastLook < current.lookEvery() * SECOND) return;
  lastLook = Date.now();
  current.look();
}

function onFront() {
  if (document.visibilityState !== "visible") return;
  app.refresh();
  lastLook = 0;
  look();
  const open = store.state.token && store.state.notify === "on" && notify.permission() === "granted";
  if (open && Date.now() - lastCheckIn > 3600 * SECOND) checkIn().catch(() => {});
}

dress();
history.replaceState(null, "", location.href);
if (app.home) app.links.learn([...homePosts(app.home).unopened, homePosts(app.home).from_partner, homePosts(app.home).from_me]);
readInvite();
if (!current) app.show();

if (isSetUp()) {
  notify.startWorker(() => app.refresh());
  onFront();
  document.addEventListener("visibilitychange", onFront);
  window.addEventListener("online", () => app.refresh());
  window.addEventListener("offline", () => {
    app.offline = true;
    app.renew();
  });
  window.addEventListener("hashchange", readInvite);
  window.addEventListener("popstate", (event) => {
    // A screen with something unsaved may ask first. Then the step back does not count.
    if (current.mayLeave && !current.mayLeave()) return history.pushState({ place, detail, depth }, "");
    place = event.state?.place ?? null;
    detail = event.state?.detail;
    depth = event.state?.depth ?? 0;
    app.show();
    app.refresh();
  });
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    app.installOffer = event;
    if (currentName === "install") app.show();
  });
  setInterval(() => {
    if (document.visibilityState !== "visible") return;
    renewTimes(root);
    look();
    // While waiting for the partner, the page looks more often.
    if (Date.now() - lastRefresh > (currentName === "waiting" ? 5 : 30) * SECOND) app.refresh();
  }, SECOND);
}
