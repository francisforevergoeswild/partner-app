// Screen 5. One button. And a way out for somebody who does not want them.

import { DEFAULT_LOOK } from "../cat.js";
import { errorText, T } from "../texts.js";
import { busy, button, cat, doodle, el, heading, messageLine } from "../ui.js";

export function notifications(app) {
  const { store, device, notify } = app;
  const line = messageLine();
  const who = app.partnerName() ?? T.notifications.partner;
  const blocked = device.isIPhone ? T.notifications.blockedIPhone : T.notifications.blockedOther;

  const turnOn = button(T.notifications.button, () => {
    // First thing after the tap. An iPhone only allows the question as a direct answer to a tap.
    const asked = notify.ask();
    return busy(turnOn, line, async () => {
      line.say(T.oneMoment);
      const permission = await asked;
      if (permission === "denied") return line.say(blocked, "bad");
      if (permission !== "granted") return line.say(T.notifications.closed, "bad");
      const slow = setTimeout(() => line.say(T.notifications.slow), 6000);
      try {
        await notify.checkIn();
      } finally {
        clearTimeout(slow);
      }
      store.remember({ notify: "on" });
      await app.refresh();
      app.go(null);
    }, (error) => (error.code ? errorText(error.code) : T.notifications.failed));
  }, { icon: "bell", kind: "main" });

  const goOn = button(T.notifications.goOn, () => {
    store.remember({ notify: "no" });
    app.go(null);
  }, { kind: "quiet" });

  if (notify.permission() === "denied") line.say(blocked, "bad");
  const possible = device.canNotify;

  return {
    node: el("section", { className: "screen" },
      el("div", { className: "cat-and-bell", "aria-hidden": "true" }, cat(app.home?.partner?.cat ?? DEFAULT_LOOK, { size: 150 }), doodle("bell")),
      heading(T.notifications.title),
      el("p", { className: "lead" }, T.notifications.lead(who)),
      possible
        ? [el("p", {}, T.notifications.ask), turnOn, line.node]
        : el("p", { className: "message bad" }, device.isIPhone ? T.notifications.notHereIPhone : T.notifications.notHereOther),
      el("p", { className: "hint" }, T.notifications.without),
      goOn),
  };
}
