import {homedir} from "node:os";
import {join, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {
  createReadToolDefinition,
  ToolExecutionComponent,
} from "@earendil-works/pi-coding-agent";
import {stripTerminalSequences, type TUI} from "@earendil-works/pi-tui";

let normalizesPaths = false;

/**
 * Learns whether Pi's tools rewrite a path before they use it.
 *
 * Pi 1.10 drops a leading `@` and replaces Unicode spaces. Pi 1.11 uses a path
 * as written. Its Read heading shortens the path of an `AGENTS.md` after
 * resolving it, so an unexecuted card shows which rule applies.
 */
export function identifyPaths(tui: TUI) {
  const name = "@AGENTS.md";
  const card = new ToolExecutionComponent(
    "read",
    "",
    {path: name},
    undefined,
    createReadToolDefinition("/"),
    tui,
    "/",
  );
  const heading = stripTerminalSequences(card.render(80).join(""));
  normalizesPaths = heading.includes("AGENTS.md") && !heading.includes(name);
}

/**
 * Expands a path the way Pi's tools do, but without probing the filesystem on
 * render.
 */
export function resolveToolPath(raw: string, cwd: string) {
  const path = normalizesPaths
    ? raw
        .replace(/^@/u, "")
        .replaceAll(/[\u00A0\u2000-\u200A\u202F\u205F\u3000]/gu, " ")
    : raw;
  return resolvePath(path, cwd);
}

export function resolvePath(path: string, cwd: string) {
  if (!path || path.includes("\0")) return;

  if (path.startsWith("file://")) {
    try {
      return fileURLToPath(path);
    } catch {
      return;
    }
  }

  if (path === "~") return homedir();
  if (
    path.startsWith("~/") ||
    (process.platform === "win32" && path.startsWith("~\\"))
  ) {
    return join(homedir(), path.slice(2));
  }

  if (process.platform === "win32" && !path.includes("\\")) {
    const drive = /^\/(?:mnt\/|cygdrive\/)?([a-z])(?:\/(.*))?$/iu.exec(path);
    if (drive?.[1]) {
      return resolve(`${drive[1].toUpperCase()}:/${drive[2] ?? ""}`);
    }
  }

  return resolve(cwd, path);
}
