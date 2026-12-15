import type {Component, Container} from "@earendil-works/pi-tui";
import type {Activity} from "./conversation.js";
import type {CopyAction} from "./copy.js";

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
  owner?: Component;
  failure?: string;
  timeout?: number;
  startedAt?: number;
  tail?: string[];
  nested?: boolean;
  note?: string;
  attachment?: boolean;
  children?: () => Call[];
} & (Body | {view: (open: boolean, expandedHere: WeakSet<Component>) => Body});

// Key by recorded path, not the compact display label. Repeated edits
// identify one file but do not establish a net diff.
export function workTotals(calls: readonly Call[]) {
  const files = new Map<string, Activity["changes"]>();
  let toolTime: number | undefined = 0;
  for (const call of calls) {
    if (call.verb === "Notice") continue;
    if (call.durationMs === undefined) toolTime = undefined;
    else if (toolTime !== undefined) toolTime += call.durationMs;
    if (call.state !== "done" || call.nested || !("target" in call)) continue;
    if (call.verb !== "Edit" && call.verb !== "Write") continue;
    const path = call.target;
    if (path && path !== "…")
      files.set(path, files.has(path) ? undefined : call.changes);
  }
  return {files, toolTime};
}
