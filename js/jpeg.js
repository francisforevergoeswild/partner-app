// Takes everything out of a JPEG that is not the picture itself: where it was taken, with which phone,
// notes, small copies, and whatever hangs on behind the end. An iPhone writes such a block even into a
// picture that was drawn fresh. The post office does the same again, and a test compares the two.

// Answers with the clean bytes and the size, or with null when it is not a whole JPEG.
export function cleanJpeg(given) {
  if (given[0] !== 0xff || given[1] !== 0xd8) return null;
  const kept = [given.subarray(0, 2)];
  let [width, height, at, drawn] = [0, 0, 2, false];
  while (at + 2 <= given.length) {
    if (given[at] !== 0xff) return null;
    const marker = given[at + 1];
    if (marker === 0xff) { // only filling
      at++;
      continue;
    }
    if (marker === 0xd9) { // the end
      if (!drawn || !width || !height) return null;
      kept.push(given.subarray(at, at + 2));
      return { bytes: joined(kept), width, height };
    }
    const length = (given[at + 2] << 8) | given[at + 3];
    let end = at + 2 + length;
    if (!(length >= 2) || end > given.length) return null;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      height = (given[at + 5] << 8) | given[at + 6];
      width = (given[at + 7] << 8) | given[at + 8];
    }
    if (marker === 0xda) { // the drawing itself goes on until the next real marker
      drawn = true;
      while (end < given.length && !(given[end] === 0xff && given[end + 1] !== 0 && !(given[end + 1] >= 0xd0 && given[end + 1] <= 0xd7))) end++;
    }
    // Two short blocks say how to read the colors, and nothing else. All others of their kind are left out.
    const plain = (marker === 0xe0 && length === 16) || (marker === 0xee && length === 14);
    const extra = marker === 0xfe || (marker >= 0xe0 && marker <= 0xef);
    if (plain || !extra) kept.push(given.subarray(at, end));
    at = end;
  }
  return null;
}

function joined(parts) {
  const all = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all;
}

// The way a picture travels inside a message.
export function toBase64(bytes) {
  let text = "";
  for (let at = 0; at < bytes.length; at += 8192) text += String.fromCharCode(...bytes.subarray(at, at + 8192));
  return btoa(text);
}
