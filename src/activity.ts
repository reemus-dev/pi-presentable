import type {ImageContent} from "@earendil-works/pi-ai";
import type {ToolExecutionComponent} from "@earendil-works/pi-coding-agent";
import {
  type Component,
  type Container,
  truncateToWidth,
} from "@earendil-works/pi-tui";
import type {CopyAction} from "./copy.js";

export type ResultImages = {
  card: ToolExecutionComponent;
  status: "pending" | "recorded";
  blocks: readonly ImageContent[];
  nativeFallback: boolean;
};

export type Body = {
  target: string;
  actions: CopyAction[];
  detail?: (
    width: number,
    expandedHere: WeakSet<Component>,
  ) => {
    rows: readonly string[];
    gutter: number;
    source?: string;
    content?: Container;
    action?: CopyAction;
  };
};

type BuiltinLabel = {
  verb: "Read" | "Write" | "Edit" | "List" | "Search" | "Bash";
  target: string;
};

// Stock bodies are known at projection time. Native renderers can change
// both their preview and their available actions when expanded.
export type Call = {
  card: Component;
  verb: BuiltinLabel["verb"] | "Tool" | "Notice" | "Codemode" | "Section";
  label?: string;
  state: "queued" | "running" | "failed" | "done" | "cancelled" | "not run";
  failure?: string;
  changes?: {added: number; removed: number};
  note?: string;
  durationMs?: number;
  timeout?: number;
  startedAt?: number;
  tail?: string[];
  milestone?: boolean;
  checks?: "turn_end" | "agent_before_settle";
  nested?: boolean;
  nestedFiles?: readonly string[];
  nestedFailures?: number;
  children?: () => Call[];
  openPath?: string;
  images?: ResultImages;
  compact?: Body["detail"];
} & (
  | Body
  | {
      view: (
        open: boolean,
        expandedHere: WeakSet<Component>,
      ) => Body | undefined;
    }
);

// Pi exposes executionStarted, but not the start time. Keep the first
// observation tied to the live card, never the session or tool call ID.
const starts = new WeakMap<Component, number>();
export function observedStart(card: Component) {
  const start = starts.get(card) ?? Date.now();
  starts.set(card, start);
  return start;
}

function readRange(offset: unknown, limit: number | undefined) {
  const start = typeof offset === "number" ? offset : 1;
  if (limit !== undefined) return `:${start}-${start + limit - 1}`;
  return start > 1 ? `:${start}` : "";
}

export function toolPath(name: string, args: Record<string, unknown>) {
  if (name === "ls") return args.path === "" ? "." : (args.path ?? ".");
  return args.path ?? args.file_path;
}

export function describeCall(
  name: string,
  args: Record<string, unknown>,
): BuiltinLabel | undefined {
  const file = toolPath(name, args);
  const path = typeof file === "string" ? file : "…";
  const limit = typeof args.limit === "number" ? args.limit : undefined;
  const suffix = limit === undefined ? "" : ` (limit ${limit})`;
  switch (name) {
    case "read":
      return {verb: "Read", target: path + readRange(args.offset, limit)};
    case "write":
      return {verb: "Write", target: path};
    case "edit":
      return {verb: "Edit", target: path};
    case "ls":
      return {
        verb: "List",
        target: (typeof file === "string" ? file : ".") + suffix,
      };
    case "grep":
    case "find": {
      const pattern = typeof args.pattern === "string" ? args.pattern : "…";
      const location = typeof file === "string" ? ` in ${file}` : "";
      const glob = typeof args.glob === "string" ? ` (${args.glob})` : "";
      return {verb: "Search", target: pattern + location + glob + suffix};
    }
    case "bash": {
      const command = typeof args.command === "string" ? args.command : "…";
      return {verb: "Bash", target: command};
    }
  }
}

export function groupTitle(calls: readonly Call[]): string {
  const names = [...new Set(calls.map((call) => call.label ?? call.verb))];
  return names.length > 2 ? "Tools" : names.join(" + ");
}

export function writtenLines(content: string) {
  if (content === "") return "empty file";
  const count = content.replace(/\n$/u, "").split("\n").length;
  return `${count} ${count === 1 ? "line" : "lines"}`;
}

// Count distinct recorded targets, not basenames or repeated edits.
export function changedFileCount(calls: readonly Call[]) {
  const files = new Set<string>();
  function record(path: string) {
    if (path && path !== "…") files.add(path);
  }
  for (const call of calls) {
    if (call.nested) continue;
    if (call.nestedFiles) {
      for (const path of call.nestedFiles) record(path);
    }
    if (call.state !== "done" || !("target" in call)) continue;
    if (call.verb === "Edit" || call.verb === "Write") record(call.target);
  }
  return files.size;
}

// Use sanitized stock output only. Bash appends its diagnostic after stdout.
export function failureLine(error: string, bash = false) {
  const text = error.trim();
  if (text.startsWith("ENOENT: no such file or directory,")) return "Not found";
  if (text.startsWith("EACCES: permission denied,")) return "Permission denied";
  const last = text.slice(text.lastIndexOf("\n") + 1);
  const line =
    bash &&
    /^Command (?:exited with code |timed out after |terminated without an exit code)/u.test(
      last,
    )
      ? last
      : text.split("\n", 1)[0];
  if (line) return truncateToWidth(line.replaceAll(/\s+/gu, " "), 160, "…");
}
