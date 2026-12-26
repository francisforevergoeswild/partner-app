// Makes a line of text clean the way the post office does it, so every preview shows what will really
// arrive. A test compares the two. Needs no browser.
//
// Characters nobody can see, and those that turn the direction of a text around, have no place in a
// name or a notification. Three things need some of them and keep them: an emoji made of several, the
// flags of England, Scotland and Wales, and scripts whose letters join, like Persian or Hindi.

const EMOJI = "\\p{Extended_Pictographic}[\\uFE0E\\uFE0F]?\\p{Emoji_Modifier}?";
const JOINS = "[" + ["Arab", "Syrc", "Deva", "Beng", "Guru", "Gujr", "Orya", "Taml", "Telu", "Knda", "Mlym", "Sinh", "Khmr", "Mymr", "Mong"]
  .map((script) => `\\p{scx=${script}}`).join("") + "]";
const NEEDED = `\\u{1F3F4}[\\u{E0061}-\\u{E007A}]{5}\\u{E007F}|${EMOJI}(?:\\u200D${EMOJI})*|[0-9#*]\\uFE0F\\u20E3|${JOINS}[\\u200C\\u200D](?=${JOINS})`;
const UNSEEN = new RegExp(`(${NEEDED})|[\\p{Default_Ignorable_Code_Point}\\uFFF9-\\uFFFB]`, "gu");
// These count as letters or signs, and still show nothing.
const BLANK = /[\p{Cc}\p{Zl}\p{Zp}\p{Cs}\u2800\uFFFC\u{1D159}\u{13441}\u{13442}]/gu;

// Empty when there is nothing in it that somebody could see.
export function tidyLine(text) {
  const line = String(text)
    .replace(BLANK, " ")
    .replace(UNSEEN, (_, needed) => needed ?? "")
    .replace(/(\p{M}{4})\p{M}+/gu, "$1") // a tower of accents grows over the lines above it
    .replace(/\s+/g, " ").trim();
  return /[\p{L}\p{N}\p{P}\p{S}]/u.test(line) ? line : "";
}

// Keeps the lines of a poem, but never more than one empty line in a row.
export function tidyLines(text) {
  return String(text).split(/\r\n?|[\n\u2028\u2029]/).map(tidyLine).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
