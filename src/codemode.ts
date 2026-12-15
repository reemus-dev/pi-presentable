import {Type} from "typebox";
import {Compile} from "typebox/compile";
import {
  createCodemodeExtension,
  type ExtensionAPI,
  highlightCode,
} from "@earendil-works/pi-coding-agent";
import {
  type Component,
  Container,
  replaceControlCharacters,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import {describeCall} from "./conversation.js";
import {blockText, type CopyAction, outputText} from "./copy.js";
import {failureLine, observedStart} from "./native.js";
import type {Call} from "./presentation.js";

// Pi exports the extension factory but not the renderer pair. Capture its
// definition without registering a tool or listener in the live session.
let stock: Fields["toolDefinition"];
export function identifyCodemode(pi: ExtensionAPI) {
  if (stock) return;
  void createCodemodeExtension()({
    ...pi,
    registerTool(definition) {
      if (definition.name === "codemode")
        stock = {
          renderCall: definition.renderCall,
          renderResult: definition.renderResult,
        };
    },
    on: () => () => {},
  });
}

const Nested = Type.Object({
  name: Type.String(),
  args: Type.String(),
  status: Type.Union([
    Type.Literal("running"),
    Type.Literal("ok"),
    Type.Literal("error"),
    Type.Literal("cancelled"),
  ]),
  durationMs: Type.Optional(Type.Number()),
  cost: Type.Optional(Type.Number()),
  error: Type.Optional(Type.String()),
});
const Details = Compile(
  Type.Object({
    calls: Type.Array(Nested),
    fullOutputPath: Type.Optional(Type.String()),
  }),
);
const Args = Compile(Type.Record(Type.String(), Type.Unknown()));

// A running nested call has a placeholder ID until it finishes. Pi appends
// snapshots in start order, so its ordinal is stable across parallel updates.
const sections = new WeakMap<Component, Map<string, Component>>();
function key(parent: Component, id: string) {
  let cards = sections.get(parent);
  if (!cards) {
    cards = new Map();
    sections.set(parent, cards);
  }
  let card = cards.get(id);
  if (!card) {
    card = new Container();
    cards.set(id, card);
  }
  return card;
}

function textBody(text: string, script = false) {
  const normalized = text.replaceAll("\r\n", "\n").trimEnd();
  return (width: number) => {
    const lines = normalized
      .split("\n")
      .map((line) => replaceControlCharacters(line.replaceAll("\t", "   ")));
    const highlighted = script
      ? highlightCode(lines.join("\n"), "javascript")
      : lines;
    return {
      rows: highlighted.flatMap((line) => wrapTextWithAnsi(line, width)),
      gutter: 0,
      source: normalized,
    };
  };
}

function nestedLabel(name: string, args: string) {
  try {
    const input: unknown = JSON.parse(args);
    if (!Args.Check(input)) return;
    const label = describeCall(name, input);
    if (!label) return;
    const [value, ...rest] = Object.values(input);
    return {
      ...label,
      timeout:
        name === "bash" && typeof input.timeout === "number"
          ? input.timeout
          : undefined,
      complete:
        rest.length === 0 &&
        value === label.target &&
        (input.path === value ||
          input.file_path === value ||
          input.command === value),
    };
  } catch {
    // Pi records a bounded preview, not necessarily complete JSON.
  }
}

function nestedCall(
  parent: Component,
  item: Type.Static<typeof Nested>,
  index: number,
): Call {
  const {name, args, status, error, cost} = item;
  const label = nestedLabel(name, args);
  const state = {
    ok: "done",
    error: "failed",
    running: "running",
    cancelled: "cancelled",
  } as const;
  const text = outputText([args, error].filter(Boolean).join("\n"));
  // The header owns a complete target, including its expanded wrapping.
  // Keep the original argument preview available to the excerpt action.
  const detail = label?.complete
    ? outputText(error ?? "")
    : text || "No arguments recorded";
  const card = key(parent, `nested:${index}`);
  return {
    card,
    startedAt: status === "running" ? observedStart(card) : undefined,
    failure:
      error && status === "error" ? failureLine(outputText(error)) : undefined,
    timeout: label?.timeout,
    verb: label?.verb ?? "Tool",
    label: label?.verb ?? replaceControlCharacters(name),
    target: label?.target ?? args,
    state: state[status],
    durationMs: item.durationMs,
    nested: true,
    note: cost === undefined ? undefined : `$${cost.toPrecision(3)}`,
    actions: text ? [{label: "excerpt", text}] : [],
    detail: detail ? textBody(detail) : undefined,
  };
}

type Fields = {
  toolDefinition?: {
    renderCall?: unknown;
    renderResult?: unknown;
    renderShell?: string;
  };
  isPartial: boolean;
  result?: {content: {text?: string}[]; details?: unknown; durationMs?: number};
};

function verified(
  tool: Fields["toolDefinition"],
  code: unknown,
): code is string {
  return (
    !!stock &&
    !!tool &&
    typeof tool.renderCall === "function" &&
    typeof tool.renderResult === "function" &&
    !tool.renderShell &&
    stock.renderCall === tool.renderCall &&
    stock.renderResult === tool.renderResult &&
    typeof code === "string" &&
    !/(?![\t\n]|\r\n)\p{Cc}|[\uFFF9-\uFFFB]/u.test(code)
  );
}

function scriptOutput(blocks: {text?: string}[]) {
  const header =
    /^Script (?:completed|failed)\nWall time [\d.]+ seconds\nOutput:\n$/u;
  const start = header.test(blocks[0]?.text ?? "") ? 1 : 0;
  return blocks.slice(start).map(blockText).join("\n");
}

function callsSection(
  card: Component,
  calls: Type.Static<typeof Nested>[],
  failures: number,
): Call {
  const cost = calls.reduce((total, call) => total + (call.cost ?? 0), 0);
  let state: Call["state"] = "done";
  if (failures) state = "failed";
  else if (calls.some((call) => call.status === "running")) state = "running";
  else if (calls.some((call) => call.status === "cancelled"))
    state = "cancelled";
  return {
    verb: "Section",
    label: "Calls",
    target:
      cost > 0
        ? `${calls.length} · $${cost.toPrecision(3)}`
        : String(calls.length),
    card: key(card, "calls"),
    state,
    actions: [],
    children: () => calls.map((item, index) => nestedCall(card, item, index)),
  };
}

function scriptOutcome(
  state: Call["state"],
  output: string,
): Pick<Call, "state" | "failure"> {
  if (state !== "failed") return {state};
  const reason = output.split(/^Script error:\n/mu).at(-1) ?? output;
  if (reason !== output && reason.startsWith("Script aborted: "))
    return {state: "cancelled"};
  return {state, failure: failureLine(reason)};
}

export function codemode(
  card: Component,
  code: unknown,
  state: Call["state"],
  fields: Fields,
): Call | undefined {
  const {toolDefinition, result, isPartial} = fields;
  if (!verified(toolDefinition, code)) return;
  const details = result?.details;
  if (details !== undefined && !Details.Check(details)) return;
  const calls = details?.calls ?? [];
  const failures = calls.filter((call) => call.status === "error").length;
  const count = `${calls.length} nested ${calls.length === 1 ? "call" : "calls"}`;
  const output =
    isPartial || state === "not run" ? "" : scriptOutput(result?.content ?? []);
  const script: CopyAction = {label: "script", text: code};
  const response: CopyAction = {
    label: details?.fullOutputPath ? "excerpt" : "output",
    text: output,
  };
  const actions = isPartial
    ? []
    : [script, response].filter((action) => action.text);
  return {
    verb: "Codemode",
    nestedFailures: failures,
    card,
    ...scriptOutcome(state, output),
    actions,
    durationMs: result?.durationMs,
    target:
      failures && state !== "failed" ? `${count} · ${failures} failed` : count,
    children() {
      const rows: Call[] = [];
      if (code) {
        const lines = code.trimEnd().split("\n").length;
        rows.push({
          verb: "Section",
          label: "Script",
          target: `${lines} ${lines === 1 ? "line" : "lines"}`,
          card: key(card, "script"),
          state: "done",
          actions: isPartial ? [] : [script],
          detail: textBody(code, true),
        });
      }
      if (calls.length > 0) rows.push(callsSection(card, calls, failures));
      if (output)
        rows.push({
          verb: "Section",
          label: "Output",
          target: details?.fullOutputPath
            ? `Excerpt · Full output: ${details.fullOutputPath}`
            : "",
          card: key(card, "output"),
          state: "done",
          actions: isPartial ? [] : [response],
          detail: textBody(output),
        });
      return rows;
    },
  };
}
