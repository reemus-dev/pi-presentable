import {homedir} from "node:os";
import {join, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {Type} from "typebox";
import {Compile} from "typebox/compile";
import {
  createBashToolDefinition,
  createEditToolDefinition,
  createFindToolDefinition,
  createGrepToolDefinition,
  createLsToolDefinition,
  createReadToolDefinition,
  createWriteToolDefinition,
  type Theme,
  type ToolExecutionComponent,
} from "@earendil-works/pi-coding-agent";
import {type Component, Container, Text} from "@earendil-works/pi-tui";
import {
  type Body,
  type Call,
  describeCall,
  failureLine,
  type ResultImages,
  toolPath,
  writtenLines,
} from "./activity.js";
import {parseEdit, renderEdit, renderWrite} from "./changes.js";
import {codemode} from "./codemode.js";
import {blockText, resultText, toolActions} from "./copy.js";
import {expand} from "./native.js";
import type {CardFields, ToolPart} from "./projection.js";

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
const RENDERERS = [
  createReadToolDefinition("."),
  createEditToolDefinition("."),
  createWriteToolDefinition("."),
  createGrepToolDefinition("."),
  createFindToolDefinition("."),
  createLsToolDefinition("."),
];

function stockRenderer(card: ToolExecutionComponent, fields: CardFields) {
  const {toolName: name, toolDefinition: definition} = fields;
  if (!definition) return false;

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

  const stock = RENDERERS.find((tool) => tool.name === name);
  return (
    stock &&
    stock.renderCall === definition.renderCall &&
    stock.renderResult === definition.renderResult &&
    stock.renderShell === definition.renderShell
  );
}

/**
 * Renders Pi's expanded result with its syntax colors, truncation warnings and
 * timers, but without the native title and success box.
 */
function detail(
  card: ToolExecutionComponent,
  width: number,
  expandedHere: WeakSet<Component>,
) {
  expand(card, expandedHere);

  const result: unknown = card["resultRendererComponent"];
  if (result instanceof Text || result instanceof Container) {
    const lines = result.render(width);
    return lines[0]?.trim() === "" ? lines.slice(1) : lines;
  }
  return [];
}

// ─── Edits and writes ───

const Diff = Compile(Type.Object({diff: Type.String()}));
const Preview = Compile(
  Type.Object({preview: Type.Object({diff: Type.String()})}),
);

type Change = Pick<Call, "changes" | "note"> & Pick<Body, "detail">;

/**
 * The current rendering of each card's change.
 *
 * Pi rebuilds the projection on every streaming frame, including edits far
 * above the viewport.
 */
export const changeCache = new WeakMap<
  Component,
  {source: string; path: string; colors: Theme["colors"]; change: Change}
>();

function changeDetail(
  card: ToolExecutionComponent,
  path: string,
  source: string,
  theme: Theme,
) {
  const cached = changeCache.get(card);
  if (
    cached?.source === source &&
    cached.path === path &&
    cached.colors === theme.colors
  ) {
    return cached.change;
  }

  const edit = card["toolName"] === "edit" ? parseEdit(source) : undefined;
  if (!edit && card["toolName"] === "edit") return;

  let columns = 0;
  let rendered: ReturnType<NonNullable<Body["detail"]>> = {rows: [], gutter: 0};
  const change: Change = {
    changes: edit,
    note: edit ? undefined : writtenLines(source),
    detail(width) {
      if (columns !== width) {
        rendered = edit
          ? renderEdit(edit.lines, path, width, theme)
          : renderWrite(source, path, width, theme);
        columns = width;
      }
      return rendered;
    },
  };

  changeCache.set(card, {source, path, colors: theme.colors, change});
  return change;
}

function changeSource(
  card: ToolExecutionComponent,
  part: ToolPart,
  fields: CardFields,
) {
  if (part.name === "write") {
    const {content} = part.arguments;
    return typeof content === "string" ? content : undefined;
  }

  const details = fields.result?.details;
  if (Diff.Check(details)) return details.diff;

  const call: unknown = card["callRendererComponent"];
  if (fields.isPartial && Preview.Check(call)) return call.preview.diff;
}

// ─── Headers ───

function stockOutcome(
  state: Call["state"],
  error: string | undefined,
  bash: boolean,
  timeout: unknown,
): Pick<Call, "state" | "failure" | "timeout"> {
  const outcome: Pick<Call, "state" | "failure" | "timeout"> = {state};
  if (bash && typeof timeout === "number") outcome.timeout = timeout;
  if (state === "failed" && error) {
    if (bash && /(?:^|\n\n)Command aborted$/u.test(error)) {
      outcome.state = "cancelled";
    } else {
      outcome.failure = failureLine(error, bash);
    }
  }
  return outcome;
}

function bashTail(name: string, state: Call["state"], fields: CardFields) {
  if (name !== "bash" || state !== "running") return;
  const output = fields.result?.content.at(-1);
  if (output?.type !== "text" || !output.text) return;

  const text = blockText(output).trimEnd();
  const previous = text.lastIndexOf("\n", text.lastIndexOf("\n") - 1);
  return text.slice(previous + 1).split("\n");
}

function openPath(
  part: ToolPart,
  card: ToolExecutionComponent,
  state: Call["state"],
) {
  // Interrupted streams can have a synthesized final result but partial args.
  if (state === "not run" || state === "cancelled" || state === "queued") {
    return;
  }

  const {name, arguments: args} = part;
  if (!["read", "edit", "write", "ls"].includes(name)) return;
  const raw = toolPath(name, args);
  const cwd: unknown = card["cwd"];
  if (typeof raw === "string" && raw && typeof cwd === "string") {
    return resolveToolPath(raw, cwd);
  }
}

/**
 * Expands a path the way Pi's tools do, but without probing the filesystem on
 * render.
 */
function resolveToolPath(raw: string, cwd: string) {
  const path = raw
    .replace(/^@/u, "")
    .replaceAll(/[\u00A0\u2000-\u200A\u202F\u205F\u3000]/gu, " ");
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

// ─── Calls ───

export function stockCall(
  part: ToolPart,
  card: ToolExecutionComponent,
  fields: CardFields,
  state: Call["state"],
  theme: Theme,
  images?: ResultImages,
): Call | undefined {
  if (part.name === "codemode") {
    return codemode(card, part.arguments.code, state, fields, images);
  }
  if (images && part.name !== "read") return;

  const label = describeCall(part.name, part.arguments);
  if (!label || !stockRenderer(card, fields)) return;

  const error = fields.result?.isError
    ? resultText(fields.result.content)
    : undefined;
  const header = {
    ...label,
    openPath: openPath(part, card, state),
    tail: bashTail(part.name, state, fields),
    ...stockOutcome(state, error, part.name === "bash", part.arguments.timeout),
    card,
    durationMs: fields.result?.durationMs,
  };

  // Pi synthesizes the same provider error on every unexecuted card.
  if (state === "not run") return {...header, actions: []};

  const isChange = part.name === "edit" || part.name === "write";
  if (isChange && error !== undefined) {
    // Pi suppresses an Edit result that repeats the preview error. Both stock
    // renderers show the recorded error, so this must not look like a completed
    // change.
    return {
      ...header,
      actions: [],
      detail(width) {
        const text = new Text(theme.fg("error", error), 0, 0);
        return {rows: text.render(width), gutter: 0, source: error};
      },
    };
  }

  const actions =
    !fields.isPartial && fields.result ? toolActions(part, fields.result) : [];
  const call: Call = {
    ...header,
    actions,
    detail(width, expandedHere) {
      const output = actions.find(
        (action) => action.label === "output" || action.label === "excerpt",
      );
      return {
        rows: detail(card, width, expandedHere),
        gutter: 0,
        source:
          part.name === "bash" ? output?.text.trim() : output?.text.trimEnd(),
      };
    },
  };

  // Closed Read normally has no body. Its compact renderer does surface
  // model-support warnings and errors, which must survive the fold.
  if (images) {
    call.images = {...images, nativeFallback: true};
    call.compact = (width, owned) => {
      if (owned.delete(card)) card.setExpanded(false);
      const result: unknown = card["resultRendererComponent"];
      const rows = result instanceof Text ? result.render(width) : [];
      return {rows: rows[0]?.trim() === "" ? rows.slice(1) : rows, gutter: 0};
    };
  }

  if (isChange) {
    const source = changeSource(card, part, fields);
    if (source === undefined) {
      if (!fields.isPartial) return;
    } else {
      const change = changeDetail(card, label.target, source, theme);
      if (!change) return;
      return {...call, ...change};
    }
  }

  return call;
}
