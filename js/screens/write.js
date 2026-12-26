// The form for a quote, a song or a picture. It always shows the note the way it will arrive, and it
// keeps what was written until it is out.

import { toBase64 } from "../jpeg.js";
import { note } from "../notes.js";
import { shrink } from "../picture.js";
import { letters, MOST, songLink, tidy } from "../posts.js";
import { errorText, T } from "../texts.js";
import { busy, button, doodle, el, field, heading, messageLine } from "../ui.js";

export function write(app, { type }) {
  const { store } = app;
  const partner = app.partnerName();
  const line = messageLine();
  const most = MOST[type];
  const draft = { ...store.state.drafts[type] };
  let preview = null; // an address of the picture on this phone only
  let left = false;

  const value = (name) => tidy(draft[name] ?? "");
  const maybe = (name) => value(name) || null;
  const post = () => ({ type, mine: true, ...Object.fromEntries(Object.keys(most).map((name) => [name, maybe(name)])) });

  // ---------------------------------------------------------------- the note as it will arrive

  const sheet = el("div", { className: "note-preview" });
  const shown = el("div", { className: "stack wide" },
    el("div", { className: "preview-words" }, el("p", {}, T.thought.previewOf(app.home.me.name)), el("p", { className: "hint" }, T.say.previewHint(app.home.me.name))), sheet);
  const image = el("img", { alt: T.thought.altMine, draggable: "false" });
  const frame = el("span", { className: "photo" });
  const nothing = el("span", { className: "missing" }, doodle("camera"), el("span", {}, T.thought.goesHere));

  function draw() {
    const now = post();
    const empty = { quote: !now.text, song: !now.title, picture: !app.picture }[type];
    frame.replaceChildren(empty ? nothing : image);
    if (type === "quote") now.text ??= T.thought.fields.quote.text.placeholder;
    if (type === "song") now.title ??= T.thought.fields.song.title.placeholder;
    sheet.classList.toggle("empty", empty);
    sheet.replaceChildren(note(app, now, { picture: frame }));
  }

  // ---------------------------------------------------------------- the lines to write in

  const inputs = {};
  const lines = Object.keys(most).flatMap((name) => {
    const { label, placeholder, hint } = T.thought.fields[type][name];
    const { node, input } = field({
      label, placeholder, hint, value: draft[name] ?? "", maxlength: most[name] * 2,
      ...(name === "text" ? { tag: "textarea", rows: 4 } : { enterkeyhint: "done" }),
      ...(name === "link" ? { inputmode: "url", autocapitalize: "none", spellcheck: "false" } : { autocapitalize: name === "from" || name === "artist" ? "words" : "sentences" }),
    });
    const rest = el("p", { className: "hint left", role: "status" });
    inputs[name] = input;
    const count = () => {
      const more = most[name] - letters(value(name));
      rest.textContent = more < 0 ? T.thought.tooMany(-more) : more <= 20 ? T.say.left(more) : "";
      rest.classList.toggle("bad", more < 0);
    };
    input.addEventListener("input", () => {
      draft[name] = input.value;
      store.remember({ drafts: { ...store.state.drafts, [type]: { ...draft } } });
      line.say("");
      count();
      draw();
    });
    count();
    return [node, rest];
  });
  inputs.link?.addEventListener("change", () => {
    if (value("link") && !songLink(value("link"))) line.say(T.errors.bad_link, "bad");
  });

  // ---------------------------------------------------------------- the picture

  function showPicture() {
    if (preview) URL.revokeObjectURL(preview);
    preview = app.picture && URL.createObjectURL(new Blob([app.picture.bytes], { type: "image/jpeg" }));
    if (preview) Object.assign(image, { src: preview, width: app.picture.width, height: app.picture.height });
    draw();
  }

  async function take(input) {
    const [file] = input.files;
    input.value = ""; // so the same picture can be picked again
    if (!file) return;
    line.say(T.thought.shrinking);
    form.disabled = true;
    try {
      app.picture = await shrink(file);
      line.say("");
    } catch {
      line.say(T.errors.bad_picture, "bad");
    }
    form.disabled = false;
    if (!left) showPicture();
  }

  const pick = (text, icon, more) => {
    const input = el("input", { type: "file", accept: "image/*", className: "only-read", tabindex: "-1", "aria-hidden": "true", ...more });
    input.addEventListener("change", () => take(input));
    return [button(text, () => input.click(), { icon }), input];
  };
  const source = el("div", { className: "sources" },
    el("div", { className: "two" }, pick(T.thought.takeOne, "camera", { capture: "environment" }), pick(T.thought.chooseOne, "picture")),
    el("p", { className: "hint" }, T.thought.noPlace));

  // ---------------------------------------------------------------- sending

  // What goes out, or null when something is missing. Then the line says what.
  function ready() {
    const stop = (text, name) => {
      line.say(text, "bad");
      inputs[name]?.focus();
      return null;
    };
    if (type === "picture" && !app.picture) return stop(T.errors.missing_picture);
    if (type === "quote" && !value("text")) return stop(T.thought.noQuote, "text");
    if (type === "song" && !value("title")) return stop(T.thought.noTitle, "title");
    const long = Object.keys(most).find((name) => letters(value(name)) > most[name]);
    if (long) return stop(T.errors.too_long, long);
    if (value("link") && !songLink(value("link"))) return stop(T.errors.bad_link, "link");
    const { mine, ...content } = post();
    return type === "picture" ? { ...content, picture: toBase64(app.picture.bytes) } : content;
  }

  const bar = el("progress", { max: 1, value: 0, "aria-label": T.thought.onItsWay });
  const progress = el("div", { className: "progress", hidden: true }, bar, el("p", { role: "status" }));
  const onProgress = (part) => {
    bar.value = part;
    progress.lastChild.textContent = part < 1 ? T.thought.partOut(Math.floor(part * 100)) : T.thought.almost;
  };

  const send = button(T.thought.send(partner), () => busy(send, line, async () => {
    const content = ready();
    if (!content) return;
    const held = document.activeElement === send;
    form.disabled = true;
    line.say(type === "picture" ? "" : T.thought.onItsWay);
    progress.hidden = type !== "picture";
    onProgress(0);
    try {
      await app.post(content, type === "picture" ? onProgress : undefined);
      if (!left) app.goHome();
    } finally {
      form.disabled = false;
      progress.hidden = true;
      if (held && !left) send.focus({ preventScroll: true });
    }
  }, (error) => errorText(error.code)), { icon: "send", kind: "main" });

  const form = el("fieldset", { className: "stack wide" },
    ...(type === "picture" ? [source, shown, ...lines] : [...lines, shown]), line.node, progress, send);
  showPicture();

  return {
    back: true,
    leave() {
      left = true;
      if (preview) URL.revokeObjectURL(preview);
    },
    node: el("section", { className: "screen write" },
      heading(T.thought.titles[type](partner)),
      type === "song" && el("p", { className: "hint" }, T.thought.songHint),
      form),
  };
}
