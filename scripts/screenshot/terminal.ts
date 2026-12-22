import {spawn} from "node:child_process";
import {join} from "node:path";
import type {Page} from "playwright-core";
import type * as WebglAddonModule from "@xterm/addon-webgl";
import type * as XtermModule from "@xterm/xterm";

declare global {
  // Globals of the browser page.
  var Terminal: typeof XtermModule.Terminal;
  var WebglAddon: typeof WebglAddonModule;
  var terminal: XtermModule.Terminal;
  var sendInput: (data: string) => Promise<void>;
}

export type Cell = {x: number; y: number};
export type Terminal = Awaited<ReturnType<typeof openTerminal>>;

export const DARK = {
  background: "#101010",
  foreground: "#faf9f6",
  black: "#3d3d3d",
  red: "#ff7178",
  green: "#70cd82",
  yellow: "#f6c260",
  blue: "#65b3f6",
  magenta: "#e090e4",
  cyan: "#23d8dc",
  white: "#e7e3e0",
  brightBlack: "#b6afa8",
  brightRed: "#ff989a",
  brightGreen: "#97e79b",
  brightYellow: "#ffdf90",
  brightBlue: "#8dcaff",
  brightMagenta: "#f8b7ff",
  brightCyan: "#6ceef1",
  brightWhite: "#fffdf8",
};

export const LIGHT = {
  background: "#ebe4d8",
  foreground: "#33302d",
  black: "#33302d",
  red: "#c4343c",
  green: "#23803c",
  yellow: "#96690a",
  blue: "#2466b0",
  magenta: "#9a3fa0",
  cyan: "#0b7f86",
  white: "#d8d4cf",
  brightBlack: "#77716b",
  brightRed: "#d6484f",
  brightGreen: "#2f9a4b",
  brightYellow: "#ad7c14",
  brightBlue: "#337bc9",
  brightMagenta: "#b054b6",
  brightCyan: "#15959d",
  brightWhite: "#ffffff",
};

/**
 * Draws Pi's Kitty images as page elements.
 *
 * Xterm's own image addon first shrinks them to CSS pixels, which blurs them in
 * a double-density capture.
 */
function drawImages() {
  const sources = new Map<string, string>();
  const placed = new Map<string, HTMLImageElement>();
  let pending: {controls: Map<string, string>; data: string} | undefined;

  terminal.parser.registerApcHandler({final: "G"}, async (sequence) => {
    const [head = "", data = ""] = sequence.split(";", 2);
    const controls = new Map(
      head.split(",").map((pair): [string, string] => {
        const [key = "", value = ""] = pair.split("=", 2);
        return [key, value];
      }),
    );
    pending = pending
      ? {controls: pending.controls, data: pending.data + data}
      : {controls, data};
    if (controls.get("m") === "1") return true;

    const {controls: command, data: payload} = pending;
    pending = undefined;
    const id = command.get("i") ?? "";
    const action = command.get("a");
    if (action === "d") {
      for (const [key, image] of placed) {
        if (command.get("d")?.toLowerCase() !== "a" && key !== id) continue;
        image.remove();
        placed.delete(key);
      }
      return true;
    }
    if (payload) sources.set(id, `data:image/png;base64,${payload}`);
    if (action !== "p" && action !== "T") return true;

    const screen = document.querySelector(".xterm-screen");
    const {cursorX, cursorY} = terminal.buffer.active;
    const image = new Image();
    image.src = sources.get(id) ?? "";
    await image.decode();
    const left = (100 * cursorX) / terminal.cols;
    const top = (100 * cursorY) / terminal.rows;
    const width = (100 * Number(command.get("c"))) / terminal.cols;
    const height = (100 * Number(command.get("r"))) / terminal.rows;
    image.style.cssText = `position: absolute; z-index: 5; left: ${left}%; top: ${top}%; width: ${width}%; height: ${height}%`;
    placed.get(id)?.remove();
    placed.set(id, image);
    screen?.append(image);
    return true;
  });
}

/** Answers and draws like a double-density terminal. */
function matchTerminal() {
  // Pi sizes images by the cell's pixels, which xterm reports in CSS pixels.
  terminal.parser.registerCsiHandler({final: "t"}, ([request]) => {
    if (request !== 16) return false;
    const box = document
      .querySelector(".xterm-screen")
      ?.getBoundingClientRect();
    if (!box) return false;
    const width = (box.width / terminal.cols) * devicePixelRatio;
    const height = (box.height / terminal.rows) * devicePixelRatio;
    void sendInput(`\u001B[6;${Math.round(height)};${Math.round(width)}t`);
    return true;
  });
  // xterm underlines every link with dashes.
  terminal.parser.registerOscHandler(8, () => true);
}

/** Runs a command in a real terminal, drawn by xterm.js in the page. */
export async function openTerminal(
  page: Page,
  options: {
    columns: number;
    rows: number;
    theme: XtermModule.ITheme;
    command: string[];
  },
) {
  const {columns, rows, theme, command} = options;
  const xterm = join(import.meta.dirname, "node_modules/@xterm");
  await page.setContent(`<div id="terminal"></div>`);
  await page.addStyleTag({path: join(xterm, "xterm/css/xterm.css")});
  await page.addScriptTag({path: join(xterm, "xterm/lib/xterm.js")});
  await page.addScriptTag({
    path: join(xterm, "addon-webgl/lib/addon-webgl.js"),
  });

  // `script` gives the command a real terminal. It rejects the socket Node uses
  // for stdin, so `cat` passes the input through a pipe.
  const child = spawn(
    "sh",
    [
      "-c",
      'cat | script -q /dev/null "$@"',
      "sh",
      "sh",
      "-c",
      `stty rows ${rows} cols ${columns} && exec "$@"`,
      "sh",
      ...command,
    ],
    {
      detached: true,
      stdio: ["pipe", "pipe", "inherit"],
      env: {
        PATH: process.env.PATH,
        TMPDIR: process.env.TMPDIR,
        TERM: "xterm-256color",
        COLORTERM: "truecolor",
        LANG: "en_US.UTF-8",
        // Pi picks its image protocol from the terminal's name.
        TERM_PROGRAM: "kitty",
      },
    },
  );
  // The shell leads its own process group, so stop the whole group.
  const stop = () => {
    if (child.pid !== undefined && child.exitCode === null) {
      process.kill(-child.pid);
    }
  };
  process.once("exit", stop);

  const type = (data: string) => {
    child.stdin.write(data);
  };
  await page.exposeFunction("sendInput", type);
  await page.evaluate(
    (terminalOptions) => {
      const container = document.querySelector<HTMLElement>("#terminal");
      if (!container) throw new Error("The page has no terminal container.");

      globalThis.terminal = new Terminal(terminalOptions);
      terminal.open(container);
      // Draws box characters itself, so borders and guides join between rows.
      terminal.loadAddon(
        new WebglAddon.WebglAddon({preserveDrawingBuffer: true}),
      );
      terminal.onData((data) => void sendInput(data));
    },
    {
      cols: columns,
      rows,
      theme,
      fontFamily: "Roboto Mono RF",
      fontSize: 20,
      lineHeight: 1.08,
      scrollback: 0,
      allowProposedApi: true,
      // Lets `matchTerminal` answer Pi's request.
      windowOptions: {getCellSizePixels: true},
    },
  );
  await page.evaluate(matchTerminal);
  await page.evaluate(drawImages);

  let drawn = Promise.resolve();
  child.stdout.on("data", (output: Buffer) => {
    drawn = drawn.then(() =>
      page.evaluate(
        (base64) =>
          new Promise<void>((done) => {
            terminal.write(Uint8Array.fromBase64(base64), done);
          }),
        output.toString("base64"),
      ),
    );
  });

  /** One character per cell, so string positions are columns. */
  async function read() {
    await drawn;
    return page.evaluate(() => {
      const buffer = terminal.buffer.active;
      return Array.from({length: terminal.rows}, (_row, y) =>
        Array.from({length: terminal.cols}, (_column, x) => {
          const text = buffer.getLine(y)?.getCell(x)?.getChars() || " ";
          return text.length === 1 ? text : "\uFFFD";
        }).join(""),
      );
    });
  }

  async function waitUntil<T>(
    what: string,
    check: (screen: string[]) => T | undefined | Promise<T | undefined>,
  ) {
    const deadline = performance.now() + 20_000;
    for (;;) {
      const screen = await read();
      const result = await check(screen);
      if (result !== undefined) return result;
      if (performance.now() > deadline) {
        throw new Error(`Timed out: ${what}\n${screen.join("\n")}`);
      }
      await page.waitForTimeout(50);
    }
  }

  let pointer: Cell | undefined;
  const mouse = (button: number, {x, y}: Cell, end: "M" | "m" = "M") => {
    type(`\u001B[<${button};${x + 1};${y + 1}${end}`);
  };

  return {
    type,
    waitUntil,
    /** Waits for text to appear and returns its first cell. */
    waitFor(text: string | RegExp) {
      return waitUntil(String(text), (screen) => {
        for (const [y, row] of screen.entries()) {
          const x =
            typeof text === "string" ? row.indexOf(text) : row.search(text);
          if (x >= 0) return {x, y};
        }
      });
    },
    /** Waits until Pi has stopped drawing and returns the screen. */
    settle() {
      let previous = "";
      let since = performance.now();
      return waitUntil("the screen to settle", (screen) => {
        const current = screen.join("\n");
        if (current !== previous || !current.trim()) {
          previous = current;
          since = performance.now();
        }
        return performance.now() - since > 300 ? screen : undefined;
      });
    },
    /** Moves the pointer and leaves it there, visible in the capture. */
    hover(cell: Cell) {
      pointer = cell;
      mouse(35, cell);
    },
    click(cell: Cell) {
      pointer = undefined;
      mouse(0, cell);
      mouse(0, cell, "m");
    },
    drag(from: Cell, to: Cell) {
      mouse(0, from);
      mouse(32, to);
      mouse(0, to, "m");
    },
    async capture() {
      const screen = await read();
      const area = page.locator(".xterm-screen");
      const box = await area.boundingBox();
      if (!box) throw new Error("The terminal isn't visible.");
      return {
        screen,
        pointer,
        width: box.width,
        height: box.height,
        cell: {width: box.width / columns, height: box.height / rows},
        png: await page.screenshot({clip: box}),
      };
    },
    async [Symbol.asyncDispose]() {
      process.off("exit", stop);
      stop();
      child.stdout.destroy();
      await drawn;
    },
  };
}
