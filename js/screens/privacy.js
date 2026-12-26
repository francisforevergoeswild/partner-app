// What this app knows about you. Everybody can read it, also before the app asked for anything.
//
// Every sentence of this screen is true because of a line of code. Whoever changes that line has to change
// the sentence too. test/privacy.test.mjs holds the ones a test can check against the code.

import { DEFAULT_LOOK } from "../cat.js";
import { codeAddress } from "../place.js";
import { T } from "../texts.js";
import { cat, doodle, el, heading } from "../ui.js";

export function privacy(app) {
  const address = codeAddress(location);
  const list = (lines) => el("ul", { className: "facts" }, lines.map((line) => el("li", {}, line)));
  const part = ({ title, lines, more }) => [el("h2", {}, title), list(lines),
    more && el("details", { className: "card fold" }, el("summary", {}, more.title), list(more.lines))];
  return {
    back: true,
    node: el("section", { className: "screen privacy" },
      el("div", { className: "on-top" }, cat(app.home?.me?.cat ?? DEFAULT_LOOK, { size: 116 }),
        el("div", { className: "card" }, heading(T.privacy.title), el("p", {}, T.privacy.lead))),
      T.privacy.parts.map(part),
      address && el("a", { className: "button", href: address, target: "_blank", rel: "noopener noreferrer" }, doodle("pencil"), el("span", {}, T.me.aboutLink))),
  };
}
