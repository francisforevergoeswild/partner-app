// Which pose a cat takes. It shows what the newest notice says, and only while that can still be true.
// This is the only place that decides it. Needs no browser.

const MINUTE = 60_000;
export const WALKS_FOR = 30 * MINUTE;
export const NO_DATA_FOR = 12 * 60 * MINUTE;

const ON_THE_WAY = ["leave", "driving"];

// Of the sentences a person can tap, only these say that somebody is on the way. Their own words can
// say anything ("is in bed now", "is back online"), and a cat that walks then would be a guess.
export const GOING_SENTENCES = ["is going to work right now", "is going home now", "is going out to get groceries"];
const plain = (text) => String(text ?? "").trim().replace(/[.!?]+$/, "").toLowerCase();
const saysGoing = (notice) => notice.kind === "say" && GOING_SENTENCES.includes(plain(notice.what));

// "notice" is the newest one about this person, "post" the newest quote, song or picture they sent.
export function poseOf({ paused, notice, post }, now) {
  if (paused) return "box";
  if (!notice) return "sit";
  const said = Date.parse(notice.at);
  if (ON_THE_WAY.includes(notice.kind) || saysGoing(notice)) return now - said < WALKS_FOR ? "walk" : "sit";
  // Somebody who sent something after that is awake, and has data.
  if (post && Date.parse(post.at) > said) return "sit";
  if (notice.kind === "no_data") return now - said < NO_DATA_FOR ? "phone" : "sit";
  return notice.kind === "asleep" ? "sleep" : "sit";
}
