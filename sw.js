// The service worker. It wakes up when a push arrives, also when the app is closed, and it keeps
// a copy of the app so it opens without a connection.

const HOME = new URL("./", self.location).href;
const SHELL = "partner-app-shell";
const FILES = [
  "./", "style.css", "config.js", "manifest.webmanifest", "icons/icon-192.png",
  "icons/badge-96.png",
  "js/main.js", "js/agent.js", "js/api.js", "js/cat.js", "js/device.js", "js/doodles.js", "js/guide.js", "js/jpeg.js", "js/maker.js", "js/notes.js", "js/notify.js",
  "js/picture.js", "js/place.js", "js/pose.js", "js/posts.js", "js/route.js", "js/store.js", "js/texts.js", "js/tidy.js", "js/time.js", "js/ui.js", "js/viewer.js",
  "js/screens/auto.js", "js/screens/auto-steps.js", "js/screens/cat-maker.js", "js/screens/home.js", "js/screens/install.js", "js/screens/kept.js", "js/screens/leave.js", "js/screens/left.js", "js/screens/me.js", "js/screens/nickname.js",
  "js/screens/notifications.js", "js/screens/opened.js", "js/screens/other.js", "js/screens/privacy.js", "js/screens/say.js", "js/screens/start.js", "js/screens/thought.js",
  "js/screens/waiting.js", "js/screens/write.js",
];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const shell = await caches.open(SHELL);
    // One by one, so a single missing file never costs the notifications.
    await Promise.all(FILES.map((name) => shell.add(new Request(new URL(name, HOME), { cache: "reload" })).catch(() => {})));
    await self.skipWaiting();
  })());
});
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

// ---------------------------------------------------------------- the copy of the app

const PATIENCE = 2500;
// A phone can show bars while nothing answers. The app loads in a few steps, so without this every
// step would wait again and the page would stay empty for a long time.
let silentUntil = 0;

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || !request.url.startsWith(HOME)) return;
  // The page itself is one file, whatever stands behind the "?".
  const name = request.mode === "navigate" ? HOME : request.url;
  let finished;
  event.waitUntil(new Promise((done) => { finished = done; })); // the worker stays awake until the new file is kept
  event.respondWith(newestOrKept(name, request.url, finished));
});

// The newest file when the connection gives it soon, the kept one when it does not.
async function newestOrKept(name, address, finished) {
  const kept = await caches.match(name, { cacheName: SHELL });
  if (kept && Date.now() < silentUntil) {
    finished();
    return kept;
  }
  const fresh = fetch(new Request(address, { cache: "no-cache" })).then(async (reply) => {
    if (reply.ok) await (await caches.open(SHELL)).put(name, reply.clone());
    return reply;
  });
  fresh.then(finished, finished);
  if (!kept) return fresh;
  return new Promise((done) => {
    const enough = setTimeout(() => {
      silentUntil = Date.now() + 4 * PATIENCE;
      done(kept);
    }, PATIENCE);
    fresh.then((reply) => (reply.ok ? reply : kept), () => kept).then((reply) => {
      clearTimeout(enough);
      done(reply);
    });
  });
}

// ---------------------------------------------------------------- notifications

self.addEventListener("push", (event) => {
  let notice = {};
  try {
    notice = event.data.json() ?? {};
  } catch {
    // Show something anyway. A push without a visible notification costs the app its permission.
  }
  // The true time stands in the text, because a phone that was offline gets a notice late.
  const time = notice.at ? new Date(notice.at) : null;
  const today = time && time.toDateString() === new Date().toDateString();
  const clock = time ? time.toLocaleString([], { ...(today ? {} : { month: "short", day: "numeric" }), hour: "numeric", minute: "2-digit" }) : "";
  const shown = self.registration.showNotification(notice.title || "There is something new.", {
    body: [notice.body, [notice.how, clock].filter(Boolean).join(", ")].filter(Boolean).join("\n"),
    icon: "icons/icon-192.png",
    badge: "icons/badge-96.png",
    tag: notice.id,
    ...(time ? { timestamp: time.getTime() } : {}),
  });
  event.waitUntil(Promise.all([shown, tellPages()]));
});

// Only pages of this app. On a shared address like name.github.io there can be others.
async function pages() {
  const own = await self.clients.matchAll({ type: "window" });
  const all = own.length ? own : await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  return all.filter((page) => page.url.startsWith(HOME));
}

async function tellPages() {
  for (const page of await pages()) page.postMessage("news");
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const [page] = await pages();
    return page ? page.focus() : self.clients.openWindow(self.registration.scope);
  })());
});
