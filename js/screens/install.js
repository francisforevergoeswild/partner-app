// The first page a stranger sees, in a browser tab: what this is, and how it gets on the Home Screen of
// the phone in their hand. The code of an invite stays in view, because an app on an iPhone's Home
// Screen starts with an empty memory.

import { DEFAULT_LOOK } from "../cat.js";
import { inviteLink } from "../place.js";
import { T } from "../texts.js";
import { button, copy, el, heading, messageLine, rich, twoPhones } from "../ui.js";

const CATS = [{ ...DEFAULT_LOOK, fur: "grey", pattern: "tuxedo", patternColor: "white" }, DEFAULT_LOOK];

export function install(app) {
  const { device, store } = app;
  const { kind } = device;
  const words = T.install;
  const code = store.state.gotCode;
  const line = messageLine();

  // Whoever reads the steps for the device in their hand has opened the page already.
  const stepsFor = (one, here = false) => el("ol", { className: "steps" },
    [!here && words.open[one], ...words.steps[one]].filter(Boolean).map((step) => el("li", {}, el("span", {}, rich(step)))));

  const copyLine = messageLine();
  const copyCode = button(T.copy, async () => copyLine.say(await copy(code) ? T.copied : T.copyFailed), { icon: "copy", kind: "small", "aria-label": words.copyCode });
  // The code stays at the top edge while the steps go by under it.
  const codeCard = code && [
    el("h2", {}, words.codeTitle),
    el("div", { className: "card code-strip" }, el("p", { className: "code" }, code), copyCode, copyLine.node),
    el("p", {}, device.isTooOld ? words.codeOld : device.isIPhone ? words.codeIPhone : words.codeOther),
  ];

  // The browser offers this only when it can put the app on the Home Screen with one tap.
  const offer = app.installOffer && !device.isIPhone && button(words.button, async () => {
    const asked = app.installOffer;
    app.installOffer = null;
    asked.prompt();
    const { outcome } = await asked.userChoice;
    if (outcome === "accepted") line.say(words.installed, "good");
    else app.show();
  }, { icon: "phone", kind: kind === "computer" ? "" : "main" });
  const stay = !device.isIPhone && button(words.stay, () => {
    store.remember({ inTab: true });
    app.show();
  }, { kind: offer && kind !== "computer" ? "" : "main" });

  const link = code ? inviteLink(location, code) : location.origin + location.pathname;
  const elsewhere = ["notSafari", "notChrome"].includes(kind);
  const mine = device.isTooOld
    ? [el("h2", {}, words.oldTitle), words.old.map((text) => el("p", {}, text))]
    : [
      el("h2", {}, words.titles[kind]),
      words.leads[kind] && el("p", {}, words.leads[kind]),
      elsewhere && button(words.copyLink, async () => line.say(await copy(link) ? T.copied : T.copyFailed), { icon: "copy" }),
      elsewhere && line.node,
      kind === "android" && offer ? [offer, el("p", { className: "hint" }, words.offerHint)] : stepsFor(kind, true),
      !device.isIPhone && !device.canNotify && el("p", { className: "message bad" }, words.noNotifications),
      stay,
      kind !== "android" && offer,
    ];

  const others = ["iphone", "ipad", "android", "computer"].filter((one) => one !== kind && !(kind === "notSafari" && one === "iphone") && !(kind === "notChrome" && one === "android"));
  return {
    node: el("section", { className: "screen first-page" },
      el("div", { className: "stack wide" },
        app.justLeft && leftNow(app.justLeft),
        twoPhones(CATS, words.says, words.picture),
        heading(words.title),
        el("p", { className: "lead" }, words.lead),
        el("p", { className: "hint" }, words.free),
        button(T.privacy.title, () => app.go("privacy"), { kind: "link" })),
      el("div", { className: "stack wide" },
        codeCard, mine, !elsewhere && line.node,
        el("details", { className: "card fold" }, el("summary", {}, words.different),
          others.map((one) => [el("h3", {}, words.names[one]), stepsFor(one)])))),
  };
}

// Right after "Delete everything", on whichever screen comes first then.
export function leftNow({ shortcuts }) {
  return el("div", { className: "card", role: "status" }, el("p", {}, el("b", {}, T.leave.done)), shortcuts && el("p", { className: "hint" }, T.leave.doneShortcuts));
}
