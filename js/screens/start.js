// Screen 2. My name, and two doors: "I start" and "I have a code".

import { DEFAULT_LOOK } from "../cat.js";
import { readCode } from "../place.js";
import { errorText, T } from "../texts.js";
import { tidyLine } from "../tidy.js";
import { busy, button, catsOnString, el, field, heading, messageLine } from "../ui.js";
import { leftNow } from "./install.js";

const OTHER_CAT = { ...DEFAULT_LOOK, fur: "grey", pattern: "tuxedo", patternColor: "white" };

export function start(app, { joining = Boolean(app.store.state.gotCode) } = {}) {
  const { store, call } = app;
  const line = messageLine();
  const explain = (error) => errorText(error.code);

  const name = field({
    label: T.start.question, placeholder: T.start.placeholder, maxlength: 30, value: store.state.name, autocapitalize: "words", enterkeyhint: "done",
  });
  const code = field({
    label: T.start.codeQuestion, placeholder: T.start.codePlaceholder, value: store.state.gotCode, autocapitalize: "characters", autocorrect: "off",
    spellcheck: "false", enterkeyhint: "go", class: "code-input",
  });

  function myName() {
    const typed = tidyLine(name.input.value);
    if (typed) store.remember({ name: typed });
    else {
      line.say(T.start.noName, "bad");
      name.input.focus();
    }
    return typed;
  }

  const first = el("button", { type: "button", className: "door", onclick: () => busy(first, line, async () => {
    if (!myName()) return;
    line.say(T.oneMoment);
    const answer = await call("start", { name: myName() });
    store.remember({ token: answer.token, name: answer.name, invite: answer.invite, inviteUntil: answer.invite_expires_at, gotCode: "" });
    app.go(null);
  }, explain) }, el("b", {}, T.start.first), el("span", {}, T.start.firstHint));

  const second = el("button", { type: "button", className: "door", onclick: () => {
    if (!myName()) return;
    app.go("start", { joining: true });
  } }, el("b", {}, T.start.second), el("span", {}, T.start.secondHint));

  const pair = button(T.start.pair, () => busy(pair, line, async () => {
    if (!myName()) return;
    const typed = readCode(code.input.value);
    if (!typed) return line.say(T.start.noCode, "bad");
    line.say(T.oneMoment);
    // Somebody who started a pair of their own by mistake sends their key along, so it can be tidied up.
    const { nickname } = store.state;
    const cat = app.home?.me?.cat;
    const answer = await call("join", { name: myName(), code: typed });
    store.remember({ token: answer.token, name: answer.name, invite: "", inviteUntil: "", gotCode: "", paired: true });
    // What was picked while waiting in a pair of one comes along into this one.
    if (nickname || cat) await call("me", { ...(nickname ? { nickname } : {}), ...(cat ? { cat } : {}) }).catch(() => {});
    await app.refresh();
    app.go(null);
  }, explain), { kind: "main" });

  code.input.addEventListener("input", () => line.say(""));
  name.input.addEventListener("input", () => line.say(""));
  code.input.addEventListener("keydown", (event) => event.key === "Enter" && pair.click());
  name.input.addEventListener("keydown", (event) => event.key === "Enter" && name.input.blur());

  return {
    back: joining && Boolean(store.state.token),
    node: el("section", { className: "screen" },
      app.justLeft && leftNow(app.justLeft),
      catsOnString(app.home?.me?.cat, OTHER_CAT),
      heading(T.start.title),
      name.node,
      joining
        ? [code.node, app.home?.left && el("p", { className: "note" }, T.start.oldThings), line.node, pair, !store.state.token && button(T.start.otherWay, () => {
          store.remember({ gotCode: "" });
          app.go(null);
        }, { kind: "quiet" })]
        : [line.node, el("div", { className: "doors" }, first, second)],
      !store.state.token && button(T.privacy.title, () => app.go("privacy"), { kind: "quiet" })),
  };
}
