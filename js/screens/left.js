// The person on the other side deleted everything. It says what is known, and nothing about why.

import { errorText, T } from "../texts.js";
import { busy, button, catsOnString, el, heading, messageLine } from "../ui.js";
import { askToLeave } from "./leave.js";

export function left(app) {
  const { store, call } = app;
  const line = messageLine();
  const { gone } = app.home.left;

  const invite = button(T.left.invite, () => busy(invite, line, async () => {
    const answer = await call("invite");
    // What was half written was meant for somebody else.
    store.remember({ invite: answer.invite, inviteUntil: answer.invite_expires_at, invitedAgain: true, drafts: { quote: {}, song: {}, picture: {} } });
    app.picture = null;
    app.show();
  }, (error) => errorText(error.code)), { kind: "main", icon: "send" });

  return {
    // The last of their things can go while this screen is open.
    update() {
      if (app.home?.left?.gone !== gone) app.show({ stay: true });
    },
    node: el("section", { className: "screen" },
      app.meButton(),
      catsOnString(app.home.me.cat, null),
      heading(T.left.title(store.state.leftName || T.left.somebody)),
      el("p", { className: "lead" }, gone ? T.left.gone : T.left.going),
      el("p", {}, T.left.yours),
      line.node, invite,
      button(T.kept.mine, () => app.go("kept"), { icon: "pocket" }),
      button(T.leave.open, () => askToLeave(app), { kind: "quiet" })),
  };
}
