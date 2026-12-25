// The service worker. It wakes up when a push arrives, also when the app is closed.

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let notice = {};
  try {
    notice = event.data.json();
  } catch {
    // Show something anyway. A push without a visible notification costs the app its permission.
  }
  const shown = self.registration.showNotification(notice.text || "There is something new", {
    body: notice.source === "shortcut" ? "Sent by Shortcuts" : "Sent by tap",
    icon: "icons/icon-192.png",
    tag: notice.id,
  });
  event.waitUntil(Promise.all([shown, noteArrival(notice).catch(() => {})]));
});

// Keeps the moment of arrival, so the page can say how many seconds a notice took.
async function noteArrival(notice) {
  if (notice.id) {
    const cache = await caches.open("arrivals");
    await cache.put(`./arrival/${notice.id}`, new Response(String(Date.now())));
  }
  for (const page of await self.clients.matchAll({ type: "window" })) page.postMessage("new notice");
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const pages = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    return pages.length ? pages[0].focus() : self.clients.openWindow("./");
  })());
});
