// Screen 3. My code, a button to send it, and a line that notices when the partner joins.

import { inviteLink } from "../place.js";
import { errorText, T } from "../texts.js";
import { dayAndClock } from "../time.js";
import { busy, button, catsOnString, copy, doodle, el, heading, messageLine } from "../ui.js";

export function waiting(app) {
  const { store, call } = app;
  const { invite, inviteUntil, nicknameAsked, nickname, notify } = store.state;
  const line = messageLine();
  const isOld = () => !invite || Date.parse(inviteUntil) <= app.now();
  const old = isOld();
  const words = T.waiting.invite(inviteLink(location, invite), invite);

  const send = button(T.waiting.share, () => busy(send, line, async () => {
    if (navigator.share) {
      try {
        await navigator.share({ text: words });
        return;
      } catch (error) {
        if (error.name === "AbortError") return; // closed without sending
      }
    }
    line.say(await copy(words) ? T.waiting.copiedInvite : T.copyFailed, "good");
  }), { icon: "send", kind: "main" });

  const fresh = button(T.waiting.fresh, () => busy(fresh, line, async () => {
    const answer = await call("invite");
    store.remember({ invite: answer.invite, inviteUntil: answer.invite_expires_at });
    app.go(null);
  }, (error) => errorText(error.code)), { kind: "main" });

  const task = (text, done, place, detail) => el("li", {},
    el("button", { type: "button", className: `task${done ? " done" : ""}`, onclick: () => app.go(place) },
      el("span", { className: "box" }, done && doodle("check")), el("span", {}, text, detail && el("small", {}, detail))));

  return {
    update() {
      if (isOld() !== old) app.show({ stay: true });
    },
    node: el("section", { className: "screen" },
      app.meButton(),
      catsOnString(app.home?.me?.cat, null),
      heading(T.waiting.title),
      el("div", { className: "card code-card" },
        el("p", { className: `code${old ? " old" : ""}` }, invite || "...."),
        el("p", { className: "hint" }, old ? T.waiting.old : T.waiting.goodUntil(dayAndClock(inviteUntil)))),
      old ? fresh : send,
      line.node,
      el("p", { className: "waiting-line", role: "status" }, el("span", { className: "dots", "aria-hidden": "true" }, el("i"), el("i"), el("i")), T.waiting.status),
      el("h2", {}, T.waiting.meanwhile),
      el("ul", { className: "tasks" },
        task(T.waiting.nickname, nicknameAsked, "nickname", nickname),
        task(T.waiting.cat, Boolean(app.home?.me?.cat), "catMaker"),
        task(T.waiting.notifications, notify === "on", "notifications")),
      app.home?.left && button(T.kept.mine, () => app.go("kept"), { kind: "quiet" }),
      button(T.waiting.gotCode, () => app.go("start", { joining: true }), { kind: "quiet" })),
  };
}
