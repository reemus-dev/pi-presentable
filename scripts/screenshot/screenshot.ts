/**
 * Regenerates the README image. Plays each scene in real Pi, drawn by xterm.js
 * in a headless browser, then lays out the captures.
 */
import {mkdir, mkdtempDisposable, readFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join, resolve} from "node:path";
import {setTimeout as sleep} from "node:timers/promises";
import {type Browser, chromium, type Page} from "playwright-core";
import {layout} from "./layout.ts";
import {findScene, type SceneName} from "./scenes.ts";
import {DARK, LIGHT, openTerminal} from "./terminal.ts";

const OUTPUT = resolve(import.meta.dirname, "../../assets/presentable.png");
const FONTS = ["Inter Display", "Roboto Mono RF"];

async function requireFonts(page: Page) {
  // An installed font measures the same whatever its fallback.
  const missing = await page.evaluate((fonts) => {
    const context = document.createElement("canvas").getContext("2d");
    const width = (font: string) => {
      if (!context) throw new Error("Canvas is unavailable.");
      context.font = `40px ${font}`;
      return context.measureText("Pi Presentable").width;
    };
    return fonts.filter(
      (font) => width(`"${font}", serif`) !== width(`"${font}", monospace`),
    );
  }, FONTS);
  if (missing.length > 0) {
    throw new Error(`Install these fonts first: ${missing.join(", ")}`);
  }
}

/** Ends Pi before its terminal closes, so it can stop its tools and servers. */
async function endSession(home: string) {
  const pid = Number(await readFile(join(home, "pid"), "utf8"));
  const deadline = performance.now() + 5000;
  process.kill(pid);
  while (performance.now() < deadline) {
    try {
      process.kill(pid, 0);
    } catch {
      return;
    }
    await sleep(30);
  }
  throw new Error(`Pi didn't stop: ${pid}`);
}

async function capture(browser: Browser, directory: string, name: SceneName) {
  const {columns, light, play, rows} = findScene(name);
  const home = join(directory, name);
  await mkdir(home);

  const page = await browser.newPage({viewport: null});
  await using terminal = await openTerminal(page, {
    columns,
    rows,
    theme: light ? LIGHT : DARK,
    command: [
      process.execPath,
      join(import.meta.dirname, "session.ts"),
      name,
      home,
    ],
  });
  await play(terminal);
  try {
    if (
      name === "conversation" &&
      !(await page.locator(".xterm-screen img").isVisible())
    ) {
      throw new Error(
        "Missing thumbnail strip. Check scripts/screenshot/prints and the browser MCP call.",
      );
    }
    return await terminal.capture();
  } finally {
    await endSession(home);
  }
}

await using directory = await mkdtempDisposable(
  join(tmpdir(), "presentable-screenshot-"),
);
await using browser = await chromium.launch({
  // xterm misreads the size of its canvas under Playwright's emulated density.
  args: ["--force-device-scale-factor=2", "--window-size=1800,2000"],
});
const page = await browser.newPage({viewport: null});
await requireFonts(page);

const [conversation, tools, jump, markdown, copy, dark, light] =
  await Promise.all([
    capture(browser, directory.path, "conversation"),
    capture(browser, directory.path, "tools"),
    capture(browser, directory.path, "jump"),
    capture(browser, directory.path, "markdown"),
    capture(browser, directory.path, "copy"),
    capture(browser, directory.path, "dark"),
    capture(browser, directory.path, "light"),
  ]);
const copied = await readFile(join(directory.path, "copy/copied.txt"), "utf8");
await page.setContent(
  layout({conversation, tools, jump, markdown, copy, dark, light}, copied),
);
await page.locator("main").screenshot({path: OUTPUT});
