// Notifications on this phone: asking for them, and telling the post office where to send them.

import { canNotify } from "./device.js";

const keyBytes = (text) => {
  const plain = atob(String(text).trim().replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(plain, (c) => c.charCodeAt(0));
};

export function isPushKey(text) {
  try {
    const key = keyBytes(text);
    return key.length === 65 && key[0] === 4;
  } catch {
    return false;
  }
}

export function createNotify({ call, publicKey, second }) {
  let ready = null;

  async function workerOfThisPerson() {
    // Two people in one browser (only on localhost) need two workers, each with its own address.
    // So this waits for its own one. "serviceWorker.ready" could be the one of the other person.
    const worker = await navigator.serviceWorker.register("sw.js", { updateViaCache: "none", scope: second ? "./?as=b" : "./" });
    const starting = worker.installing ?? worker.waiting;
    if (!worker.active && starting) {
      await new Promise((done, failed) => {
        starting.addEventListener("statechange", () => {
          if (starting.state === "activated") done();
          if (starting.state === "redundant") failed(new Error("The worker did not start."));
        });
      });
    }
    return worker;
  }

  function startWorker(onNews) {
    if (!("serviceWorker" in navigator)) return;
    ready = workerOfThisPerson();
    ready.catch(() => {}); // checkIn() is the one that tells about it
    navigator.serviceWorker.addEventListener("message", (event) => {
      if (event.data === "news") onNews();
    });
  }

  // Makes sure the post office knows where to reach this phone. Runs every time the app opens.
  async function checkIn({ fresh = false } = {}) {
    const worker = await ready;
    const key = keyBytes(publicKey);
    let subscription = await worker.pushManager.getSubscription();
    const usedKey = subscription?.options?.applicationServerKey;
    const otherKey = usedKey && String(new Uint8Array(usedKey)) !== String(key);
    if (subscription && (fresh || otherKey)) {
      await subscription.unsubscribe();
      subscription = null;
    }
    subscription ??= await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    const { endpoint, keys } = subscription.toJSON();
    try {
      await call("phone", { subscription: { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } } });
    } catch (error) {
      // The push service gave this one up. Only a fresh one helps.
      if (error.code === "dead_phone" && !fresh) return checkIn({ fresh: true });
      throw error;
    }
  }

  return {
    startWorker,
    checkIn,
    permission: () => (canNotify ? Notification.permission : "none"),
    // Has to be the first thing after a tap. An iPhone only allows the question as a direct answer to one.
    ask: () => Notification.requestPermission(),
    // Gives the address of this phone back, and takes away what still lies on its lock screen.
    async forget() {
      const worker = await ready;
      const subscription = await worker?.pushManager?.getSubscription();
      await subscription?.unsubscribe();
      for (const one of await worker?.getNotifications?.() ?? []) one.close();
    },
    // The permission was taken back. The partner should see that this phone is silent.
    signOff: () => call("phone", { subscription: null }),
  };
}
