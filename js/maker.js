// The cat maker without its screen: a random cat that looks good, and every step back. Needs no browser.

import { CHOICES, cleanLook } from "./cat.js";

const print = (look) => JSON.stringify(cleanLook(look));
export const sameLook = (a, b) => print(a) === print(b);

// ---------------------------------------------------------------- colors that go together

// The color picker of a phone wants all six digits.
export const longHex = (hex) => (hex.length === 4 ? hex.replace(/[0-9a-f]/gi, "$&$&") : hex);

export function colorOf(group, value) {
  return longHex(CHOICES[group].options.find((option) => option.value === value)?.color ?? value);
}

function read(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(longHex(hex).slice(i, i + 2), 16) / 255);
  const [most, least] = [Math.max(r, g, b), Math.min(r, g, b)];
  const strong = most - least;
  const turn = strong === 0 ? 0 : most === r ? (g - b) / strong : most === g ? 2 + (b - r) / strong : 4 + (r - g) / strong;
  return { light: 0.3 * r + 0.59 * g + 0.11 * b, strong, hue: (turn * 60 + 360) % 360 };
}

const lighter = (a, b) => read(a).light - read(b).light;

// One has to stand out from the other. White, grey, black and chocolate go with everything, the rest
// only with its own family. So a ginger cat gets rust or white stripes, and never mint ones.
export function goTogether(fur, mark) {
  const [a, b] = [read(fur), read(mark)];
  const apart = Math.abs(a.hue - b.hue);
  return Math.abs(a.light - b.light) >= 0.16 && (Math.min(a.strong, b.strong) < 0.2 || Math.min(apart, 360 - apart) < 30);
}

// ---------------------------------------------------------------- "Surprise me"

// White socks look right on a dark cat, and a dark face on a light one. The other patterns go both ways.
const MARK_IS = { tuxedo: "lighter", socks: "lighter", points: "darker" };

function marksFor(fur, pattern) {
  return CHOICES.patternColor.options.map((option) => option.value).filter((value) => {
    const [coat, mark] = [colorOf("fur", fur), colorOf("patternColor", value)];
    const right = { lighter: lighter(mark, coat) > 0, darker: lighter(mark, coat) < 0 }[MARK_IS[pattern]] ?? true;
    return right && goTogether(coat, mark);
  });
}

// Coats a real cat could have come up three times as often as pink, lilac, sky and mint.
function isCoat(color) {
  const { strong, hue } = read(color);
  return strong < 0.2 || hue < 60;
}

export function randomLook(before = {}, random = Math.random) {
  const pick = (list) => list[Math.floor(random() * list.length)];
  // Every group gets something, also one that is new in cat.js.
  const look = Object.fromEntries(Object.entries(CHOICES).map(([name, group]) => [name, pick(group.options).value]));

  // Another fur than before, so every tap shows a different cat.
  look.fur = pick(CHOICES.fur.options.filter(({ value }) => value !== before.fur)
    .flatMap(({ value, color }) => Array(isCoat(color) ? 3 : 1).fill(value)));
  look.pattern = pick(CHOICES.pattern.options.map((option) => option.value).filter((pattern) => marksFor(look.fur, pattern).length > 0));
  look.patternColor = pick(marksFor(look.fur, look.pattern));

  // Eyes that are easy to see on this fur. The dark ones always are.
  look.eyeColor = random() < 0.35 ? CHOICES.eyeColor.options[0].value
    : pick(CHOICES.eyeColor.options.filter(({ color }) => Math.abs(lighter(color, colorOf("fur", look.fur))) >= 0.12)).value;
  if (random() < 0.3) look.accessory = CHOICES.accessory.options[0].value;
  if (random() < 0.5) look.cheeks = true;
  return cleanLook(look);
}

// ---------------------------------------------------------------- the steps, and back again

const MOST_STEPS = 40;

export function createChanges(start) {
  const first = cleanLook(start);
  let look = first;
  let before = [];
  let moving = ""; // the color picker that is open right now
  return {
    get look() {
      return look;
    },
    get isChanged() {
      return !sameLook(look, first);
    },
    get canUndo() {
      return before.length > 0;
    },
    // A color picker sends a color for every small move of the finger. With "during" all of them are one step.
    change(changes, { during = "" } = {}) {
      const next = cleanLook({ ...look, ...changes });
      if (sameLook(next, look)) return;
      if (!during || during !== moving) before = [...before, look].slice(-MOST_STEPS);
      moving = during;
      look = next;
    },
    // The finger is up. The next color is a step of its own.
    settle() {
      moving = "";
    },
    undo() {
      if (before.length > 0) look = before.pop();
      moving = "";
    },
    // A step like any other, so it can be undone too.
    backToStart() {
      this.change(first);
      moving = "";
    },
  };
}
