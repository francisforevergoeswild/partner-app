// Screen 10. What my phone can say by itself: my places, my phone, and what already works.

import { findOne, KINDS, OF_A_PLACE, OF_THE_PHONE, stateOf, titleOf } from "../guide.js";
import { errorText, T } from "../texts.js";
import { tidyLine } from "../tidy.js";
import { when } from "../time.js";
import { agoText, busy, button, cat, doodle, el, field, heading, messageLine, rich } from "../ui.js";

const MOST_PLACE = 30;

// Asks the post office what is set up. The answer never holds a key.
export async function askAuto(app) {
  try {
    app.auto = await app.call("automations");
    app.offline = false;
  } catch (error) {
    if (error.code === "offline") app.offline = true;
  }
}

export function pausedNote(app, line, after) {
  return el("p", { className: "note" }, doodle("pause"), el("span", {}, T.auto.paused, " ",
    button(T.home.resume, (event) => busy(event.currentTarget, line, async () => {
      await app.call("say", { kind: "resume", source: "tap" });
      await after();
      app.refresh();
    }, (error) => errorText(error.code)), { kind: "link" })));
}

export function auto(app) {
  const explain = (error) => errorText(error.code);
  const body = el("div", { className: "stack wide" });
  const line = messageLine();
  let drawn = "";
  let hold = false; // while somebody writes a name or thinks about a question, nothing moves

  // The note after a removed thing is shown once.
  const removed = app.autoRemoved && el("p", { className: "note" }, doodle("check"), el("span", {}, T.auto.removed, " ", rich(T.auto.removedHow[app.store.state.layout || "new"])));
  app.autoRemoved = false;

  function draw() {
    if (hold) return;
    const print = JSON.stringify([app.auto, app.offline]);
    if (print === drawn) return;
    drawn = print;
    if (!app.auto) return body.replaceChildren(app.offline ? cat(app.home?.me?.cat, { pose: "phone", kind: "alone" }) : "", el("p", { className: "hint", role: "status" }, app.offline ? T.auto.offlineEmpty : T.oneMoment));
    const { places, paused_at: paused } = app.auto;
    body.replaceChildren(...[
      app.offline && el("p", { className: "note" }, doodle("noData"), el("span", {}, T.auto.offline)),
      paused && pausedNote(app, line, look),
      line.node,
      el("h2", {}, T.auto.places),
      el("p", { className: "hint" }, T.auto.placesHint),
      ...places.map(placeCard),
      addPlace(places),
      el("h2", {}, T.auto.phone),
      el("ul", { className: "card things" }, OF_THE_PHONE.map((kind) => thing(kind, null))),
      ...(app.device.isAndroid ? [] : [android(false)]),
    ].filter(Boolean));
  }

  async function look() {
    await askAuto(app);
    draw();
  }

  function thing(kind, place) {
    const one = findOne(app.auto.automations, kind, place);
    const state = stateOf(one);
    return el("li", {}, el("button", { type: "button", className: `thing ${state}`, onclick: () => app.go("autoSteps", { kind, place }) },
      doodle(KINDS[kind].doodle),
      el("span", {}, el("b", {}, titleOf(kind, place)), state === "works"
        ? el("small", {}, T.auto.firstHeard(when(one.first_used_at, app.now())), " ", agoText(one.last_used_at, app.now, T.auto.lastHeard))
        : el("small", {}, T.auto.states[state])),
      el("span", { className: "box" }, state === "works" && doodle("check"), state === "works" && el("span", { className: "only-read" }, T.auto.states.works))));
  }

  function placeCard(place) {
    const mine = app.auto.automations.filter((one) => one.place === place).length;
    const foot = el("div", { className: "place-foot" });
    const ask = button(T.auto.placeRemove(place), () => {
      hold = true;
      const yes = button(T.auto.removeYes, () => busy(yes, line, async () => {
        app.auto = { ...app.auto, ...(await app.call("place_remove", { place })) };
        app.autoRemoved = mine > 0;
        hold = false;
        app.show({ stay: true });
        app.refresh();
      }, explain), { kind: "small" });
      const no = button(T.auto.removeNo, () => {
        hold = false;
        foot.replaceChildren(ask);
        ask.focus();
      }, { kind: "small" });
      foot.replaceChildren(el("p", {}, T.auto.placeRemoveSure(place, mine)), el("div", { className: "two" }, no, yes));
      no.focus();
    }, { kind: "link" });
    foot.append(ask);
    return el("div", { className: "card place" }, el("h3", {}, place), el("ul", { className: "things" }, OF_A_PLACE.map((kind) => thing(kind, place))), foot);
  }

  // One tap for the usual places, and a line to write any other name.
  function addPlace(places) {
    const problem = messageLine();
    const add = (name, node) => busy(node, problem, async () => {
      const answer = await app.call("place_add", { place: name });
      app.auto = { ...app.auto, places: answer.places };
      hold = false;
      drawn = ""; // a place that is there already changes nothing, but the line to write in has to close
      draw();
    }, explain);
    const known = places.map((place) => place.toLowerCase());
    const chips = T.auto.readyPlaces.filter((place) => !known.includes(place.toLowerCase()))
      .map((place) => button(place, (event) => add(place, event.currentTarget), { kind: "chip", icon: "plus" }));
    const row = el("div", { className: "stack" });
    const own = button(T.auto.ownPlace, () => {
      hold = true;
      const { node, input } = field({ label: T.auto.placeLabel, placeholder: T.auto.placePlaceholder, maxlength: MOST_PLACE, autocapitalize: "words", enterkeyhint: "done" });
      const save = button(T.auto.placeSave, () => {
        const name = tidyLine(input.value);
        if (!name) return problem.say(T.auto.placeEmpty, "bad");
        return add(name, save);
      }, { kind: "main" });
      input.addEventListener("input", () => problem.say(""));
      input.addEventListener("keydown", (event) => event.key === "Enter" && save.click());
      row.replaceChildren(node, save, problem.node);
      input.focus();
    }, { kind: "chip own", icon: "plus" });
    row.append(el("div", { className: "chips" }, chips, own), problem.node);
    return row;
  }

  function android(open) {
    return el("details", { className: "card fold", open }, el("summary", {}, T.auto.androidTitle),
      el("div", { className: "stack folded" },
        T.auto.androidLines.map((text, i) => [el("p", {}, open && i === 2 ? T.auto.androidHere : text), i === 1 && el("p", { className: "value whole" }, app.address, el("br"), '{"key":"..."}')]).flat()));
  }

  draw();
  return {
    back: true,
    look,
    // Somebody who just played a shortcut wants to see it here soon.
    lookEvery: () => (!app.auto || app.auto.automations.some((one) => stateOf(one) === "made") ? 4 : 20),
    node: el("section", { className: "screen auto" }, heading(T.auto.title),
      el("p", {}, T.auto.lead(app.partnerName(), app.device.isAndroid ? T.auto.inAndroid : T.auto.inShortcuts).join(" ")),
      removed,
      app.device.isAndroid && android(true),
      body),
  };
}
