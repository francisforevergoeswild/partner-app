// Screen 7. The sheet for a sentence. It always shows the whole sentence before it goes out.

import { errorText, READY_SENTENCES, T } from "../texts.js";
import { tidyLine as tidy } from "../tidy.js";
import { busy, button, cat, doodle, el, field, heading, messageLine } from "../ui.js";

const MOST = 80;
const letters = (text) => [...text].length;
const ended = (text) => (/[.!?\u2026\u3002]$/.test(text) ? text : `${text}.`);

export function say(app, { kind = "say", text = "", editing = null } = {}) {
  const { store, call } = app;
  const me = app.home.me.name;
  const line = messageLine();
  const explain = (error) => errorText(error.code);
  const noData = kind === "no_data";

  const words = el("mark", {});
  const preview = el("div", { className: "card preview" },
    el("p", { className: "hint" }, T.say.preview),
    el("p", { className: "sentence" }, el("span", {}, me, " "), words),
    noData && el("p", { className: "more" }, T.say.noDataMore),
    el("p", { className: "hint" }, T.say.previewHint(me)));

  if (noData) {
    words.textContent = T.say.noData;
    const send = button(T.say.send, () => busy(send, line, async () => {
      app.sent(await call("say", { kind, source: "tap" }));
      app.go(null);
    }, explain), { icon: "send", kind: "main" });
    return {
      back: true,
      node: el("section", { className: "screen sheet" },
        heading(T.say.title(app.partnerName())),
        el("div", { className: "on-top" }, cat(app.home.me.cat, { pose: "phone", size: 116 }), preview),
        el("p", { className: "note" }, doodle("noData"), el("span", {}, T.say.noDataHint)), line.node, send),
    };
  }

  const input = field({ label: T.say.label(me), placeholder: T.say.placeholder, value: text, maxlength: MOST * 2, enterkeyhint: "send", autocapitalize: "none" });
  const left = el("p", { className: "hint left", role: "status" });
  const keep = el("input", { type: "checkbox", id: "keep" });
  const keepRow = el("label", { className: "tick", htmlFor: "keep" }, keep, el("span", { className: "box" }, doodle("check")), T.say.keep);

  function write() {
    const typed = tidy(input.input.value);
    const rest = MOST - letters(typed);
    words.textContent = typed ? ended(typed) : "...";
    left.textContent = rest <= 20 ? T.say.left(Math.max(rest, 0)) : "";
    left.classList.toggle("bad", rest < 0);
    keepRow.hidden = editing !== null || !typed || [...READY_SENTENCES, ...store.state.sentences].includes(typed);
    line.say(rest < 0 ? T.errors.too_long : "", "bad");
  }
  input.input.addEventListener("input", write);
  write();

  const ready = () => {
    const typed = tidy(input.input.value);
    if (typed && letters(typed) <= MOST) return typed;
    line.say(typed ? T.errors.too_long : T.say.empty, "bad");
    input.input.focus();
    return null;
  };
  const remember = (sentences) => store.remember({ sentences: [...new Set(sentences)].filter((one) => !READY_SENTENCES.includes(one)) });

  const send = button(editing === null ? T.say.send : T.say.changeSave, () => busy(send, line, async () => {
    const typed = ready();
    if (!typed) return;
    if (editing !== null) {
      remember(store.state.sentences.map((one) => (one === editing ? typed : one)));
    } else {
      const answer = await call("say", { kind, text: typed, source: "tap" });
      if (keep.checked && !keepRow.hidden) remember([...store.state.sentences, typed]);
      app.sent(answer);
    }
    app.go(null);
  }, explain), { icon: editing === null ? "send" : "check", kind: "main" });
  input.input.addEventListener("keydown", (event) => event.key === "Enter" && send.click());

  const kept = el("ul", { className: "kept" });
  function writeKept() {
    kept.replaceChildren(...store.state.sentences.map((one) => el("li", {},
      el("span", {}, one),
      button(T.say.change, () => app.go("say", { text: one, editing: one }), { kind: "link" }),
      button(T.say.remove, () => {
        remember(store.state.sentences.filter((other) => other !== one));
        writeKept();
        write();
      }, { kind: "link" }))));
    keptTitle.hidden = store.state.sentences.length === 0;
  }
  const keptTitle = el("h2", {}, T.say.kept);
  writeKept();

  return {
    back: true,
    // An empty line is waiting for words, so the keyboard may come. A ready sentence only needs a look.
    focus: text ? null : input.input,
    node: el("section", { className: "screen sheet" },
      heading(editing === null ? T.say.title(app.partnerName()) : T.say.changing),
      input.node, left, preview, keepRow, line.node, send,
      editing === null && [keptTitle, kept]),
  };
}
