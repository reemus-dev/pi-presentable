import {Type} from "typebox";
import {Compile} from "typebox/compile";
import {
  CustomMessageComponent,
  SkillInvocationMessageComponent,
} from "@earendil-works/pi-coding-agent";
import {Box, type Component, Spacer} from "@earendil-works/pi-tui";
import type {Call} from "./activity.js";
import type {Folds} from "./folds.js";
import {PROGRESS_INDENT, type Prose} from "./messages.js";

export type Item =
  | {call: Call}
  | {notice: Call}
  | {prose: Prose}
  | {component: Component};

export type Group = (
  | {prose: Prose}
  | {component: Component}
  | {calls: Call[]; work?: Component; flat?: boolean}
) & {parent?: Component};

/**
 * Wraps a thinking region that Pi already shows, so it can indent with Work.
 *
 * Hidden thinking has no region to wrap.
 */
export class ThinkingBox extends Box {
  private readonly inset: number;
  private nested = false;

  constructor(outputPad: number) {
    const inset = Math.max(0, PROGRESS_INDENT - outputPad);
    super(inset, 0);
    this.inset = inset;
  }

  setNested(nested: boolean) {
    if (nested === this.nested) return;
    this.nested = nested;
    this.setPaddingX(this.inset + (nested ? 2 : 0));
  }
}

const StandaloneSkill = Compile(
  Type.Object({
    skillBlock: Type.Object({
      name: Type.String(),
      userMessage: Type.Optional(Type.Undefined()),
    }),
  }),
);

/**
 * Returns the card of a request.
 *
 * Pi shows a skill with arguments as two cards, so a skill counts as the
 * request only when it has no separate user message.
 */
export function requestOwner(group: Group | undefined) {
  if (!group || "calls" in group) return;
  if ("prose" in group) {
    return group.prose.role === "user" ? group.prose.owner : undefined;
  }

  const {component} = group;
  if (
    component instanceof SkillInvocationMessageComponent &&
    StandaloneSkill.Check(component)
  ) {
    return component;
  }
}

/**
 * Groups adjacent calls.
 *
 * A notice ends the run, even when it is a turn-end report that belongs to it.
 */
function groupCalls(items: Item[]) {
  const groups: Group[] = [];
  for (const item of items) {
    const prior = groups.at(-1);
    const run =
      prior && "calls" in prior && prior.calls.at(-1)?.verb !== "Notice"
        ? prior
        : undefined;

    if ("call" in item) {
      if (run) run.calls.push(item.call);
      else groups.push({calls: [item.call]});
      continue;
    }

    if ("notice" in item) {
      if (run && item.notice.checks === "turn_end") run.calls.push(item.notice);
      else groups.push({calls: [item.notice]});
      continue;
    }

    // Projection reuses settled items and folding writes `parent`, so copy the
    // item.
    groups.push({...item});
  }

  return groups;
}

/**
 * Whether a card stays in the transcript when Work closes.
 *
 * Native warnings and milestones don't count, because they prevent the fold
 * altogether.
 */
function standalone(group: Group | undefined) {
  if (!group || "prose" in group) return false;
  if ("component" in group) {
    return group.component instanceof CustomMessageComponent;
  }

  const [call] = group.calls;
  return (
    group.calls.length === 1 &&
    call?.verb === "Notice" &&
    !call.checks &&
    !call.milestone
  );
}

function workCalls(groups: Group[], start: number) {
  const calls: Call[] = [];
  for (let i = start + 1; i < groups.length; i++) {
    const child = groups[i];
    if (!child) return;
    if (standalone(child) || "prose" in child) continue;

    if ("component" in child) {
      const {component} = child;
      if (component instanceof Spacer || component instanceof ThinkingBox) {
        continue;
      }
      return;
    }

    for (const call of child.calls) {
      if (
        call.milestone ||
        (call.state !== "done" && call.state !== "failed")
      ) {
        return;
      }
      calls.push(call);
    }
  }

  if (!calls.some((call) => call.verb !== "Notice")) return;
  return calls;
}

function foldExchange(
  groups: Group[],
  start: number,
  folds: Folds,
  all: boolean,
) {
  const work = requestOwner(groups[start]);
  if (!work) return;
  const calls = workCalls(groups, start);
  if (!calls) return;
  const heading = {work, calls};

  if (all || folds.isOpen({kind: "work", card: work})) {
    // Leading notices stay with the request.
    let at = start + 1;
    while (standalone(groups[at])) at++;
    groups.splice(at, 0, heading);

    const children = groups.slice(at + 1);
    for (const child of children) {
      if (!standalone(child)) child.parent = work;
    }

    // Work already describes a lone run, so drop the group heading unless the
    // reader has used it.
    const run = children.find((child) => "calls" in child);
    const first = run?.calls[0];
    if (
      run &&
      first &&
      !folds.hasGroupChoice(first.card) &&
      children.every(
        (child) =>
          child === run ||
          ("component" in child && child.component instanceof Spacer),
      )
    ) {
      run.flat = true;
    }
  } else {
    let placed = false;
    for (const child of groups.splice(start + 1)) {
      if (standalone(child)) {
        groups.push(child);
      } else if (!placed && "calls" in child) {
        groups.push(heading);
        placed = true;
      }
    }
  }
}

export function exchanges(items: Item[], folds: Folds, all: boolean) {
  const result: Group[] = [];
  let start = -1;

  for (const group of groupCalls(items)) {
    if (requestOwner(group)) {
      start = result.length;
    } else if ("prose" in group && group.prose.role !== "progress") {
      if (start >= 0 && group.prose.completeReply) {
        foldExchange(result, start, folds, all);
      }
      start = -1;
    }
    result.push(group);
  }

  return result;
}
