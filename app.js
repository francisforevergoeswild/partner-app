"use strict";

const config = window.PARTNER_APP_CONFIG ?? {};
const $ = (id) => document.getElementById(id);
const STEPS = ["Add to the Home Screen", "Name this phone", "Turn on notifications", "Send a test notice", "For Shortcuts", "Last notices"];

// ---------------------------------------------------------------- what this device is

const agent = navigator.userAgent;
const isIPhone = /iPhone|iPad|iPod/.test(agent) || (/Macintosh/.test(agent) && navigator.maxTouchPoints > 1);
const isHomeScreen = navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;
const isThisComputer = ["localhost", "127.0.0.1"].includes(location.hostname);
const canPush = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

function iosIsTooOld() {
  const version = /(?:iPhone )?OS (\d+)_(\d+)/.exec(agent);
  return isIPhone && version !== null && Number(version[1]) * 100 + Number(version[2]) < 1604;
}

// ---------------------------------------------------------------- what this device remembers

const STORE = "partner-app-proof";
let state = { label: "", room: "", token: "", tested: false, shortcutSeen: false, inTab: false };
try {
  state = { ...state, ...JSON.parse(localStorage.getItem(STORE)) };
} catch {
  // Nothing saved yet, or not readable. Start fresh.
}
function remember(changes) {
  Object.assign(state, changes);
  localStorage.setItem(STORE, JSON.stringify(state));
}

let editingName = false;
let notificationsStopped = false;
let worker = null;

// ---------------------------------------------------------------- showing things

function say(step, text, kind = "") {
  const line = $(`message-${step}`);
  line.textContent = text;
  line.className = `message ${kind}`;
}

function showProblem(title, text) {
  $("problem").hidden = false;
  $("problem-title").textContent = title;
  $("problem-text").textContent = text;
  $("where").textContent = "";
  for (let n = 1; n <= 6; n++) $(`step-${n}`).hidden = true;
}

function keyBytes(text) {
  const plain = atob(String(text).trim().replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(plain, (c) => c.charCodeAt(0));
}

function configProblem() {
  try {
    const address = new URL(config.postOffice);
    if (address.protocol !== "https:" && !isThisComputer) return "The post office address has to start with https://";
  } catch {
    return "The post office address in config.js is still the placeholder. Put the real address there.";
  }
  try {
    const key = keyBytes(config.pushPublicKey);
    if (key.length !== 65 || key[0] !== 4) throw new Error();
  } catch {
    return "The public push key in config.js is missing or was not pasted completely.";
  }
  return null;
}

function currentStep() {
  if (!state.label || !state.room || editingName) return 2;
  if (!state.token || notificationsStopped || Notification.permission !== "granted") return 3;
  if (!state.tested) return 4;
  return state.shortcutSeen ? 6 : 5;
}

function render() {
  $("problem").hidden = true;
  const missing = configProblem();
  if (missing) return showProblem("This page is not set up yet", missing);
  if (iosIsTooOld()) {
    return showProblem("This iPhone needs an update", "Notifications for apps like this one need iOS 16.4 or newer. Open Settings, General, Software Update.");
  }

  if (!isHomeScreen && (isIPhone || !(isThisComputer || state.inTab))) {
    for (let n = 2; n <= 6; n++) $(`step-${n}`).hidden = true;
    $("step-1").hidden = false;
    $("step-1").className = "card now";
    $("install-iphone").hidden = !isIPhone;
    $("install-other").hidden = isIPhone;
    $("where").textContent = `Step 1 of 6: ${STEPS[0]}`;
    return;
  }
  if (!canPush) {
    return showProblem("Notifications are not possible here", isIPhone
      ? "This iPhone does not offer notifications to this app. It needs iOS 16.4 or newer, and the app has to be opened from its Home Screen icon."
      : "This browser cannot receive notifications. A private window cannot either. Try Chrome in a normal window.");
  }

  const now = currentStep();
  const ready = now >= 4;
  $("where").textContent = `Step ${now} of 6: ${STEPS[now - 1]}`;
  for (let n = 1; n <= 6; n++) {
    $(`step-${n}`).hidden = n === 1 || (n > now && !(ready && n >= 4));
    $(`step-${n}`).className = `card ${n === now ? "now" : n < now ? "done" : ""}`;
  }

  $("name-form").hidden = now !== 2;
  $("name-done").hidden = now === 2;
  $("label-shown").textContent = state.label;
  $("room-shown").textContent = state.room;
  $("turn-on").hidden = now !== 3;
  $("notify-hint").hidden = now !== 3;
  if (now > 3) say(3, "Notifications are on.", "good");
  if (now === 3 && Notification.permission === "denied") say(3, blockedText(), "bad");
  if (now === 3 && notificationsStopped) say(3, "Notifications have stopped on this phone. Turn them on again.", "bad");
  $("address-shown").textContent = config.postOffice;
  // Never shown in full, so a screenshot of this page gives nothing away.
  $("token-shown").textContent = state.token ? `${state.token.slice(0, 4)}...${state.token.slice(-4)}` : "";
}

function blockedText() {
  return isIPhone
    ? "Notifications are blocked. Open Settings, tap Notifications, tap Partner App and turn on Allow Notifications. Then come back here."
    : "Notifications are blocked for this page. Allow them in the site settings of your browser, then reload.";
}

// ---------------------------------------------------------------- talking to the post office

class PostOfficeError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.status = status;
  }
}

async function callPostOffice(body) {
  const headers = { "Content-Type": "application/json" };
  if (state.token) headers["x-device-token"] = state.token;
  let reply;
  try {
    reply = await fetch(config.postOffice, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(25_000) });
  } catch {
    throw new PostOfficeError(navigator.onLine === false
      ? "This device has no internet right now."
      : "The post office cannot be reached. Check the internet first. Then check the address in config.js, and that the function is deployed with Verify JWT turned off.");
  }
  const data = await reply.json().catch(() => null);
  if (reply.ok && data?.ok) return data;
  if (data?.error) throw new PostOfficeError(data.error, reply.status);
  if (reply.status === 401) throw new PostOfficeError("Supabase turned the call away before the post office saw it. Turn off Verify JWT in the details of the function.");
  if (reply.status === 404) throw new PostOfficeError("There is no post office at this address. Check the address in config.js.");
  throw new PostOfficeError(`The post office answered with an error (${reply.status}).`);
}

// One look at the post office when the page opens, so a wrong setup shows up before step 3.
async function checkPostOffice() {
  let health;
  try {
    const reply = await fetch(config.postOffice, { signal: AbortSignal.timeout(25_000) });
    health = await reply.json();
  } catch {
    return; // The buttons explain it when they are tapped.
  }
  if (health?.post_office === "not ready") {
    const wrong = Object.values(health.checks).filter((check) => check !== "ok");
    showProblem("The post office is not ready", `${wrong.join(". ")}.`);
  } else if (health?.push_public_key && health.push_public_key !== config.pushPublicKey.trim()) {
    showProblem("The push keys do not match", "The public push key in config.js is not the one the post office uses. They have to be the same.");
  }
}

// ---------------------------------------------------------------- the steps

$("go-on-here").addEventListener("click", () => {
  remember({ inTab: true });
  render();
});

$("name-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const label = $("label").value.trim();
  const room = $("room").value.trim().toLowerCase();
  if (!label) return say(2, "Give this phone a name.", "bad");
  if (room.length < 6) return say(2, "The room code needs at least 6 characters.", "bad");
  say(2, "");
  editingName = false;
  const moved = state.token && (label !== state.label || room !== state.room);
  const before = { label: state.label, room: state.room };
  remember({ label, room });
  if (moved && Notification.permission === "granted") {
    try {
      await register();
    } catch (error) {
      remember(before);
      editingName = true;
      say(2, error.message, "bad");
    }
  }
  render();
  loadEvents();
});

$("change-name").addEventListener("click", () => {
  editingName = true;
  $("label").value = state.label;
  $("room").value = state.room;
  render();
});

function sameBytes(a, b) {
  return a.length === b.length && a.every((byte, i) => byte === b[i]);
}

async function register() {
  worker ??= await navigator.serviceWorker.ready;
  const key = keyBytes(config.pushPublicKey);
  let subscription = await worker.pushManager.getSubscription();
  const usedKey = subscription?.options?.applicationServerKey;
  const otherKey = usedKey && !sameBytes(new Uint8Array(usedKey), key);
  // A subscription that was reported as gone stays dead. Only a fresh one helps.
  if (subscription && (otherKey || notificationsStopped)) {
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  const { endpoint, keys } = subscription.toJSON();
  const answer = await callPostOffice({
    action: "register", label: state.label, room: state.room,
    subscription: { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } },
  });
  notificationsStopped = false;
  remember(answer.token ? { token: answer.token, tested: false, shortcutSeen: false } : {});
}

$("turn-on").addEventListener("click", async () => {
  $("turn-on").disabled = true;
  say(3, "One moment.");
  const slow = setTimeout(() => say(3, "Still working. The first time can take up to a minute."), 6000);
  try {
    // First thing after the tap. iPhone only allows the question as a direct answer to a tap.
    const permission = await Notification.requestPermission();
    if (permission === "denied") throw new Error(blockedText());
    if (permission !== "granted") throw new Error("You closed the question. Tap the button again and choose Allow.");
    await register();
    say(3, "");
  } catch (error) {
    clearTimeout(slow);
    say(3, error.name === "AbortError" || error.name === "NotAllowedError"
      ? "This browser did not turn notifications on. Check that you are online and not in a private window, then try again."
      : error.message, "bad");
    if (error.status === 401 && state.token) offerStartOver(3);
    $("turn-on").disabled = false;
    return;
  }
  clearTimeout(slow);
  $("turn-on").disabled = false;
  render();
  loadEvents();
});

$("send").addEventListener("click", async () => {
  $("send").disabled = true;
  say(4, "Sending.");
  try {
    const answer = await callPostOffice({ action: "send", kind: "hello", source: "tap" });
    if (answer.sent) {
      remember({ tested: true });
      say(4, `Sent to ${answer.sent} other ${answer.sent === 1 ? "phone" : "phones"}: "${answer.text}"`, "good");
    } else if (answer.failed) {
      say(4, "The push service did not take the notice. The list below says why.", "bad");
    } else {
      say(4, `No other phone in room "${state.room}" has notifications on yet. Do steps 1 to 3 on the second phone.`, "bad");
    }
    render();
  } catch (error) {
    say(4, error.message, "bad");
  }
  $("send").disabled = false;
  loadEvents();
});

async function copy(text, what) {
  try {
    await navigator.clipboard.writeText(text);
    say(5, `${what} copied.`, "good");
  } catch {
    // Copying was not allowed. Show the text so it can be copied by hand.
    say(5, `Copying did not work. Hold your finger on this text and copy it: ${text}`, "bad");
  }
}
$("copy-address").addEventListener("click", () => copy(config.postOffice, "Address"));
$("copy-token").addEventListener("click", () => copy(state.token, "Token"));

function startOver() {
  remember({ token: "", tested: false, shortcutSeen: false });
  for (let n = 2; n <= 6; n++) say(n, "");
  render();
}
$("start-over").addEventListener("click", () => {
  if (confirm("This phone gets a new token. Shortcuts that hold the old one keep sending as the old phone. Go on?")) startOver();
});
function offerStartOver(step) {
  startOver();
  say(step, "The post office does not know this phone any more. Turn on notifications again. You get a new token for Shortcuts.", "bad");
}

// ---------------------------------------------------------------- the list

async function arrivalTime(id) {
  try {
    const kept = await caches.match(`./arrival/${id}`);
    return kept ? Number(await kept.text()) : null;
  } catch {
    return null;
  }
}

function deliveryText(event) {
  if (event.delivery === null) return "delivery not known";
  const { sent, failed, gone, results } = event.delivery;
  if (sent + failed + gone === 0) return "no other phone was in the room";
  const parts = [];
  if (sent) parts.push(`handed to ${sent} ${sent === 1 ? "phone" : "phones"}`);
  if (gone) parts.push(`${gone} had notifications off`);
  if (failed) parts.push(`${failed} failed: ${results.filter((r) => r.outcome === "failed").map((r) => `${r.status} ${r.reason}`.trim()).join(", ")}`);
  return parts.join(", ");
}

async function loadEvents() {
  if (!state.token || document.visibilityState !== "visible") return;
  let answer;
  try {
    answer = await callPostOffice({ action: "events" });
    say(6, "");
  } catch (error) {
    if (error.status === 401) return offerStartOver(3);
    return say(6, error.message, "bad");
  }
  const changed = notificationsStopped === answer.notifications;
  notificationsStopped = !answer.notifications;
  if (!state.shortcutSeen && answer.events.some((e) => e.mine && e.source === "shortcut")) {
    remember({ shortcutSeen: true });
    render();
  } else if (changed) {
    render();
  }

  $("others").textContent = answer.others.length
    ? `Also in this room: ${answer.others.join(", ")}`
    : "No other phone in this room yet. Do steps 1 to 3 on the second phone, with the same room code.";

  const rows = await Promise.all(answer.events.map(async (event) => {
    const row = document.createElement("li");
    const detail = document.createElement("span");
    detail.className = "detail";
    const time = new Date(event.at).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    const arrived = event.mine ? null : await arrivalTime(event.id);
    const last = arrived ? `reached this phone after ${((arrived - Date.parse(event.at)) / 1000).toFixed(1)} s` : deliveryText(event);
    detail.textContent = `${time}, by ${event.source === "tap" ? "tap" : "Shortcuts"}, ${last}`;
    row.append(event.text, detail);
    return row;
  }));
  if (!rows.length) {
    const empty = document.createElement("li");
    empty.textContent = "Nothing yet.";
    rows.push(empty);
  }
  $("events").replaceChildren(...rows);
}

$("refresh").addEventListener("click", loadEvents);
document.addEventListener("visibilitychange", loadEvents);
setInterval(loadEvents, 15_000);

// ---------------------------------------------------------------- start

render();
if (!configProblem()) {
  if ("serviceWorker" in navigator) {
    // Registered now, so it is ready before the button is tapped.
    navigator.serviceWorker.register("sw.js", { updateViaCache: "none" })
      .then(() => navigator.serviceWorker.ready)
      .then((ready) => { worker = ready; })
      .catch(() => {});
    navigator.serviceWorker.addEventListener("message", loadEvents);
  }
  checkPostOffice();
  loadEvents();
}
