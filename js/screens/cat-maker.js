// Screen 11. The cat maker. My cat stays on top while the choices go by under it, and every tap changes it.
// The groups, their names and what is in them come from CHOICES, so a new option in cat.js is here at once.

import { CHOICES } from "../cat.js";
import { colorOf, createChanges, randomLook } from "../maker.js";
import { errorText, T } from "../texts.js";
import { busy, button, cat, catsOnString, doodle, el, HEAD, heading, messageLine } from "../ui.js";

// Offered once, right after pairing.
export function catOffer(app) {
  const answer = (after) => () => {
    app.store.remember({ catAsked: true });
    after();
  };
  return {
    node: el("section", { className: "screen" },
      catsOnString(app.home?.me?.cat, app.home?.partner?.cat ?? {}),
      heading(T.maker.title),
      el("p", { className: "lead" }, T.maker.seenBy(app.partnerName() ?? T.maker.partner)),
      button(T.maker.open, answer(() => app.go("catMaker")), { kind: "main", icon: "pencil" }),
      button(T.maker.later, answer(() => app.show()), { kind: "quiet" }),
      el("p", { className: "hint" }, T.maker.laterHint)),
  };
}

const POSES = ["sit", "walk", "sleep", "box", "phone"]; // a tap on the cat shows the next one
const ON_THE_HEAD = ["eyes", "ears", "cheeks", "accessory"]; // too small to see on a whole little cat
const breath = () => new Promise((go) => setTimeout(go));

export function catMaker(app) {
  const { store, call } = app;
  const who = app.partnerName() ?? T.maker.partner;
  const mine = app.home?.me?.cat ?? null;
  const changes = createChanges(mine);
  const line = messageLine();
  let pose = POSES[0];
  let leaving = false;

  // ---------------------------------------------------------------- the cat on top

  const stage = el("button", { type: "button", className: "stage-cat", "aria-label": T.maker.yourCat, onclick: () => {
    pose = POSES[(POSES.indexOf(pose) + 1) % POSES.length];
    drawStage("next");
  } });
  function drawStage(kind = "") {
    stage.replaceChildren(cat(changes.look, { pose, size: 240, kind }));
  }

  // ---------------------------------------------------------------- the choices

  function pick(change, more) {
    changes.change(change, more);
    pose = POSES[0]; // a sleeping cat shows no eyes
    show(more ? "" : "picked", more ? 200 : 0);
  }

  function row([name, group]) {
    const seen = {};
    const choice = (value, label, inside, kind) => {
      const input = el("input", { type: "radio", name: `cat-${name}`, value: String(value), "aria-label": label });
      input.addEventListener("change", () => pick({ [name]: value }));
      seen[value] = input;
      return el("label", { className: kind, title: label }, input, inside);
    };
    const painted = (color) => {
      const spot = el("span", { className: "spot" });
      spot.style.setProperty("--spot", color);
      return spot;
    };

    const thumbs = [];
    const choices = group.options.map(({ value, name: label, color }) => {
      if (group.type === "color") return choice(value, label, painted(color), "swatch");
      const picture = el("span", { className: "thumb" });
      const look = () => ({ ...changes.look, [name]: value });
      let drawn = "";
      thumbs.push({
        isOld: () => drawn !== JSON.stringify(look()),
        draw() {
          drawn = JSON.stringify(look());
          // A long tail would stick its tip into a picture of the head.
          picture.replaceChildren(ON_THE_HEAD.includes(name) ? cat({ ...look(), tail: "short" }, { size: 80, part: HEAD }) : cat(look(), { size: 80 }));
        },
      });
      return choice(value, label, el("span", { className: "little" }, picture, el("small", {}, label)), "option");
    });

    // Any color, through the color picker of the phone.
    const any = group.type === "color" && el("input", { type: "color", "aria-label": `${T.maker.anyColor}, ${group.name}` });
    const anySpot = any && painted("");
    const anyLabel = any && el("label", { className: "any" }, any, anySpot, el("b", {}, T.maker.anyColor));
    if (any) {
      any.addEventListener("input", () => pick({ [name]: any.value }, { during: name }));
      any.addEventListener("change", () => {
        pick({ [name]: any.value }, { during: name });
        changes.settle();
        show();
      });
    }
    const plain = name === "patternColor" && el("p", { className: "hint" }, T.maker.plain);

    const node = el("fieldset", { className: `choices ${group.type}` }, el("legend", {}, group.name), plain, choices, anyLabel);
    return {
      node, thumbs,
      isNear: false,
      show() {
        const value = changes.look[name];
        for (const [one, input] of Object.entries(seen)) input.checked = one === String(value);
        if (plain) plain.hidden = changes.look.pattern !== "plain";
        if (!any) return;
        const own = !(value in seen);
        any.value = colorOf(name, value);
        anyLabel.classList.toggle("on", own);
        anySpot.style.setProperty("--spot", own ? any.value : "");
      },
    };
  }
  const rows = Object.entries(CHOICES).map(row);

  // Drawing a little cat takes a phone a moment, and there are many. So only the rows on the screen
  // are drawn, one cat at a time, and a new tap starts over.
  let turn = 0;
  async function drawThumbs(wait = 0) {
    const now = ++turn;
    if (wait) await new Promise((go) => setTimeout(go, wait));
    for (const thumb of rows.filter((one) => one.isNear).flatMap((one) => one.thumbs)) {
      if (now !== turn) return;
      if (!thumb.isOld()) continue;
      thumb.draw();
      await breath();
    }
  }
  const watch = new IntersectionObserver((seen) => {
    for (const { target, isIntersecting } of seen) rows.find((one) => one.node === target).isNear = isIntersecting;
    drawThumbs();
  }, { rootMargin: "250px" });
  for (const one of rows) watch.observe(one.node);

  // ---------------------------------------------------------------- the row of buttons, and leaving

  const undo = button("", () => {
    changes.undo();
    show("picked");
  }, { kind: "round", icon: "undo", "aria-label": T.maker.undo, title: T.maker.undo });
  const surprise = button(T.maker.surprise, () => pick(randomLook(changes.look)), { icon: "dice" });
  const back = button(T.maker.backToStart, () => {
    changes.backToStart();
    show("picked");
    window.scrollTo({ top: 0, behavior: "auto" });
  }, { kind: "quiet", icon: "undo" });

  const save = async (node, problem) => busy(node, problem, async () => {
    if (changes.isChanged || !mine) {
      const { me } = await call("me", { cat: changes.look });
      store.remember({ catAsked: true, ...(app.home ? { home: { ...app.home, me: { ...app.home.me, cat: me.cat } } } : {}) });
      app.catSaved = true;
    }
    leaving = true;
    app.go(null);
  }, (error) => errorText(error.code));
  const done = button(T.maker.save, () => save(done, line), { kind: "main" });

  function askFirst() {
    const problem = messageLine();
    const yes = button(T.maker.save, () => save(yes, problem), { kind: "main" });
    const question = el("dialog", { className: "card question", "aria-labelledby": "question" },
      cat(changes.look, { size: 120 }),
      el("h2", { id: "question" }, T.maker.leaveTitle),
      el("p", {}, T.maker.leaveText(who)),
      problem.node, yes,
      button(T.maker.leaveStay, () => question.close()),
      button(T.maker.leaveDrop, () => {
        leaving = true;
        app.go(null);
      }, { kind: "quiet" }));
    question.addEventListener("close", () => question.remove());
    screen.append(question);
    question.showModal();
  }

  function show(kind = "", wait = 0) {
    drawStage(kind);
    for (const one of rows) one.show();
    undo.disabled = !changes.canUndo;
    back.disabled = !changes.isChanged;
    line.say("");
    drawThumbs(wait);
  }

  const screen = el("section", { className: "screen maker" },
    el("div", { className: "stage" }, stage),
    el("div", {}, heading(T.maker.title), el("p", { className: "hint" }, T.maker.seenBy(who))),
    rows.map((one) => one.node),
    back,
    el("div", { className: "maker-bar" }, line.node, undo, surprise, done));
  show();

  return {
    back: true,
    node: screen,
    leave: () => {
      turn = -1;
      watch.disconnect();
    },
    // Asks once. Somebody who goes back a second time while the question is open means it.
    mayLeave() {
      if (leaving || !changes.isChanged || screen.querySelector(".question")) return true;
      askFirst();
      return false;
    },
  };
}
