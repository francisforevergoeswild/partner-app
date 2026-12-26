// What a phone can say by itself, and the steps that lead there. The words stand in texts.js.
// This file decides which steps belong to which thing and to which phone, and needs no browser.

import { T } from "./texts.js";

// The names of the post office. "needs" is something the person should know before the first step.
export const KINDS = {
  arrive: { doodle: "pin", place: true },
  leave: { doodle: "leave", place: true, needs: true },
  asleep: { doodle: "moon", needs: true },
  awake: { doodle: "sun", needs: true },
  battery_low: { doodle: "battery" },
  charging: { doodle: "plug" },
  driving: { doodle: "car", needs: true },
};
export const OF_A_PLACE = Object.keys(KINDS).filter((kind) => KINDS[kind].place);
export const OF_THE_PHONE = Object.keys(KINDS).filter((kind) => !KINDS[kind].place);

// "new" and "old" are the two looks of Apple's Shortcuts app. "android" is any app that can do the same.
export const LAYOUTS = ["new", "old", "android"];

export const titleOf = (kind, place) => T.auto.kinds[kind].title.replace("{place}", () => place);

export const readsOf = (kind, place, me) => T.auto.kinds[kind].reads.replace(/\{(\w+)\}/g, (_, name) => ({ me, place })[name]);

// Nothing made yet, a key that was never heard, or working. The post office knows, not this phone.
export const stateOf = (automation) => (!automation ? "none" : automation.first_used_at ? "works" : "made");

export const findOne = (automations, kind, place) =>
  automations.find((one) => one.kind === kind && (one.place ?? "") === (place ?? ""));

// The steps, in a few small parts. A step is one thing to do: { text, hint }, and sometimes
// "give" (a value to copy), "open" (a way into Shortcuts) or "wait" (listening for the first notice).
export function partsFor(kind, layout) {
  const { steps: s, parts } = T.auto;
  const mine = T.auto.kinds[kind];
  const step = (text, more = {}) => ({ text, ...more });

  if (layout === "android") {
    return [
      { title: parts.moment, steps: [step(s.androidOpen), step(mine.android)] },
      { title: parts.sends, steps: [step(s.androidAction), step(s.androidAddress, { give: "address" }), step(s.androidPost), step(s.androidBody, { give: "body" })] },
      { title: parts.test, steps: [step(s.androidPlay, { hint: s.playHint, wait: true }), step(s.androidSave)] },
    ];
  }

  const old = layout === "old";
  const moment = old
    ? [step(s.open, { open: true }), step(s.automationOld), step(s.plusOld, { hint: s.plusOldHint }), step(mine.tap, { hint: mine.tapHint }),
      step(mine.old, { hint: mine.oldHint ?? mine.setHint }), step(s.immediately), step(s.next), step(s.blank)]
    : [step(s.open, { open: true }), step(s.automation, { hint: s.automationHint }), step(s.plus), step(mine.tap, { hint: mine.tapHint }),
      step(mine.new, { hint: mine.setHint })];
  return [
    { title: parts.moment, steps: moment },
    { title: parts.address, steps: [...(old ? [step(s.addAction)] : []), step(s.search, { hint: old ? "" : s.searchHint }), step(s.address, { give: "address" })] },
    { title: parts.key, steps: [step(s.more, { hint: s.moreHint }), step(s.post), step(s.json), step(s.field), step(s.left), step(s.right, { give: "key", hint: s.rightHint })] },
    {
      title: parts.test,
      steps: [step(s.play, { hint: s.playHint }), step(s.allow, { hint: s.allowHint, wait: true }),
        ...(old ? [step(s.doneOld), step(s.ask, { hint: KINDS[kind].place ? s.askHint : "" })] : [step(s.done, { hint: s.doneHint })])],
    },
  ];
}
