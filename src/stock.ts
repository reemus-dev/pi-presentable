import {homedir} from "node:os";
import {join, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {Type} from "typebox";
import {Compile} from "typebox/compile";
import {
  createBashToolDefinition,
  createCodemodeExtension,
  createEditToolDefinition,
  createFindToolDefinition,
  createGrepToolDefinition,
  createLsToolDefinition,
  createReadToolDefinition,
  createWriteToolDefinition,
  type ExtensionAPI,
  ToolExecutionComponent,
} from "@earendil-works/pi-coding-agent";
import {
  Container,
  stripTerminalSequences,
  Text,
  type TUI,
} from "@earendil-works/pi-tui";
import type {CardFields} from "./projection.js";

/** Pi's own Codemode renderers. */
let stock: CardFields["toolDefinition"];

/**
 * Runs Pi's Codemode extension factory to capture its renderers, which Pi
 * doesn't export.
 *
 * Nothing is registered in the live session, neither the tool nor a listener.
 */
export function identifyCodemode(pi: ExtensionAPI) {
  if (stock || typeof createCodemodeExtension !== "function") return;
  void createCodemodeExtension()({
    ...pi,
    registerTool(definition) {
      if (definition.name === "codemode") {
        stock = {
          renderCall: definition.renderCall,
          renderResult: definition.renderResult,
        };
      }
    },
    on: () => () => {},
  });
}

// ─── Stock renderers ───

/**
 * Pi creates new render functions for each Bash definition, so `stockRenderer`
 * compares their source text.
 */
const BASH = createBashToolDefinition(".");

/**
 * Pi shares these render functions across definitions, so identity shows
 * whether an extension overrides one.
 *
 * No tool runs here.
 */
const EDIT = createEditToolDefinition(".");
const RENDERERS = [
  createReadToolDefinition("."),
  EDIT,
  createWriteToolDefinition("."),
  createGrepToolDefinition("."),
  createFindToolDefinition("."),
  createLsToolDefinition("."),
];

export function stockRenderer(
  card: ToolExecutionComponent,
  fields: CardFields,
) {
  const {toolName: name, toolDefinition: definition} = fields;
  if (!definition) return false;
  if (name === "codemode") {
    return (
      !definition.renderShell &&
      typeof definition.renderCall === "function" &&
      typeof definition.renderResult === "function" &&
      stock?.renderCall === definition.renderCall &&
      stock.renderResult === definition.renderResult
    );
  }

  // Both implementations come from the same host build. An override can return
  // stock-looking Text and Container while it redacts arguments or output,
  // which we must not offer to copy.
  if (name === "bash") {
    const result: unknown = card["resultRendererComponent"];
    return (
      definition.name === name &&
      !definition.renderShell &&
      typeof definition.renderCall === "function" &&
      typeof definition.renderResult === "function" &&
      Function.prototype.toString.call(definition.renderCall) ===
        String(BASH.renderCall) &&
      Function.prototype.toString.call(definition.renderResult) ===
        String(BASH.renderResult) &&
      card["callRendererComponent"] instanceof Text &&
      (result === undefined || result instanceof Container)
    );
  }

  const original = RENDERERS.find((tool) => tool.name === name);
  return (
    original !== undefined &&
    original.renderCall === definition.renderCall &&
    original.renderResult === definition.renderResult &&
    original.renderShell === definition.renderShell
  );
}

// Pi puts both the title and any preview error inside the Edit call box.
export function isEditCallBox(card: ToolExecutionComponent, child: unknown) {
  const definition: unknown = card["toolDefinition"];
  return (
    typeof definition === "object" &&
    definition !== null &&
    "renderCall" in definition &&
    typeof definition.renderCall === "function" &&
    definition.renderCall === EDIT.renderCall &&
    card["callRendererComponent"] === child
  );
}

const Preview = Compile(
  Type.Object({preview: Type.Object({diff: Type.String()})}),
);

// [UNTIL] Pi exposes the pending Edit diff on a public render context.
export function liveDiff(card: ToolExecutionComponent, fields: CardFields) {
  if (fields.toolName !== "edit" || !fields.isPartial) return;
  const call: unknown = card["callRendererComponent"];
  if (Preview.Check(call)) return call.preview.diff;
}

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
