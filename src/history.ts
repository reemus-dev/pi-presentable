import {Type} from "typebox";
import {Compile} from "typebox/compile";
import {
  CustomMessageComponent,
  SkillInvocationMessageComponent,
} from "@earendil-works/pi-coding-agent";
import {Box, type Component, Spacer} from "@earendil-works/pi-tui";
import type {Call} from "./activity.js";
import type {Folds} from "./folds.js";
import {PROGRESS_INDENT, type Prose, stepTitle} from "./messages.js";

export type Group = (
  | {other: Component | Prose}
  | {
      calls: Call[];
      work?: Component;
      step?: {title: string; owner: Component; part: number};
    }
) & {parent?: Component};

// Only Pi's already-visible regions may travel with folded work.
export class ThinkingBox extends Box {
  constructor(outputPad: number) {
    super(Math.max(0, PROGRESS_INDENT - outputPad), 0);
  }
}

function prose(group: Group | undefined) {
  return group && "other" in group && !("render" in group.other)
    ? group.other
    : undefined;
}

const StandaloneSkill = Compile(
  Type.Object({
    skillBlock: Type.Object({
      name: Type.String(),
      userMessage: Type.Optional(Type.Undefined()),
    }),
  }),
);

// Pi renders a skill with arguments as two cards. Only the invocation
// without a separate user message needs a request stop of its own.
export function requestOwner(group: Group | undefined) {
  if (!group || !("other" in group)) return;
  const {other} = group;
  if (!("render" in other))
    return other.role === "user" ? other.owner : undefined;
  if (
    other instanceof SkillInvocationMessageComponent &&
    StandaloneSkill.Check(other)
  )
    return other;
}

export type Item = {call: Call} | {other: Component | Prose | {notice: Call}};

// Only a verified title limits a run to its own assistant message.
// Notices end the run even when a turn-end report belongs to it.
function steps(items: Item[], width: number) {
  const groups: Group[] = [];
  for (const item of items) {
    const prior = groups.at(-1);
    const run =
      prior && "calls" in prior && prior.calls.at(-1)?.verb !== "Notice"
        ? prior
        : undefined;
    if ("call" in item) {
      const {call} = item;
      if (run && (!run.step || run.step.owner === call.owner)) {
        run.calls.push(call);
        continue;
      }
      const block = prose(prior);
      const title =
        block && block.owner === call.owner
          ? stepTitle(block, width)
          : undefined;
      if (block && title) {
        groups.pop();
        groups.push({
          calls: [call],
          step: {title, owner: block.owner, part: block.part},
        });
      } else groups.push({calls: [call]});
      continue;
    }
    const {other} = item;
    if ("render" in other || "markdown" in other) groups.push({other});
    else if (run && other.notice.checks === "turn_end")
      run.calls.push(other.notice);
    else groups.push({calls: [other.notice]});
  }
  return groups;
}

// Keep standalone notices in the transcript even when Work is closed.
// Native warnings and timeline milestones still block the entire fold.
function standalone(group: Group | undefined) {
  if (!group) return false;
  if ("other" in group) return group.other instanceof CustomMessageComponent;
  const [call] = group.calls;
  return (
    group.calls.length === 1 &&
    call?.verb === "Notice" &&
    !call.checks &&
    !call.milestone
  );
}

function collect(
  groups: Group[],
  start: number,
  folds: Folds,
  reading?: Component,
) {
  const calls: Call[] = [];
  let inspected = false;
  for (let i = start + 1; i < groups.length; i++) {
    const child = groups[i];
    if (!child) return;
    if (standalone(child)) continue;
    if ("other" in child) {
      if ("render" in child.other) {
        if (
          !(child.other instanceof Spacer) &&
          !(child.other instanceof ThinkingBox)
        )
          return;
      } else if (child.other.owner === reading) inspected = true;
      continue;
    }
    for (const call of child.calls) {
      if (call.milestone || (call.state !== "done" && call.state !== "failed"))
        return;
      if (
        call.card === reading ||
        folds.isOpen({kind: "call", card: call.card})
      )
        inspected = true;
      calls.push(call);
    }
  }
  if (!calls.some((call) => call.verb !== "Notice")) return;
  return {calls, inspected};
}

function foldExchange(
  groups: Group[],
  start: number,
  latest: boolean,
  folds: Folds,
  all: boolean,
  reading?: Component,
) {
  const work = requestOwner(groups[start]);
  if (!work) return;
  const content = collect(groups, start, folds, reading);
  if (!content) return;
  const {calls, inspected} = content;
  const open = folds.settle(work, latest, inspected || reading === work);
  const heading = {work, calls};
  if (all || open) {
    // Leading notices, including attachment previews, stay with the request.
    let at = start + 1;
    while (standalone(groups[at])) at++;
    groups.splice(at, 0, heading);
    for (let i = at + 1; i < groups.length; i++) {
      const child = groups[i];
      if (child && !standalone(child)) child.parent = work;
    }
  } else {
    let placed = false;
    for (const child of groups.splice(start + 1)) {
      if (standalone(child)) groups.push(child);
      else if (!placed && "calls" in child) {
        groups.push(heading);
        placed = true;
      }
    }
  }
}

export function exchanges(
  items: Item[],
  width: number,
  folds: Folds | undefined,
  all: boolean,
  reading?: Component,
) {
  const groups = steps(items, width);
  if (!folds) return groups;
  const result: Group[] = [];
  const latest = groups.findLastIndex(requestOwner);
  let start = -1;
  for (const [index, group] of groups.entries()) {
    const block = prose(group);
    if (requestOwner(group)) start = result.length;
    else if (block && block.role !== "progress") {
      if (start >= 0 && block.completeReply) {
        foldExchange(result, start, index > latest, folds, all, reading);
      }
      start = -1;
    }
    result.push(group);
  }
  return result;
}
