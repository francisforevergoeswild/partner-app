// Screen 11. One thing at a time: the steps in Apple's Shortcuts app, in a few small parts.
//
// The key is made when the part that needs it opens. It lives in this function and nowhere else, so
// it is gone as soon as somebody leaves this page.

import { findOne, KINDS, LAYOUTS, partsFor, readsOf, stateOf, titleOf } from "../guide.js";
import { errorText, T } from "../texts.js";
import { when } from "../time.js";
import { agoText, busy, button, copy, doodle, el, heading, messageLine, rich } from "../ui.js";
import { askAuto, pausedNote } from "./auto.js";

export function autoSteps(app, { kind, place }) {
  const { store, call } = app;
  const explain = (error) => errorText(error.code);
  const partner = app.partnerName();
  const words = T.auto.kinds[kind];

  let key = null;
  let making = false;
  let open = 0;
  let copied = ""; // what was copied last: "address", "key" or "body"
  // The phone itself knows whether it is an Android phone. Which Shortcuts app it has, only the person can see.
  const { isAndroid, isIPhone } = app.device;
  const choices = LAYOUTS.filter((one) => (isAndroid ? one === "android" : one !== "android" || !isIPhone));
  let layout = choices.includes(store.state.layout) ? store.state.layout : choices[0];
  let known = app.auto !== null;
  let heardHere = false; // the first notice came in while this page was open

  const mine = () => findOne(app.auto?.automations ?? [], kind, place);
  const line = messageLine(); // about the key
  const topLine = messageLine();
  const top = el("div", { className: "stack" });
  const status = el("div", { className: "listening", role: "status" });
  const chooser = el("div");
  const parts = el("ol", { className: "parts" });
  const body = el("div", { className: "stack wide" });
  // It works already, so the steps are folded away.
  let again = known && stateOf(mine()) === "works";

  // ---------------------------------------------------------------- the key

  async function makeKey() {
    if (making) return;
    making = true;
    const folded = again;
    line.say("");
    drawParts();
    try {
      const one = mine();
      const answer = one ? await call("automation_key", { id: one.id }) : await call("automation_add", { kind, place });
      key = answer.key;
      copied = "";
      heardHere = false;
      again = false; // from here on it is like the first time
      const others = app.auto.automations.filter((other) => other.id !== answer.automation.id);
      app.auto = { ...app.auto, automations: [...others, answer.automation] };
      app.refresh();
    } catch (error) {
      line.say(explain(error), "bad");
      // Another phone of mine was faster. With the true list the next try is the right one.
      if (["already_there", "not_found"].includes(error.code)) await askAuto(app);
    }
    making = false;
    if (again === folded) drawParts();
    else draw();
    drawStatus();
  }

  const values = {
    address: () => app.address,
    key: () => key,
    body: () => key && JSON.stringify({ key }),
  };
  const copyWords = { address: T.auto.copyAddress, key: T.auto.copyKey, body: T.auto.copyBody };

  function give(what) {
    const value = values[what]();
    if (!value) {
      if (making) return el("p", { className: "hint" }, T.oneMoment);
      const one = mine();
      return el("div", { className: "stack" }, one && el("p", { className: "hint" }, T.auto.keyOnce),
        button(one ? T.auto.keyNew : T.auto.keyAgain, makeKey), line.node);
    }
    const problem = messageLine();
    const shown = el("p", { className: "value" }, value);
    const copyIt = button(copyWords[what], async () => {
      if (await copy(value)) {
        copied = what;
        for (const other of parts.querySelectorAll(".copy")) other.dress();
      } else {
        shown.classList.add("whole");
        problem.say(T.copyFailed, "bad");
      }
    }, { kind: "copy", icon: "copy" });
    copyIt.dress = () => {
      const done = copied === what;
      copyIt.classList.toggle("copied", done);
      copyIt.replaceChildren(doodle(done ? "check" : "copy"), el("span", {}, done ? T.auto.copiedNow : copyWords[what]));
    };
    copyIt.dress();
    return el("div", { className: "give" }, shown, copyIt, problem.node);
  }

  // ---------------------------------------------------------------- the parts

  function drawParts() {
    const held = parts.contains(document.activeElement); // a new drawing must not lose the place of a keyboard
    const list = partsFor(kind, layout);
    parts.replaceChildren(...list.map((part, i) => {
      const last = i === list.length - 1;
      const isOpen = i === open;
      const head = el("button", { type: "button", className: "part-head", "aria-expanded": String(isOpen), onclick: () => turnTo(isOpen ? -1 : i) },
        el("b", {}, part.title), i < open ? doodle("check") : el("small", {}, T.auto.partOf(i + 1, list.length)));
      const inside = isOpen && el("div", { className: "part-body" },
        el("ol", { className: "steps" }, part.steps.map((step) => el("li", {}, el("div", {},
          el("p", {}, rich(step.text, { place })),
          step.hint && el("p", { className: "hint" }, rich(step.hint, { place, partner })),
          step.open && isIPhone && el("a", { className: "button small", href: "shortcuts://" }, el("span", {}, T.auto.steps.openButton)),
          step.give && give(step.give),
          step.wait && status)))),
        last
          ? button(T.auto.finish, () => app.go(null), { kind: "main" })
          : button(T.auto.nextPart, () => turnTo(i + 1), { kind: "main" }));
      return el("li", { className: `card part${isOpen ? " open" : ""}` }, head, inside);
    }));
    if (held) parts.querySelector("[aria-expanded=true]")?.focus({ preventScroll: true });
  }

  function turnTo(i) {
    open = i;
    // Whoever goes on has found the right look of the app. From now on one line about it is enough.
    if (i > 0) {
      store.remember({ layout });
      drawChooser(false);
    }
    const part = partsFor(kind, layout)[i];
    const needsKey = part?.steps.some((step) => step.give === "key" || step.give === "body");
    drawParts();
    const head = parts.children[i]?.querySelector(".part-head");
    head?.focus({ preventScroll: true });
    head?.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    if (needsKey && !key && !mine()) makeKey();
  }

  function drawChooser(change = !store.state.layout) {
    if (isAndroid) return;
    if (!change) {
      return chooser.replaceChildren(el("p", { className: "hint" }, T.auto.stepsFor[layout], " ",
        button(T.auto.layoutChange, () => {
          drawChooser(true);
          chooser.querySelector("input:checked").focus({ preventScroll: true });
        }, { kind: "link" })));
    }
    const choice = (value) => {
      const input = el("input", { type: "radio", name: "layout", value, checked: layout === value });
      input.addEventListener("change", () => {
        layout = value;
        store.remember({ layout });
        open = 0;
        draw();
        drawChooser(true);
        chooser.querySelector("input:checked").focus({ preventScroll: true });
      });
      const sign = T.auto.layoutSigns[value];
      return el("label", { className: `layout ${value}` }, input, el("span", {}, sign && doodle(`sign-${value}`), el("b", {}, T.auto.layouts[value]), sign && el("small", {}, sign)));
    };
    chooser.replaceChildren(el("fieldset", { className: "layouts" }, el("legend", {}, T.auto.layout), choices.map(choice),
      el("p", { className: "hint" }, T.auto.layoutHint)));
  }

  // ---------------------------------------------------------------- does it work?

  function drawStatus() {
    const one = mine();
    const works = stateOf(one) === "works";
    if (works) {
      status.replaceChildren(el("span", { className: "box" }, doodle("check")),
        el("p", {}, el("b", {}, T.auto.works), " ", heardHere ? T.auto.worksNow(partner) : agoText(one.last_used_at, app.now, T.auto.lastHeard)));
    } else {
      status.replaceChildren(el("span", { className: "dots", "aria-hidden": "true" }, el("i"), el("i"), el("i")),
        el("p", {}, app.auto?.paused_at ? T.auto.waitingPaused : T.auto.waiting));
    }
    status.classList.toggle("works", works);
    top.replaceChildren(...[
      app.auto?.paused_at && pausedNote(app, topLine, look),
      app.auto?.paused_at && topLine.node,
      !works && one && !key && el("p", { className: "note" }, doodle("phone"), el("span", {}, T.auto.startedBefore)),
      again && works && el("div", { className: "card heard" }, el("span", { className: "box" }, doodle("check")),
        el("p", {}, el("b", {}, T.auto.works), " ", T.auto.firstHeard(when(one.first_used_at, app.now())), " ", agoText(one.last_used_at, app.now, T.auto.lastHeard))),
    ].filter(Boolean));
  }

  function removal() {
    const problem = messageLine();
    const row = el("div", { className: "stack" });
    const ask = button(T.auto.remove, () => {
      const yes = button(T.auto.removeYes, () => busy(yes, problem, async () => {
        const { id } = mine();
        await call("automation_remove", { id });
        app.auto = { ...app.auto, automations: app.auto.automations.filter((one) => one.id !== id) };
        app.autoRemoved = true;
        app.go(null);
      }, explain), { kind: "small" });
      const no = button(T.auto.removeNo, () => row.replaceChildren(ask), { kind: "small" });
      row.replaceChildren(el("p", {}, T.auto.removeSure), el("div", { className: "two" }, no, yes), problem.node);
      no.focus();
    }, { kind: "quiet" });
    row.append(ask);
    return row;
  }

  function draw() {
    if (!known) return body.replaceChildren(el("p", { className: "hint", role: "status" }, app.offline ? T.auto.offlineEmpty : T.oneMoment));
    const steps = [
      words.needs && el("p", { className: "note" }, doodle(KINDS[kind].doodle), el("span", {}, words.needs)),
      chooser,
      layout === "android" && el("p", { className: "note" }, doodle("phone"), el("span", {}, T.auto.androidUntested)),
      el("p", {}, (layout === "android" ? T.auto.smallAndroid : T.auto.small)(partsFor(kind, layout).length)),
      parts,
      el("details", { className: "card fold" }, el("summary", {}, T.auto.help),
        el("ul", {}, T.auto.helpLines[layout].map((text) => el("li", {}, rich(text))))),
    ].filter(Boolean);
    body.replaceChildren(top,
      ...(again ? [el("details", { className: "again" }, el("summary", {}, T.auto.again), el("p", { className: "hint" }, T.auto.againHint), ...steps)] : steps),
      ...(mine() ? [removal()] : []));
    drawChooser();
    drawParts();
    drawStatus();
  }

  async function look() {
    const before = stateOf(mine());
    await askAuto(app);
    if (!known) {
      known = app.auto !== null;
      again = stateOf(mine()) === "works";
      return draw();
    }
    const now = stateOf(mine());
    if (before === "made" && now === "works") {
      heardHere = true;
      app.refresh();
    }
    drawStatus();
  }

  draw();
  return {
    back: true,
    look,
    lookEvery: () => (!known || stateOf(mine()) === "made" ? 2 : 20),
    node: el("section", { className: "screen auto" },
      heading(titleOf(kind, place)),
      el("p", { className: "reads" }, T.auto.partnerReads(partner), " ", el("mark", {}, readsOf(kind, place, app.home.me.name))),
      body),
  };
}
