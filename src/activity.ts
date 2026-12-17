import type {ImageContent} from "@earendil-works/pi-ai";
import type {ToolExecutionComponent} from "@earendil-works/pi-coding-agent";
import type {Component, Container} from "@earendil-works/pi-tui";
import type {Activity} from "./conversation.js";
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

// Stock bodies are known at projection time. Native renderers can change
// both their preview and their available actions when expanded.
export type Call = Activity & {
  card: Component;
  openPath?: string;
  failure?: string;
  timeout?: number;
  startedAt?: number;
  tail?: string[];
  nested?: boolean;
  nestedFiles?: readonly string[];
  note?: string;
  images?: ResultImages;
  compact?: Body["detail"];
  children?: () => Call[];
} & (
    | Body
    | {
        view: (
          open: boolean,
          expandedHere: WeakSet<Component>,
        ) => Body | undefined;
      }
  );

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
