// Screen 9. Me: my name, the nickname, the look, the pause, by itself, notifications, privacy, about,
// and at the very end the way out.

import { codeAddress } from "../place.js";
import { APP_NAME, errorText, T } from "../texts.js";
import { tidyLine } from "../tidy.js";
import { when } from "../time.js";
import { busy, button, cat, doodle, el, field, heading, messageLine } from "../ui.js";
import { leaveRow } from "./leave.js";

export function me(app) {
  const { store, call } = app;
  const explain = (error) => errorText(error.code);
  const partner = app.partnerName();
  const mine = app.home?.me;

  // A line of text that can be changed. The Save button only shows when there is something to save.
  function changeable({ label, hint, value, save }) {
    const line = messageLine();
    const input = field({ label, hint, value, maxlength: 30, autocapitalize: "words", enterkeyhint: "done" });
    const keep = button(T.save, () => busy(keep, line, async () => {
      await save(tidyLine(input.input.value));
      line.say(T.saved, "good");
      input.input.defaultValue = tidyLine(input.input.value);
      keep.hidden = true;
      await app.refresh();
    }, explain), { kind: "small", hidden: true });
    input.input.addEventListener("input", () => {
      line.say("");
      keep.hidden = tidyLine(input.input.value) === input.input.defaultValue;
    });
    input.input.defaultValue = value;
    input.input.addEventListener("keydown", (event) => event.key === "Enter" && !keep.hidden && keep.click());
    return el("div", { className: "row" }, input.node, keep, line.node);
  }

  const name = changeable({
    label: T.me.name, value: store.state.name,
    save: async (typed) => store.remember({ name: (await call("me", { name: typed })).me.name }),
  });
  const nickname = changeable({
    label: T.me.nickname, hint: T.me.nicknameHint, value: store.state.nickname,
    save: async (typed) => store.remember({ nickname: (await call("me", { nickname: typed })).me.nickname ?? "", nicknameAsked: true }),
  });

  const saved = app.catSaved;
  app.catSaved = false;

  return {
    back: true,
    node: el("section", { className: "screen me" },
      el("div", { className: "portrait" }, cat(mine?.cat, { size: 150 }),
        el("div", { className: "row" }, heading(T.me.title), el("p", { className: "hint" }, partner ? T.me.seenAs(partner) : T.me.seenAsAlone),
          button(mine?.cat ? T.maker.change : T.maker.open, () => app.go("catMaker"), { kind: "small", icon: "pencil" }))),
      saved && el("p", { className: "message good", role: "status" }, T.maker.saved),
      name, nickname,
      look(app),
      partner && sharing(app, partner, explain),
      partner && byItself(app, partner),
      notificationsRow(app, explain),
      el("h2", {}, T.me.privacy),
      el("p", {}, T.me.privacyText),
      button(T.privacy.title, () => app.go("privacy")),
      about(),
      leaveRow(app)),
  };
}

function look(app) {
  const { store } = app;
  const choice = (name, value, inside, extra) => {
    const input = el("input", { type: "radio", name, value, checked: store.state[name] === value });
    input.addEventListener("change", () => {
      store.remember({ [name]: value });
      app.dress();
    });
    return el("label", { className: name, ...extra }, input, el("span", {}, inside));
  };
  return [
    el("h2", {}, T.me.look),
    el("fieldset", { className: "papers" }, el("legend", {}, T.me.paper),
      Object.entries(T.me.papers).map(([value, text]) => choice("paper", value, text))),
    el("fieldset", { className: "accents" }, el("legend", {}, T.me.color),
      Object.entries(T.colors).map(([value, text]) => choice("accent", value, el("span", { className: "only-read" }, text), { "data-accent": value, title: text }))),
  ];
}

function sharing(app, partner, explain) {
  const line = messageLine();
  const since = app.home?.me.paused_at;
  const change = button(since ? T.me.resume : T.me.pause, () => busy(change, line, async () => {
    await app.call("say", { kind: since ? "resume" : "pause", source: "tap" });
    await app.refresh();
    app.show({ stay: true });
  }, explain), { icon: since ? "play" : "pause", kind: since ? "main" : "" });
  return [
    el("h2", {}, T.me.sharing),
    el("div", { className: "row" },
      el("p", {}, el("b", {}, since ? T.me.sharingOff(when(since, app.now())) : T.me.sharingOn), " ", T.me.pauseHint(partner)),
      change, line.node),
  ];
}

function byItself(app, partner) {
  const { automations, paused_at: paused } = app.home?.me ?? {};
  const working = automations?.working ?? 0;
  return [
    el("h2", {}, T.me.auto),
    el("div", { className: "row" },
      el("p", {}, working ? (paused ? T.me.autoQuiet : T.me.autoSome)(working) : automations?.made ? T.me.autoStarted : T.me.autoNone(partner)),
      button(automations?.made ? T.me.autoOpen : T.me.autoStart, () => app.go("auto"), { icon: "phone" })),
  ];
}

function notificationsRow(app, explain) {
  const line = messageLine();
  const silent = app.silent();
  const last = app.home?.me.last_ok_at;
  const check = button(silent ? T.me.turnOn : T.me.check, () => {
    if (silent) return app.go("notifications");
    return busy(check, line, async () => {
      line.say(T.oneMoment);
      await app.notify.checkIn();
      await app.refresh();
      line.say(T.me.lineOn, "good");
    }, explain);
  }, { icon: "bell" });
  return [
    el("h2", {}, T.me.notifications),
    el("div", { className: "row" },
      el("p", {}, silent ? T.me.lineOff : T.me.lineOn, " ", !silent && last && T.me.lineLast(when(last, app.now()))),
      check, line.node),
  ];
}

function about() {
  const address = codeAddress(location);
  return [
    el("h2", {}, T.me.about),
    el("p", {}, el("b", {}, APP_NAME), ". ", T.me.aboutText),
    address && el("a", { className: "button", href: address, target: "_blank", rel: "noopener noreferrer" }, doodle("pencil"), el("span", {}, T.me.aboutLink)),
  ];
}
