import {Type} from "typebox";
import {Compile} from "typebox/compile";
import * as agent from "@earendil-works/pi-coding-agent";
import {
  type Component,
  Container,
  replaceControlCharacters,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import {
  type Call,
  describeCall,
  failureLine,
  observedStart,
  type ResultImages,
  writtenLines,
} from "./activity.js";
import {
  type CopyAction,
  type OutputBlock,
  outputText,
  resultText,
} from "./copy.js";

/** Pi's own Codemode renderers. */
let stock: Fields["toolDefinition"];

/**
 * Runs Pi's Codemode extension factory to capture its renderers, which Pi
 * doesn't export.
 *
 * Nothing is registered in the live session, neither the tool nor a listener.
 */
export function identifyCodemode(pi: agent.ExtensionAPI) {
  if (stock || typeof agent.createCodemodeExtension !== "function") return;
  void agent.createCodemodeExtension()({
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

// ─── Nested calls ───

const Nested = Type.Object({
  id: Type.Optional(Type.String()),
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

type NestedCall = Type.Static<typeof Nested> & {
  label?: ReturnType<typeof nestedLabel>;
};

/**
 * Cards for the sections and nested calls of each parent.
 *
 * A running nested call has a placeholder ID until it finishes, but Pi appends
 * snapshots in start order, so its position is a stable key.
 */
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
      ? agent.highlightCode(lines.join("\n"), "javascript")
      : lines;

    return {
      rows: highlighted.flatMap((line) => wrapTextWithAnsi(line, width)),
      gutter: 0,
      source: normalized,
    };
  };
}

function parseArgs(args: string) {
  try {
    const input: unknown = JSON.parse(args);
    if (Args.Check(input)) return input;
  } catch {
    // Pi records a bounded preview, not necessarily complete JSON.
  }
}

function previewPath(args: string) {
  if (args.length > 200 || !args.endsWith("...")) return;

  // Only a top-level field boundary can close the root object here, so a path
  // inside an edit, a string or the cut-off value itself doesn't match.
  const text = args.slice(0, -3);
  for (const match of text.matchAll(/"(?=,|$)/gu)) {
    const prefix = parseArgs(text.slice(0, match.index + 1) + "}");
    const path = prefix?.file_path ?? prefix?.path;
    if (typeof path === "string") return path;
  }
}

function nestedLabel(name: string, args: string) {
  const change = name === "edit" || name === "write";
  const input: Record<string, unknown> | undefined =
    parseArgs(args) ?? (change ? {path: previewPath(args)} : undefined);
  if (!input) return;

  const label = describeCall(name, input);
  if (!label) return;

  const [value, ...rest] = Object.values(input);
  return {
    ...label,
    written:
      name === "write" && typeof input.content === "string"
        ? writtenLines(input.content)
        : undefined,
    timeout:
      name === "bash" && typeof input.timeout === "number"
        ? input.timeout
        : undefined,
    complete:
      !change &&
      rest.length === 0 &&
      value === label.target &&
      (input.path === value ||
        input.file_path === value ||
        input.command === value),
  };
}

function nestedSummary(previews: Type.Static<typeof Nested>[]) {
  const nestedFiles: string[] = [];
  let failures = 0;
  const calls = previews.map((item): NestedCall => {
    const label = nestedLabel(item.name, item.args);
    if (item.status === "error") failures++;
    if (
      item.status === "ok" &&
      (label?.verb === "Edit" || label?.verb === "Write")
    ) {
      nestedFiles.push(label.target);
    }
    return {...item, label};
  });

  return {calls, failures, nestedFiles};
}

function nestedNote(item: Type.Static<typeof Nested>, written?: string) {
  const cost =
    item.cost === undefined ? undefined : `$${item.cost.toPrecision(3)}`;

  if (item.status !== "ok" || !written) return cost;
  return cost ? `${written} · ${cost}` : written;
}

function nestedCall(parent: Component, item: NestedCall, index: number): Call {
  const {name, args, status, error, label} = item;
  const state = {
    ok: "done",
    error: "failed",
    running: "running",
    cancelled: "cancelled",
  } as const;

  const text = outputText([args, error].filter(Boolean).join("\n"));

  // The header shows a complete target in full, so the body leaves it out. The
  // excerpt action still copies the recorded arguments.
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
    note: nestedNote(item, label?.written),
    actions: text ? [{label: "excerpt", text}] : [],
    detail: detail ? textBody(detail) : undefined,
  };
}

// ─── Script ───

type Fields = {
  toolDefinition?: {
    renderCall?: unknown;
    renderResult?: unknown;
    renderShell?: string;
  };
  isPartial: boolean;
  result?: {
    content: OutputBlock[];
    details?: unknown;
    durationMs?: number;
  };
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

function scriptOutput(blocks: OutputBlock[]) {
  const header =
    /^Script (?:completed|failed)\nWall time [\d.]+ seconds\nOutput:\n$/u;

  const first = blocks[0];
  const start = first?.type === "text" && header.test(first.text ?? "") ? 1 : 0;
  return resultText(blocks.slice(start));
}

function callsSection(
  card: Component,
  calls: NestedCall[],
  failures: number,
): Call {
  const cost = calls.reduce((total, call) => total + (call.cost ?? 0), 0);

  let state: Call["state"] = "done";
  if (failures) {
    state = "failed";
  } else if (calls.some((call) => call.status === "running")) {
    state = "running";
  } else if (calls.some((call) => call.status === "cancelled")) {
    state = "cancelled";
  }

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
  if (reason !== output && reason.startsWith("Script aborted: ")) {
    return {state: "cancelled"};
  }
  return {state, failure: failureLine(reason)};
}

export function codemode(
  card: Component,
  code: unknown,
  state: Call["state"],
  fields: Fields,
  images?: ResultImages,
): Call | undefined {
  const {toolDefinition, result, isPartial} = fields;
  if (!verified(toolDefinition, code)) return;

  const details = result?.details;
  if (details !== undefined && !Details.Check(details)) return;

  const {calls, failures, nestedFiles} = nestedSummary(details?.calls ?? []);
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
    images,
    nestedFailures: failures,
    nestedFiles,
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
      if (output || images) {
        rows.push({
          verb: "Section",
          label: "Output",
          images,
          target: details?.fullOutputPath
            ? `Excerpt · Full output: ${details.fullOutputPath}`
            : "",
          card: key(card, "output"),
          state: "done",
          actions: isPartial || !output ? [] : [response],
          detail: output ? textBody(output) : undefined,
        });
      }

      return rows;
    },
  };
}
