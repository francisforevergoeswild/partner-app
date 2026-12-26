// "Delete everything": the question before it, and the screen for when not everything is gone yet.

import { errorText, T } from "../texts.js";
import { busy, button, cat, el, heading, messageLine } from "../ui.js";

// Asks twice, in one sheet. Nothing happens before the second yes.
export function askToLeave(app) {
  const partner = app.partnerName();
  const line = messageLine();
  let working = false;

  const keep = (props) => button(T.leave.keep, () => sheet.close(), props);
  const title = el("h2", { id: "question", tabindex: "-1" });
  const body = el("div", { className: "stack" });
  const sheet = el("dialog", { className: "card question", "aria-labelledby": "question" },
    cat(app.home?.me?.cat, { pose: "box", size: 110 }), title, body, line.node);

  function first() {
    title.textContent = T.leave.askTitle;
    body.replaceChildren(
      el("p", {}, T.leave.what),
      el("p", {}, partner ? T.leave.partnerSees(partner) : T.leave.alone),
      ...(app.home?.me?.automations?.made > 0 ? [el("p", { className: "hint" }, T.leave.shortcuts)] : []),
      keep(), button(T.leave.next, second, { kind: "quiet" }));
  }

  function second() {
    title.textContent = T.leave.sureTitle;
    const stay = keep();
    const yes = button(T.leave.yes, () => busy(yes, line, async () => {
      working = true;
      stay.disabled = true;
      line.say(T.leave.working);
      try {
        await app.leave();
      } finally {
        working = false;
        stay.disabled = false;
      }
    }, (error) => (error.code === "too_fast" ? errorText(error.code) : T.leave.noAnswer)), { kind: "quiet" });
    body.replaceChildren(el("p", {}, T.leave.sure), stay, yes);
    title.focus();
  }

  first();
  sheet.addEventListener("cancel", (event) => working && event.preventDefault());
  sheet.addEventListener("close", () => sheet.remove());
  document.querySelector(".screen").append(sheet);
  sheet.showModal();
}

// The row at the end of "You".
export function leaveRow(app) {
  return [
    el("h2", {}, T.leave.title),
    el("div", { className: "row" }, el("p", {}, T.leave.hint), button(T.leave.open, () => askToLeave(app))),
  ];
}

// Something broke in the middle. The app says so and goes on, and never says "gone" before it is true.
export function leaving(app) {
  const line = messageLine();
  const again = button(T.leave.again, () => busy(again, line, async () => {
    line.say(T.leave.working);
    await app.leave();
    line.say(T.leave.notYet, "bad"); // only seen when this screen is still here
  }, (error) => errorText(error.code)), { kind: "main" });
  return {
    node: el("section", { className: "screen" },
      cat(null, { pose: "box", kind: "alone" }),
      heading(T.leave.unfinishedTitle),
      el("p", { className: "lead" }, T.leave.unfinished),
      line.node, again),
  };
}
