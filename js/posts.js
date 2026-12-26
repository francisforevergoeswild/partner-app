// What a "thought of you" can hold, and what the app does with one that comes in. Needs no browser.

export const TYPES = ["quote", "song", "picture"];

// How long each line may be. A test compares them with the post office.
export const MOST = {
  quote: { text: 500, from: 80 },
  song: { title: 120, artist: 80, link: 300, words: 200 },
  picture: { words: 200 },
};

export const letters = (text) => [...text].length;
export { tidyLines as tidy } from "./tidy.js";

// Only an https address becomes something to tap. The app shows the name of its host and never opens it by itself.
export function songLink(text) {
  let link;
  try {
    link = new URL(text);
  } catch {
    return null;
  }
  const good = link.protocol === "https:" && !link.username && !link.password && link.hostname.includes(".") && !/\s/.test(text.trim());
  return good ? { href: link.href, host: link.host } : null;
}

// The same content sent a second time, after a bad connection, is the same post. Changed content is a new one.
export function createSending(makeId = () => crypto.randomUUID()) {
  let last = "";
  let id = "";
  return {
    idFor(content) {
      const print = JSON.stringify(content);
      if (print !== last) [last, id] = [print, makeId()];
      return id;
    },
    done() {
      last = "";
    },
  };
}

const ENOUGH = 10 * 60 * 1000;

// The links to pictures. The post office makes new ones all the time, and each works for an hour. The app
// stays with one link while it is good, so a picture is not loaded again every time something changes.
export function createLinks({ address, ask, now }) {
  const known = new Map();
  // A picture only ever comes from the place where the post office is.
  const own = (link) => {
    try {
      return new URL(link).origin === new URL(address).origin;
    } catch {
      return false;
    }
  };
  const keep = (post) => known.set(post.id, { link: post.link, until: Date.parse(post.link_until) });
  return {
    learn(posts) {
      for (const post of posts) {
        const old = known.get(post?.id);
        if (post?.type === "picture" && own(post.link) && !(old && old.until - now() > ENOUGH)) keep(post);
      }
    },
    of(post) {
      const one = known.get(post.id);
      return one && one.until > now() ? one.link : null;
    },
    // For a link that ran out, or never came.
    async fresh(post) {
      const [one] = (await ask("kept", { id: post.id })).posts;
      if (!own(one.link)) throw new Error("This picture has no link.");
      keep(one);
      return one.link;
    },
  };
}

// The posts in an answer for the home screen. An answer from before this version has none.
export function homePosts(home) {
  const { unopened = [], from_partner = null, from_me = null } = home?.posts ?? {};
  return { unopened, from_partner, from_me };
}
