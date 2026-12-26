// A quote, a song or a picture, as a note on paper. The same note is the preview before it goes out,
// the card on the home screen, and what is kept. What a person wrote only gets in through el().

import { songLink } from "./posts.js";
import { T } from "./texts.js";
import { doodle, el } from "./ui.js";

const words = (className, text) => text && el("span", { className }, text);

// "live" makes the link of a song something to tap. A note that is a button itself has it as plain text.
export function note(app, post, { live = false, picture } = {}) {
  const inside = {
    quote: () => [
      doodle("quote"),
      el("span", { className: "quote-words" }, post.text),
      words("quote-from", post.from),
    ],
    song: () => {
      const link = post.link && songLink(post.link);
      const label = link && [doodle("out"), el("span", {}, link.host)];
      return [
        el("span", { className: "song" }, el("span", { className: "blob" }, doodle("music")),
          el("span", {}, words("song-title", post.title), words("song-artist", post.artist))),
        words("note-words", post.words),
        link && (live ? el("a", { className: "song-link", href: link.href, target: "_blank", rel: "noopener noreferrer" }, label) : el("span", { className: "song-link" }, label)),
      ];
    },
    picture: () => [picture ?? photo(app, post), words("note-words", post.words)],
  }[post.type];
  return el("span", { className: `paper-note ${post.type}` }, inside?.());
}

// The picture itself. When its link ran out, it asks for a new one, once.
export function photo(app, post, { onclick } = {}) {
  const image = el("img", { alt: post.mine ? T.thought.altMine : T.thought.alt(app.partnerName()), width: post.width, height: post.height, draggable: "false", loading: "lazy" });
  // Keeps the room free until the picture is there, so nothing jumps.
  image.style.aspectRatio = `${post.width} / ${post.height}`;
  let asked = false;
  const missing = () => frame.replaceChildren(el("span", { className: "missing" }, onclick ? T.thought.missingTap : T.thought.missing));
  async function again() {
    if (asked) return missing();
    asked = true;
    try {
      image.src = await app.links.fresh(post);
    } catch {
      missing();
    }
  }
  function load() {
    asked = false;
    frame.replaceChildren(image);
    const link = app.links.of(post);
    if (link) image.src = link;
    else again();
  }
  const look = () => (frame.firstChild === image ? onclick(image) : load());
  const frame = el(onclick ? "button" : "span", { className: "photo", ...(onclick ? { type: "button", "aria-label": T.thought.enlarge, onclick: look } : {}) });
  image.addEventListener("error", again);
  load();
  return frame;
}
