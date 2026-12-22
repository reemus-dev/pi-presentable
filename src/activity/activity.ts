import type {ImageContent} from "@earendil-works/pi-ai";
import type {
  ThemeColor,
  ToolExecutionComponent,
} from "@earendil-works/pi-coding-agent";
import type {Component, Container} from "@earendil-works/pi-tui";
import type {Target, ToolContext} from "../api.js";
import type {CopyAction} from "../messages/copy.js";
import type {Span} from "../messages/selection.js";

export type ResultImages = {
  card: ToolExecutionComponent;
  blocks: readonly ImageContent[];
  nativeFallback: boolean;
};

export type Detail = {
  rows: readonly string[];
  gutter: number;
  source?: string;
  /** Detail-relative blocks override the single source and gutter. */
  spans?: Span[];
  content?: Container;
  action?: CopyAction;
};

export type Body = {
  target: Target;
  actions: CopyAction[];
  /** Undefined after rendering means the native card cannot be separated safely. */
  detail?: (
    width: number,
    expandedHere: WeakSet<Component>,
    showLinkUrls?: () => boolean,
  ) => Detail | undefined;
};

/**
 * Static descriptions carry their body from the start.
 *
 * A native renderer can change its preview and actions when expanded, so those
 * calls supply `view` instead.
 */
export type Call = {
  card: Component;
  kind: "tool" | "section" | "notice";
  label: string;
  icon: string;
  color: ThemeColor;
  expandedTarget?: Target;
  imagesInChildren?: boolean;
  state: ToolContext["state"];
  failure?: string;
  changes?: {added: number; removed: number};
  note?: string;
  durationMs?: number;
  timeout?: number;
  startedAt?: number;
  tail?: string[];
  milestone?: boolean;
  checks?: "turn" | "response";
  nested?: boolean;
  changedFiles?: readonly string[];
  nestedFailures?: number;
  children?: Call[];
  openPath?: string;
  images?: ResultImages;
  compact?: Body["detail"];
} & (
  | Body
  | {
      /**
       * An explicit target can be revealed during a prompt even before the body
       * is ready.
       */
      target?: Target;
      headerOnly?: boolean;
      view: (
        open: boolean,
        expandedHere: WeakSet<Component>,
      ) => Body | undefined;
    }
);

/**
 * Pi exposes `executionStarted` but not the start time, so this keeps the first
 * time a running card was seen.
 *
 * The live card is the key, because a reopened session repeats its call IDs.
 */
const starts = new WeakMap<Component, number>();

export function observedStart(card: Component) {
  const start = starts.get(card) ?? Date.now();
  starts.set(card, start);
  return start;
}

export function groupTitle(calls: readonly Call[]): string {
  const names = [...new Set(calls.map((call) => call.label))];
  return names.length > 2 ? "Tools" : names.join(" + ");
}

/**
 * Counts distinct recorded paths, so repeated edits count once and files that
 * share a name stay separate.
 */
export function changedFileCount(calls: readonly Call[]) {
  const files = new Set<string>();

  for (const call of calls) {
    for (const path of call.changedFiles ?? []) {
      files.add(path);
    }
  }
  return files.size;
}
