import {spawn} from "node:child_process";
import {once} from "node:events";
import {mkdtemp, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join, resolve, sep} from "node:path";
import {pathToFileURL} from "node:url";
import type {ImageContent} from "@earendil-works/pi-ai";
import {
  getCapabilities,
  getOsc8LinkAtColumn,
  sliceByColumn,
  stripTerminalSequences,
  type TuiAltScreen,
  type TuiMouseEvent,
} from "@earendil-works/pi-tui";
import type {Stop} from "../frame/stops.js";

export type OpenTarget =
  | {path: string}
  | {image: ImageContent}
  | {href: string};

const IMAGE_EXTENSIONS = new Map([
  ["image/png", "png"],
  ["image/jpeg", "jpg"],
  ["image/webp", "webp"],
  ["image/gif", "gif"],
]);

function absoluteLink(href: string) {
  return /^[a-z][a-z\d+.-]*:/iu.test(href);
}

async function destination(source: OpenTarget, cwd: string) {
  if ("path" in source) return source.path;

  if ("href" in source) {
    // Pi launches from /, so a relative link resolves against the session's
    // directory. Escapes, queries and fragments stay intact.
    if (absoluteLink(source.href)) return source.href;
    return new URL(source.href, pathToFileURL(resolve(cwd) + sep)).href;
  }

  const {image} = source;
  const extension = IMAGE_EXTENSIONS.get(image.mimeType);
  if (!extension) throw new TypeError("Unsupported image type");

  const dir = await mkdtemp(join(tmpdir(), "presentable-"));
  const path = join(dir, `image.${extension}`);
  await writeFile(path, image.data, {
    encoding: "base64",
    mode: 0o600,
    flag: "wx",
  });
  return path;
}

function launcher(target: string) {
  const command = process.env.TERMINAL_OPENER;
  // Only the configuration is shell code. The target is always a separate $1.
  if (command) return {file: "sh", args: ["-c", command, "--", target]};

  if (process.platform === "win32") {
    return {file: "rundll32", args: ["url.dll,FileProtocolHandler", target]};
  }

  return {
    file: process.platform === "darwin" ? "open" : "xdg-open",
    args: [target],
  };
}

async function launch(source: OpenTarget, cwd: string) {
  const {file, args} = launcher(await destination(source, cwd));
  const child = spawn(file, args, {stdio: "ignore", windowsHide: true});
  child.unref();

  await once(child, "exit");
  if (child.exitCode !== 0) throw new Error("Open failed");
}

export function opener(tui: TuiAltScreen, cwd: string, active: () => boolean) {
  return (source: OpenTarget) => {
    const renderer = tui.valueOf();
    void launch(source, cwd).catch(() => {
      if (active() && renderer === tui.valueOf()) tui.flash("Open failed");
    });
  };
}

export function linkAt(
  tui: TuiAltScreen,
  stop: Stop,
  {screenX: x, screenY: y}: TuiMouseEvent,
  top: number,
) {
  const line = stop.links?.get(y + top - stop.row);
  if (!line) return;
  const href = getOsc8LinkAtColumn(line, x);
  if (!href) return;

  const visible = tui.getScreenLines()[y];
  if (!visible) return;

  if (getCapabilities().hyperlinks) {
    return getOsc8LinkAtColumn(visible, x) === href ? href : undefined;
  }

  if (
    stripTerminalSequences(sliceByColumn(visible, x, 1)) ===
    stripTerminalSequences(sliceByColumn(line, x, 1))
  ) {
    return href;
  }
}

// [UNTIL] Pi exposes a hyperlink hook. This clears only the native activation
// of the current press. Pi still decides whether the release produces a click.
export function claimLink(tui: TuiAltScreen, href: string) {
  if (!getCapabilities().hyperlinks) return true;
  if (tui["pressedUrl"] !== href) return false;
  if (!process.env.TERMINAL_OPENER && absoluteLink(href)) return false;

  tui["pressedUrl"] = undefined;
  return true;
}
