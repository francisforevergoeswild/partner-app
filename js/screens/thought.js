// "Thought of you": a quote, a song or a picture. First what it is, and what the two of them kept.

import { TYPES } from "../posts.js";
import { T } from "../texts.js";
import { button, doodle, el, heading } from "../ui.js";

const DRAWINGS = { quote: "quote", song: "music", picture: "camera" };

export function picks(app) {
  return el("div", { className: "picks" }, TYPES.map((type) =>
    el("button", { type: "button", className: `pick ${type}`, onclick: () => app.go("write", { type }) },
      el("span", { className: "blob" }, doodle(DRAWINGS[type])),
      el("span", {}, el("b", {}, T.thought.picks[type]), el("span", {}, T.thought.pickHints[type])))));
}

export function thought(app) {
  return {
    back: true,
    node: el("section", { className: "screen thought" },
      heading(T.thought.title(app.partnerName())),
      picks(app),
      button(T.kept.open, () => app.go("kept"), { kind: "quiet", icon: "pocket" })),
  };
}
