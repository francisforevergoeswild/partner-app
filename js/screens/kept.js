// Everything the two of them sent each other, newest first. It stays until the one who sent it removes it.

import { note, photo } from "../notes.js";
import { TYPES } from "../posts.js";
import { errorText, T } from "../texts.js";
import { when } from "../time.js";
import { busy, button, cat, doodle, el, face, heading, messageLine } from "../ui.js";
import { enlarge } from "../viewer.js";
import { picks } from "./thought.js";

export function kept(app) {
  const { store, call } = app;
  const partner = app.partnerName();
  const explain = (error) => errorText(error.code);
  const line = messageLine();
  const list = el("ul", { className: "keepsakes" });
  const end = el("div", { className: "keepsakes-end" });
  let type = ""; // empty means all of them
  let next = null; // where the next page starts
  let turn = 0; // so a slow answer never lands under another filter
  let ids = new Set();

  const older = button(T.kept.older, () => load(next), { kind: "small" });
  // The next page comes by itself shortly before the end of this one. The button is for when it does not.
  const watch = "IntersectionObserver" in window
    ? new IntersectionObserver((seen) => seen.some((one) => one.isIntersecting) && next && older.isConnected && !older.disabled && !line.node.textContent && load(next), { rootMargin: "500px" })
    : null;
  watch?.observe(end);

  function add(posts) {
    app.links.learn(posts);
    list.append(...posts.filter((post) => !ids.has(post.id)).map(item));
    for (const post of posts) ids.add(post.id);
    app.markOpened(posts.filter((post) => post.is_new));
  }

  function start(posts) {
    // The answer often holds just what is on the page already. Then nothing has to flicker.
    if (posts.length === ids.size && posts.every((post) => ids.has(post.id))) return add(posts);
    ids = new Set();
    list.replaceChildren();
    add(posts);
  }

  async function load(after) {
    const mine = ++turn;
    const held = document.activeElement === older;
    older.disabled = true;
    try {
      const answer = await call("kept", { ...(type ? { type } : {}), ...(after ? { after } : {}) });
      if (mine !== turn) return;
      line.say("");
      next = answer.next;
      if (after) add(answer.posts);
      else {
        start(answer.posts);
        if (!type) store.remember({ kept: answer.posts }); // for when there is no connection
      }
      finish();
    } catch (error) {
      if (mine !== turn) return;
      const known = store.state.kept.filter((post) => !type || post.type === type);
      if (!after) start(known);
      line.say(error.code === "offline" ? (ids.size ? T.kept.offline : T.errors.offline) : explain(error), "bad");
      const looking = error.code === "offline" && ids.size === 0;
      end.replaceChildren(...(after ? [older] : looking ? [cat(app.home?.me?.cat, { pose: "phone", kind: "alone" })] : []));
    } finally {
      if (mine === turn) older.disabled = false;
      if (held) (older.isConnected ? older : [...list.querySelectorAll("button, a")].at(-1))?.focus({ preventScroll: true });
    }
  }

  // What stands under the last one.
  function finish() {
    end.replaceChildren();
    if (ids.size === 0) end.append(type ? nothingOfThis() : nothingYet());
    else if (next) end.append(older);
    // Watching starts again, so a page that is shorter than the screen brings the next one too.
    watch?.unobserve(end);
    watch?.observe(end);
  }

  const nothingYet = () => el("div", { className: "empty-pocket" },
    el("div", { className: "cat-and-pocket", "aria-hidden": "true" }, cat(app.home?.me?.cat, { size: 150 }), doodle("bigPocket")),
    el("h2", {}, T.kept.emptyTitle), partner && el("p", {}, T.kept.empty(partner)), partner && picks(app));
  const nothingOfThis = () => el("div", { className: "empty-pocket" }, cat(app.home?.me?.cat, { size: 132 }),
    el("p", {}, T.kept.emptyOf[type]), partner && button(T.kept.sendOne[type], () => app.go("write", { type }), { icon: "send" }));

  function item(post) {
    const node = el("li", { className: `keepsake ${post.mine ? "mine-too" : "theirs"}` },
      el("p", { className: "whose" }, face(app.home?.[post.mine ? "me" : "partner"]?.cat), el("b", {}, post.mine ? T.kept.fromYou : T.kept.from(partner)), " ",
        el("time", { datetime: post.at }, when(post.at, app.now())), post.is_new && el("mark", {}, T.kept.isNew)),
      note(app, post, { live: true, picture: post.type === "picture" && photo(app, post, { onclick: enlarge }) }),
      post.mine && removing(post, () => node));
    return node;
  }

  function removing(post, node) {
    const problem = messageLine();
    const ask = button(T.kept.remove, () => {
      const yes = button(T.kept.removeYes, () => busy(yes, problem, async () => {
        try {
          await call("remove", { id: post.id });
        } catch (error) {
          if (error.code !== "not_found") throw error; // gone already is just as good
        }
        node().remove();
        ids.delete(post.id);
        store.remember({ kept: store.state.kept.filter((one) => one.id !== post.id) });
        app.refresh();
        if (ids.size === 0) load(null);
      }, explain), { kind: "small" });
      const no = button(T.kept.removeNo, () => {
        row.replaceChildren(ask);
        ask.focus();
      }, { kind: "small" });
      row.replaceChildren(el("p", {}, T.kept.removeSure), el("div", { className: "two" }, no, yes), problem.node);
      no.focus();
    }, { kind: "link" });
    const row = el("div", { className: "removing" }, ask);
    return row;
  }

  const filter = el("fieldset", { className: "papers", "aria-label": T.kept.filter },
    ["", ...TYPES].map((one) => {
      const input = el("input", { type: "radio", name: "kept", value: one, checked: one === type });
      input.addEventListener("change", () => {
        type = one;
        next = null;
        first();
      });
      return el("label", { className: "paper" }, input, el("span", {}, T.kept.filters[one || "all"]));
    }));

  // What was here last time is on the page at once. But not with pictures whose links ran out: the
  // answer brings new ones for all of them in a moment.
  function first() {
    const known = store.state.kept.filter((post) => !type || post.type === type);
    start(known.every((post) => post.type !== "picture" || app.links.of(post)) ? known : []);
    end.replaceChildren();
    line.say(ids.size ? "" : T.oneMoment);
    load(null);
  }
  first();

  return {
    back: true,
    leave: () => watch?.disconnect(),
    node: el("section", { className: "screen kept-notes" }, heading(T.kept.title), el("p", { className: "hint" }, T.kept.lead), filter, line.node, list, end),
  };
}
