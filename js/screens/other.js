// Two screens nobody should see often.

import { DEFAULT_LOOK } from "../cat.js";
import { T } from "../texts.js";
import { button, cat, catsOnString, el, heading } from "../ui.js";

export function gone(app) {
  const { paired } = app.store.state;
  return {
    node: el("section", { className: "screen" }, catsOnString(DEFAULT_LOOK, null), heading(T.gone.title), el("p", { className: "lead" }, paired ? T.gone.text : T.gone.waited),
      button(T.gone.button, () => app.startAgain(), { kind: "main" })),
  };
}

export function notSetUp() {
  return { node: el("section", { className: "screen" }, cat(DEFAULT_LOOK, { pose: "box", kind: "alone" }), heading(T.notSetUp.title), el("p", { className: "lead" }, T.notSetUp.text)) };
}
