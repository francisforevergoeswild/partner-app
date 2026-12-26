// Draws the app's icons from the face of the default cat (js/cat.js) and writes them as PNG files.
// Run it again after a change to the cat:
//   node tools/make-icons.mjs
//
// It needs Node 22 or newer and Chrome (or Chromium, or Edge), which turns the drawing into pictures.
// It installs nothing and loads nothing. When the browser is not where it usually is:
//   node tools/make-icons.mjs --chrome /path/to/chrome
// The browser gets one small profile folder, the same one every time. To say where that is:
//   node tools/make-icons.mjs --profile /path/to/folder

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { catSvg } from "../js/cat.js";

const PAPER = "#ffeec4"; // warm paper, a bit deeper than the app's own, so the icon has an edge on white
const INK = "#2a2630";

// "view" is the part of the drawing that fills the icon: left, top, width, height. The face is about
// 124 wide and 150 with the whiskers. "bold" is extra ink on every line, for the small sizes.
const ICONS = [
  { file: "icon-192.png", size: 192, view: [17, -15, 164, 164], bold: 1.7 },
  { file: "icon-512.png", size: 512, view: [17, -15, 164, 164], bold: 1.7 },
  { file: "apple-touch-icon.png", size: 180, view: [17, -15, 164, 164], bold: 1.7 },
  // Android cuts this one into a circle or another shape. Everything stays inside the middle 80 percent.
  { file: "icon-maskable-512.png", size: 512, view: [-5.5, -34, 207, 207], bold: 1.7 },
  // The status bar of Android only uses the shape, so this one is white on nothing.
  { file: "badge-96.png", size: 96, badge: true, view: [18, -14, 162, 162] },
];

function pageFor({ view, bold = 0, badge }) {
  const face = catSvg({}, { size: 200 });
  const inner = face.slice(face.indexOf(">") + 1, face.lastIndexOf("</svg>"));
  const start = `<!doctype html><style>
    html, body { margin: 0; ${badge ? "" : `background: ${PAPER};`} color: ${INK}; }
    svg { display: block; width: 100vw; height: 100vh; }
    .cat-tail, .cat-body { display: none; }`;
  if (!badge) {
    return `${start}
      [fill="currentColor"], [fill="#2b2733"] { stroke: ${INK}; stroke-width: ${bold}; stroke-linejoin: round; }
      </style><svg viewBox="${view.join(" ")}">${inner}</svg>`;
  }
  return `${start}
    .all path { fill: #fff; stroke: #fff; stroke-width: 5; stroke-linejoin: round; }
    .holes path { display: none; }
    .holes .cat-eyes path { display: inline; fill: #000; stroke: #000; stroke-width: 6; }
    </style><svg viewBox="${view.join(" ")}">
    <mask id="holes" maskUnits="userSpaceOnUse" x="-50" y="-50" width="300" height="300">
      <rect x="-50" y="-50" width="300" height="300" fill="#fff"/><g class="holes">${inner}</g>
    </mask><g class="all" mask="url(#holes)">${inner}</g></svg>`;
}

// ---------------------------------------------------------------- the browser

const { values: given } = parseArgs({ options: { chrome: { type: "string" }, profile: { type: "string" } } });
const { env } = process;
const program = given.chrome ?? [
  ...[env.PROGRAMFILES, env["PROGRAMFILES(X86)"], env.LOCALAPPDATA].filter(Boolean)
    .flatMap((folder) => ["Google/Chrome/Application/chrome.exe", "Microsoft/Edge/Application/msedge.exe"].map((name) => join(folder, name))),
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser",
].find((path) => existsSync(path));
if (!program) {
  console.error("No Chrome found. Say where it is: node tools/make-icons.mjs --chrome /path/to/chrome");
  process.exit(1);
}
const profile = resolve(given.profile ?? join(tmpdir(), "partner-app-icons")); // Chrome wants the whole path
mkdirSync(profile, { recursive: true });

const browser = spawn(program, [
  "--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check",
  "--disk-cache-size=1048576", "--disable-gpu-shader-disk-cache", "--disable-component-update", "--disable-background-networking",
  "--disable-sync", "--disable-extensions", "--hide-scrollbars", "--force-color-profile=srgb", "about:blank",
], { stdio: ["ignore", "ignore", "pipe"] });
const gone = new Promise((done) => { browser.once("exit", done); });
const tooLong = setTimeout(() => {
  console.error("The browser did not answer within a minute.");
  browser.kill();
  process.exit(1);
}, 60_000);

const address = await new Promise((done, failed) => {
  let said = "";
  browser.once("error", failed);
  browser.once("exit", () => failed(new Error(`The browser stopped: ${said}`)));
  browser.stderr.on("data", (text) => {
    said += text;
    const found = said.match(/DevTools listening on (ws:\S+)/);
    if (found) done(found[1]);
  });
});
const line = new WebSocket(address);
await new Promise((done, failed) => { line.onopen = done; line.onerror = failed; });
const waiting = new Map();
line.onmessage = ({ data }) => {
  const { id, result, error } = JSON.parse(data);
  if (!waiting.has(id)) return;
  const { done, failed } = waiting.get(id);
  waiting.delete(id);
  if (error) failed(new Error(error.message));
  else done(result);
};
let count = 0;
const ask = (method, params = {}, sessionId = undefined) => new Promise((done, failed) => {
  waiting.set(++count, { done, failed });
  line.send(JSON.stringify({ id: count, method, params, sessionId }));
});

const { targetId } = await ask("Target.createTarget", { url: "about:blank" });
const { sessionId } = await ask("Target.attachToTarget", { targetId, flatten: true });
const { frameTree } = await ask("Page.getFrameTree", {}, sessionId);
// Without a color of its own a page is white. The badge needs a page of nothing.
await ask("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } }, sessionId);
for (const icon of ICONS) {
  await ask("Emulation.setDeviceMetricsOverride", { width: icon.size, height: icon.size, deviceScaleFactor: 1, mobile: false }, sessionId);
  await ask("Page.setDocumentContent", { frameId: frameTree.frame.id, html: pageFor(icon) }, sessionId);
  await ask("Runtime.evaluate", { expression: "new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))", awaitPromise: true }, sessionId);
  const { data } = await ask("Page.captureScreenshot", { format: "png" }, sessionId);
  writeFileSync(new URL(`../icons/${icon.file}`, import.meta.url), Buffer.from(data, "base64"));
  console.log(`icons/${icon.file}`);
}
await ask("Browser.close").catch(() => {});
await gone;
clearTimeout(tooLong);
