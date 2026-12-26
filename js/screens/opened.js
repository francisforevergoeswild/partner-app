// One note from my partner, large. Opening it takes it off the pile. The one who sent it is not told.

import { note, photo } from "../notes.js";
import { T } from "../texts.js";
import { when } from "../time.js";
import { button, el, face, heading } from "../ui.js";
import { enlarge } from "../viewer.js";

export function opened(app, post) {
  app.markOpened([post]);
  return {
    back: true,
    node: el("section", { className: "screen opened" },
      heading(T.thought.of(app.partnerName())),
      el("p", { className: "hint whose" }, face(app.home?.partner?.cat), el("time", { datetime: post.at }, when(post.at, app.now()))),
      note(app, post, { live: true, picture: post.type === "picture" && photo(app, post, { onclick: enlarge }) }),
      button(T.thought.sendBack, () => app.go("thought"), { icon: "thought" }),
      button(T.kept.open, () => app.go("kept"), { kind: "quiet", icon: "pocket" })),
  };
}
