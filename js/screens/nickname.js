// Screen 4. What do I call my partner? The example shows how a notice will sound.

import { DEFAULT_LOOK } from "../cat.js";
import { errorText, T } from "../texts.js";
import { tidyLine } from "../tidy.js";
import { busy, button, catsOnString, el, field, heading, messageLine } from "../ui.js";

export function nickname(app) {
  const { store, call } = app;
  const line = messageLine();
  const partner = app.home?.partner;
  const input = field({
    label: T.nickname.title, labelHidden: !partner, placeholder: T.nickname.placeholder, maxlength: 30, value: store.state.nickname, autocapitalize: "words", enterkeyhint: "done",
  });

  const example = el("span", {});
  const write = () => {
    example.textContent = T.nickname.your(tidyLine(input.input.value) || T.nickname.placeholder);
    line.say("");
  };
  input.input.addEventListener("input", write);
  write();

  async function keep(nickname) {
    if (nickname || store.state.nickname) await call("me", { nickname });
    store.remember({ nickname, nicknameAsked: true });
    await app.refresh();
    app.go(null);
  }
  const save = button(T.save, () => busy(save, line, async () => {
    const typed = tidyLine(input.input.value);
    if (!typed) return input.input.focus();
    await keep(typed);
  }, (error) => errorText(error.code)), { kind: "main" });
  input.input.addEventListener("keydown", (event) => event.key === "Enter" && save.click());

  const skip = partner
    ? button(T.nickname.skip(partner.name), () => busy(skip, line, () => keep(""), (error) => errorText(error.code)), { kind: "quiet" })
    : button(T.nickname.later, () => app.go(null), { kind: "quiet" });

  return {
    node: el("section", { className: "screen" },
      catsOnString(app.home?.me?.cat ?? DEFAULT_LOOK, partner ? partner.cat ?? DEFAULT_LOOK : null),
      heading(partner ? T.nickname.paired(partner.name) : T.nickname.title),
      input.node,
      el("div", { className: "card example" },
        el("p", { className: "sentence" }, example, " ", el("mark", {}, T.nickname.example)),
        el("p", { className: "hint" }, T.nickname.exampleHint)),
      el("p", { className: "hint" }, T.nickname.secret),
      line.node, save, skip),
  };
}
