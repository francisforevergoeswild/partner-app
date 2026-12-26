// The picture store of the post office, kept in memory. For the local post office and the tests.
// It keeps the same promises as the private bucket on Supabase: a picture is never written over, and
// nobody gets one without a link that runs out.

import { randomUUID } from "node:crypto";

export function memoryPictures({ address = "https://project.example/pictures", now = Date.now } = {}) {
  const files = new Map(); // path to bytes
  const given = new Map(); // the secret end of a link to what it opens, and until when
  return {
    files,
    async put(path, picture) {
      if (!files.has(path)) files.set(path, Uint8Array.from(picture));
    },
    async links(paths, seconds) {
      return Object.fromEntries(paths.filter((path) => files.has(path)).map((path) => {
        const token = randomUUID();
        given.set(token, { path, until: now() + seconds * 1000 });
        return [path, `${address}/${token}`];
      }));
    },
    async list(folder, limit) {
      return [...files.keys()].filter((path) => path.startsWith(`${folder}/`)).slice(0, limit);
    },
    async remove(paths) {
      for (const path of paths) files.delete(path);
    },
    async ping() {},
    // What somebody gets who opens a link. Nothing, when it ran out or the picture is gone.
    open(link) {
      const known = given.get(String(link).split("/").at(-1));
      return known && known.until > now() ? files.get(known.path) ?? null : null;
    },
  };
}
