// Makes a picture small on the phone, before it goes anywhere. Drawing it fresh also turns it the right
// way round, and leaves behind what was hidden in the file. What comes out is a new, clean picture.

import { cleanJpeg } from "./jpeg.js";

export const LONGEST_SIDE = 1600;
export const MOST_BYTES = 350 * 1024;
const SIDES = [LONGEST_SIDE, 1280, 1000, 700];
const QUALITIES = [0.86, 0.78, 0.7, 0.6, 0.5];

// Tries the best one first, then a little less good, then a little smaller, until it is light enough.
export async function lightEnough({ width, height }, encode) {
  let tried = "";
  for (const side of SIDES) {
    const scale = Math.min(1, side / Math.max(width, height));
    const size = { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
    if (tried === JSON.stringify(size)) continue; // it was small to begin with
    tried = JSON.stringify(size);
    for (const quality of QUALITIES) {
      const picture = cleanJpeg(await encode(size, quality));
      if (picture && picture.bytes.length <= MOST_BYTES) return picture;
    }
  }
  throw new Error("This picture does not get small enough.");
}

// Takes the file a person picked. Fails when it is not a picture this phone can open.
export async function shrink(file) {
  const address = URL.createObjectURL(file);
  const canvas = document.createElement("canvas");
  try {
    const image = new Image();
    await new Promise((done, failed) => {
      image.onload = done;
      image.onerror = () => failed(new Error("This is not a picture."));
      image.src = address;
    });
    const pen = canvas.getContext("2d");
    return await lightEnough({ width: image.naturalWidth, height: image.naturalHeight }, async (size, quality) => {
      if (canvas.width !== size.width || canvas.height !== size.height) {
        Object.assign(canvas, size);
        pen.fillStyle = "#fff"; // behind a picture with see-through parts
        pen.fillRect(0, 0, size.width, size.height);
        pen.imageSmoothingQuality = "high";
        pen.drawImage(image, 0, 0, size.width, size.height);
      }
      const drawn = await new Promise((done) => canvas.toBlob(done, "image/jpeg", quality));
      return new Uint8Array(drawn ? await drawn.arrayBuffer() : 0);
    });
  } finally {
    URL.revokeObjectURL(address);
    canvas.width = 0; // an iPhone keeps the memory of a big canvas for a long time otherwise
  }
}
