// The small tools every screen is built with.
//
// Words from a person only ever get on the page through el() and textContent, so they are always
// text. The one place that reads markup is drawing(), for the app's own pens and the cats.

import { catSvg, cleanLook } from "./cat.js";
import { DOODLES, STRINGS } from "./doodles.js";
import { ago } from "./time.js";

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (name.startsWith("on")) node.addEventListener(name.slice(2), value);
    else if (["value", "checked", "disabled", "className", "htmlFor"].includes(name)) node[name] = value;
    else node.setAttribute(name, value === true ? "" : value);
  }
  node.append(...children.flat(Infinity).filter((child) => child !== undefined && child !== null && child !== false));
  return node;
}

function drawing(markup) {
  const frame = document.createElement("template");
  frame.innerHTML = markup;
  return frame.content.firstElementChild;
}

export function doodle(name) {
  const node = drawing(DOODLES[name]);
  node.setAttribute("aria-hidden", "true");
  node.classList.add("doodle");
  return node;
}

// Drawing a cat takes a phone a moment, and the same one is on the page many times. So each is drawn once.
const drawn = new Map();
const MOST_DRAWN = 80;

// The look comes from the other person's phone, so it goes through cleanLook first.
// "part" is a square of the drawing, for when only the head should show.
export function cat(look, { pose = "sit", size = 180, title, part, kind = "" } = {}) {
  const key = JSON.stringify([cleanLook(look), pose]);
  const known = drawn.get(key) ?? drawing(catSvg(cleanLook(look), { pose }));
  drawn.delete(key); // and back in at the end, so the ones nobody needs any more go first
  drawn.set(key, known);
  if (drawn.size > MOST_DRAWN) drawn.delete(drawn.keys().next().value);
  const picture = known.cloneNode(true);
  picture.setAttribute("aria-hidden", "true");
  picture.setAttribute("width", size);
  picture.setAttribute("height", size);
  if (part) picture.setAttribute("viewBox", part);
  // The title can hold a name, so it never becomes part of the markup.
  return el("span", { className: `cat ${part ? "close-up " : ""}${kind}`.trim(), "data-pose": pose, ...(title ? { role: "img", "aria-label": title } : { "aria-hidden": "true" }) }, picture);
}

// Only the head, for the lists: whose is this?
export const HEAD = "17 -13 160 160";
export const face = (look, size = 34) => cat(look, { size, part: HEAD, kind: "face" });

// The piece of string between two cats. "loose" while nobody holds the other end.
export function catsOnString(mine, theirs) {
  const string = drawing(STRINGS[theirs ? "held" : "loose"]);
  string.classList.add("string");
  return el("div", { className: `cats-on-string${theirs ? "" : " alone"}`, "aria-hidden": "true" },
    cat(mine, { size: 132 }), theirs && cat(theirs, { size: 132 }), string);
}

// What the app is, in one picture: two phones that lie in two places, and on each one the cat of the other.
export function twoPhones(cats, words, title) {
  return el("div", { className: "two-phones", role: "img", "aria-label": title }, cats.map((look, i) =>
    el("div", { className: "phone" }, doodle("bigPhone"), cat(look, { pose: i ? "sit" : "walk", size: 104 }), el("span", { className: "says" }, rich(words[i])))));
}

export function button(text, onclick, { kind = "", icon, ...props } = {}) {
  return el("button", { type: "button", className: `button ${kind}`.trim(), onclick, ...props },
    icon && doodle(icon), el("span", {}, text));
}

// The heading of a screen. It takes the focus when the screen opens, so a screen reader starts there.
export function heading(...words) {
  return el("h1", { tabindex: "-1" }, ...words);
}

export function field({ label, labelHidden, hint, tag = "input", ...props }) {
  const id = `field-${label.replace(/\W+/g, "-").toLowerCase()}`;
  const input = el(tag, { id, ...(tag === "input" ? { type: "text" } : {}), autocomplete: "off", ...props });
  const node = el("div", { className: "field" }, el("label", { htmlFor: id, className: labelHidden ? "only-read" : "" }, label), input, hint && el("p", { className: "hint" }, hint));
  return { node, input };
}

// A sentence with *words in bold*, and with names in the place of {name}. The names only get in
// after the sentence is cut into pieces, so a star in a name stays a star.
export function rich(sentence, names = {}) {
  return sentence.split(/(\*[^*]+\*|\{\w+\})/).filter(Boolean).map((piece) => {
    if (piece.length > 2 && piece.startsWith("*") && piece.endsWith("*")) return el("b", {}, piece.slice(1, -1));
    return piece.startsWith("{") ? names[piece.slice(1, -1)] ?? piece : piece;
  });
}

// One line that says how something went. Screen readers read it out when it changes.
export function messageLine() {
  const node = el("p", { className: "message", role: "status" });
  return {
    node,
    say(text, kind = "") {
      node.textContent = text;
      node.className = `message ${kind}`.trim();
    },
  };
}

// Runs something that takes a moment. The button waits, and a problem becomes a sentence. It is not
// switched off for real, because then it would let go of the keyboard and of the screen reader.
export async function busy(node, line, work, explain) {
  if (node.getAttribute("aria-disabled")) return;
  node.setAttribute("aria-disabled", "true");
  try {
    await work();
  } catch (error) {
    line.say(explain(error), "bad");
  } finally {
    node.removeAttribute("aria-disabled");
  }
}

// "3 hours ago", kept right while the screen stays open.
export function agoText(at, now, words = (text) => text) {
  const node = el("span", { className: "ago" });
  node.renew = () => {
    node.textContent = words(ago(at, now()));
  };
  node.renew();
  return node;
}

export function renewTimes(root) {
  for (const node of root.querySelectorAll(".ago")) node.renew?.();
}

export async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
