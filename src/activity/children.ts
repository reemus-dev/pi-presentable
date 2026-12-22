import type {Theme} from "@earendil-works/pi-coding-agent";
import {type Component, Container} from "@earendil-works/pi-tui";
import type {Child} from "../api.js";
import {ICONS} from "../theme/icons.js";
import {type Call, observedStart, type ResultImages} from "./activity.js";
import {counts, structuredDetail} from "./detail.js";

// Fold choices and the observed start belong to a sibling key, not a snapshot.
const siblings = new WeakMap<Component, Map<string, Component>>();

function identity(parent: Component, key: string) {
  let cards = siblings.get(parent);
  if (!cards) {
    cards = new Map();
    siblings.set(parent, cards);
  }
  let card = cards.get(key);
  if (!card) {
    card = new Container();
    cards.set(key, card);
  }
  return card;
}

const priority = {
  done: 0,
  "not run": 1,
  cancelled: 2,
  queued: 3,
  running: 4,
  failed: 5,
};

type Tree = {
  children?: Call[];
  files: string[];
  failures: number;
  activities: number;
  cost: number;
  state: Call["state"];
  placed: boolean;
};

function childCall(
  card: Component,
  node: Child,
  nested: Tree,
  theme: Theme,
  images?: ResultImages,
): Call {
  const common = {
    card,
    label: node.label,
    note: node.note,
    expandedTarget: node.expandedTarget,
    actions: node.copy?.slice() ?? [],
    detail:
      node.detail &&
      structuredDetail(node.detail, theme, node.copy === undefined),
    changes: counts(node.detail),
    children: nested.children,
    imagesInChildren: nested.placed,
  };
  if (node.kind === "section") {
    const sectionImages = node.resultImages ? images : undefined;
    const price = nested.cost > 0 ? ` · $${nested.cost.toPrecision(3)}` : "";
    return {
      ...common,
      kind: "section",
      color: node.color ?? "muted",
      icon: node.icon ?? "",
      target:
        node.target ??
        (nested.activities > 0 ? `${nested.activities}${price}` : ""),
      state: nested.state,
      images: sectionImages,
    };
  }

  const price =
    node.cost === undefined ? undefined : `$${node.cost.toPrecision(3)}`;
  return {
    ...common,
    kind: "tool",
    nested: true,
    icon: node.icon ?? ICONS.unicode.tool,
    color: node.color ?? "mdLink",
    target: node.target ?? "",
    state: node.state,
    note: [node.note, price].filter(Boolean).join(" · "),
    failure: node.failure,
    timeout: node.timeoutSeconds,
    durationMs: node.durationMs,
    startedAt: node.state === "running" ? observedStart(card) : undefined,
  };
}

export function descendants(
  parent: Component,
  nodes: readonly Child[] | undefined,
  theme: Theme,
  images?: ResultImages,
): Tree {
  let state: Call["state"] = "done";
  let activities = 0;
  let failures = 0;
  let cost = 0;
  let placed = false;
  const files: string[] = [];
  function include(status: Call["state"]) {
    if (priority[status] > priority[state]) state = status;
  }

  const children: Call[] = [];
  for (const node of nodes ?? []) {
    const card = identity(parent, node.key);
    const nested = descendants(card, node.children, theme, images);
    activities += nested.activities;
    failures += nested.failures;
    cost += nested.cost;
    include(nested.state);
    for (const path of nested.files) files.push(path);
    const call = childCall(card, node, nested, theme, images);
    children.push(call);
    placed ||= nested.placed || !!call.images;
    if (node.kind === "section") continue;
    activities++;
    if (node.state === "failed") failures++;
    include(node.state);
    if (node.state === "done") {
      for (const path of node.changedFiles ?? []) files.push(path);
    }
    cost += node.cost ?? 0;
  }
  return {
    children: children.length > 0 ? children : undefined,
    files,
    failures,
    activities,
    cost,
    state,
    placed,
  };
}
