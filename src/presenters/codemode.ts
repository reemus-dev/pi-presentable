import {Type} from "typebox";
import {Compile} from "typebox/compile";
import {replaceControlCharacters} from "@earendil-works/pi-tui";
import type {Child, ContentBlock, Presentable, ToolContext} from "../api.js";
import {describeCall, failureLine, writtenLines} from "./builtin.js";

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

function nestedLabel(
  api: Presentable,
  {name, args, status}: Type.Static<typeof Nested>,
) {
  const change = name === "edit" || name === "write";
  const input: Record<string, unknown> | undefined =
    parseArgs(args) ?? (change ? {path: previewPath(args)} : undefined);
  if (!input) return;
  const header = describeCall(name, input, api.icons);
  if (!header) return;

  // Omit arguments fully represented by the heading, but keep the recorded
  // preview in the excerpt even then.
  const target =
    typeof header.target === "string" ? header.target : header.target.text;
  const complete =
    !change &&
    Object.keys(input).length === 1 &&
    (input.path === target ||
      input.file_path === target ||
      input.command === target);
  return {
    complete,
    header: {
      ...header,
      changedFiles: status === "ok" ? header.changedFiles : undefined,
      timeoutSeconds:
        name === "bash" && typeof input.timeout === "number"
          ? input.timeout
          : undefined,
      note:
        status === "ok" && name === "write" && typeof input.content === "string"
          ? writtenLines(input.content)
          : undefined,
    },
  };
}

function nestedCall(
  api: Presentable,
  item: Type.Static<typeof Nested>,
  index: number,
): Child {
  const {name, args, status, error, durationMs, cost} = item;
  const state = {
    ok: "done",
    error: "failed",
    running: "running",
    cancelled: "cancelled",
  } as const;
  const label = nestedLabel(api, item);
  const text = api.text([args, error].filter(Boolean).join("\n"));
  const detail = label?.complete
    ? api.text(error ?? "")
    : text || "No arguments recorded";

  return {
    kind: "activity",
    // Pi replaces placeholder IDs on completion but keeps snapshots in start order.
    key: `nested:${index}`,
    ...(label?.header ?? {
      label: replaceControlCharacters(name),
      target: args,
      expandedTarget: "",
    }),
    state: state[status],
    durationMs,
    cost,
    failure:
      error && status === "error" ? failureLine(api.text(error)) : undefined,
    copy: text ? [{label: "excerpt", text}] : [],
    detail: detail ? {kind: "code", text: detail} : undefined,
  };
}

function scriptOutput(api: Presentable, blocks: readonly ContentBlock[]) {
  const header =
    /^Script (?:completed|failed)\nWall time [\d.]+ seconds\nOutput:\n$/u;
  const first = blocks[0];
  return api.text(
    first?.type === "text" && header.test(first.text ?? "")
      ? blocks.slice(1)
      : blocks,
  );
}

function scriptFailure(output: string) {
  const reason = output.split(/^Script error:\n/mu).at(-1) ?? output;
  if (reason !== output && reason.startsWith("Script aborted: ")) {
    return {cancelled: true};
  }
  return {failure: failureLine(reason)};
}

function scriptResult(
  api: Presentable,
  {result, isPartial, state}: ToolContext,
  path?: string,
) {
  const blocks = result?.content ?? [];
  const output =
    isPartial || state === "not run" ? "" : scriptOutput(api, blocks);
  const copy = output
    ? [{label: path ? "excerpt" : "output", text: output}]
    : [];
  const section: Child | undefined =
    output || blocks.some((block) => block.type === "image")
      ? {
          kind: "section",
          key: "output",
          label: "Output",
          target: path ? `Excerpt · Full output: ${path}` : "",
          resultImages: true,
          copy,
          detail: output ? {kind: "code", text: output} : undefined,
        }
      : undefined;
  return {
    section,
    copy,
    outcome: state === "failed" ? scriptFailure(output) : {},
  };
}

export function codemode(api: Presentable) {
  api.presentTool("codemode", (input) => {
    const {native, args, state, result, isPartial} = input;
    const {code} = args;
    if (
      !native.isStock ||
      typeof code !== "string" ||
      /(?![\t\n]|\r\n)\p{Cc}|[\uFFF9-\uFFFB]/u.test(code)
    ) {
      return;
    }

    const details = result?.details;
    if (details !== undefined && !Details.Check(details)) return;

    const children: Child[] = [];
    const script =
      code && input.argsComplete && !isPartial
        ? [{kind: "script", label: "script", text: code} as const]
        : [];
    if (code) {
      const lines = code.trimEnd().split("\n").length;
      children.push({
        kind: "section",
        key: "script",
        label: "Script",
        target: `${lines} ${lines === 1 ? "line" : "lines"}`,
        copy: script,
        detail: {kind: "code", text: code, language: "javascript"},
      });
    }

    const calls = details?.calls ?? [];
    if (calls.length > 0) {
      children.push({
        kind: "section",
        key: "calls",
        label: "Calls",
        copy: [],
        children: calls.map((item, index) => nestedCall(api, item, index)),
      });
    }

    const output = scriptResult(api, input, details?.fullOutputPath);
    if (output.section) children.push(output.section);

    const count = `${calls.length} nested ${calls.length === 1 ? "call" : "calls"}`;
    const failures = calls.filter((call) => call.status === "error").length;
    return {
      label: "Codemode",
      icon: api.icons.code,
      color: "syntaxType",
      target:
        failures && state !== "failed"
          ? `${count} · ${failures} failed`
          : count,
      ...output.outcome,
      copy: [...script, ...output.copy],
      detail: {kind: "none"},
      children,
    };
  });
}
