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
import type {Body, Call} from "./activity.js";
import {parseEdit, renderEdit, renderWrite} from "./changes.js";
import {codemode} from "./codemode.js";
import {describeCall} from "./conversation.js";
import {blockText, toolActions} from "./copy.js";
import {expand, failureLine} from "./native.js";
import type {CardFields, ToolPart} from "./projection.js";

// A renderer extension may override a built-in without replacing the tool.
// Pi shares these render functions across definitions. No tool is run here.
const BASH = createBashToolDefinition(".");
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
  // Pi creates fresh shell closures. Compare both implementations from the
  // same host build. An override can return stock-looking Text and Container
  // while redacting arguments or output that we must not offer to copy.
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

// Reuse Pi's expanded result for syntax, truncation warnings and timers,
// without wrapping another native title and success box around it.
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

const Diff = Compile(Type.Object({diff: Type.String()}));
const Preview = Compile(
  Type.Object({preview: Type.Object({diff: Type.String()})}),
);

type Change = Pick<Call, "changes" | "note"> & Pick<Body, "detail">;
// Keep only the current rendering per card. Pi rebuilds the projection on
// every streaming frame, including edits far above the viewport.
export const changeCache = new WeakMap<
  Component,
  {source: string; path: string; colors: Theme["colors"]; change: Change}
>();

function writtenLines(content: string) {
  if (content === "") return "empty file";
  const count = content.replace(/\n$/u, "").split("\n").length;
  return `${count} ${count === 1 ? "line" : "lines"}`;
}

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
  )
    return cached.change;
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

function stockOutcome(
  state: Call["state"],
  error: string | undefined,
  bash: boolean,
  timeout: unknown,
): Pick<Call, "state" | "failure" | "timeout"> {
  const outcome: Pick<Call, "state" | "failure" | "timeout"> = {state};
  if (bash && typeof timeout === "number") outcome.timeout = timeout;
  if (state === "failed" && error) {
    if (bash && /(?:^|\n\n)Command aborted$/u.test(error))
      outcome.state = "cancelled";
    else outcome.failure = failureLine(error, bash);
  }
  return outcome;
}

function bashTail(name: string, state: Call["state"], fields: CardFields) {
  if (name !== "bash" || state !== "running") return;
  const output = fields.result?.content.at(-1);
  if (!output?.text) return;
  const text = blockText(output).trimEnd();
  const previous = text.lastIndexOf("\n", text.lastIndexOf("\n") - 1);
  return text.slice(previous + 1).split("\n");
}

export function stockCall(
  part: ToolPart,
  card: ToolExecutionComponent,
  fields: CardFields,
  state: Call["state"],
  theme: Theme,
): Call | undefined {
  if (part.name === "codemode")
    return codemode(card, part.arguments.code, state, fields);
  const label = describeCall(part.name, part.arguments);
  if (!label || !stockRenderer(card, fields)) return;
  const error = fields.result?.isError
    ? fields.result.content.map(blockText).join("\n")
    : undefined;
  const header = {
    ...label,
    tail: bashTail(part.name, state, fields),
    ...stockOutcome(state, error, part.name === "bash", part.arguments.timeout),
    card,
    durationMs: fields.result?.durationMs,
  };
  // Pi synthesizes the same provider error on every unexecuted card.
  if (state === "not run") return {...header, actions: []};
  const isChange = part.name === "edit" || part.name === "write";
  if (isChange && error !== undefined) {
    // Pi suppresses an Edit result that repeats the preview error. Both
    // stock renderers display the recorded error, never a completed change.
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
