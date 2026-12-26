// A picture over the whole screen. A tap or a swipe down closes it. Holding a finger on it stays what the
// phone makes of it, so a picture can be saved that way.

import { T } from "./texts.js";
import { doodle, el } from "./ui.js";

const FAR_ENOUGH = 90;

export function enlarge(picture) {
  const image = el("img", { src: picture.src, alt: picture.alt, draggable: "false" });
  const viewer = el("dialog", { className: "viewer", "aria-label": picture.alt },
    image, el("button", { type: "button", className: "viewer-close", "aria-label": T.thought.close, onclick: () => viewer.close() }, doodle("close")));
  const zoomed = () => (window.visualViewport?.scale ?? 1) > 1.05;
  let from = null;
  let far = 0;

  const move = (by) => {
    far = by;
    image.style.transform = by ? `translateY(${by}px)` : "";
    viewer.style.setProperty("--fade", String(1 - Math.min(by / 500, 0.6)));
  };
  viewer.addEventListener("pointerdown", (event) => {
    from = event.isPrimary && !zoomed() ? { x: event.clientX, y: event.clientY } : null;
    far = 0;
  });
  viewer.addEventListener("pointermove", (event) => {
    if (!from || !event.isPrimary) return;
    const down = event.clientY - from.y;
    if (down > 8 && down > Math.abs(event.clientX - from.x)) move(down);
  });
  const letGo = () => {
    if (from && far > FAR_ENOUGH) viewer.close();
    from = null;
    image.style.transform = "";
    viewer.style.removeProperty("--fade");
  };
  viewer.addEventListener("pointerup", letGo);
  viewer.addEventListener("pointercancel", letGo);
  // A finger that moved was not a tap.
  viewer.addEventListener("click", () => {
    if (far === 0 && !zoomed()) viewer.close();
    far = 0;
  });
  viewer.addEventListener("close", () => viewer.remove());
  // Inside the screen, so it goes when the screen goes.
  document.querySelector(".screen").append(viewer);
  viewer.showModal();
}
