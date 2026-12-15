import {Type} from "typebox";
import {Compile} from "typebox/compile";
import {
  CustomMessageComponent,
  SkillInvocationMessageComponent,
} from "@earendil-works/pi-coding-agent";
import {
  Box,
  type Component,
  Spacer,
  stripTerminalSequences,
} from "@earendil-works/pi-tui";
import {groupAdjacent} from "./conversation.js";
import {PROGRESS_INDENT, type Prose, proseWidth} from "./messages.js";
import type {ActivityState, Call} from "./presentation.js";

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

const Paragraph = Compile(
  Type.Object({
    tokens: Type.Tuple([
      Type.Object({
        type: Type.Literal("paragraph"),
        tokens: Type.Tuple([
          Type.Object({type: Type.Literal("text"), raw: Type.String()}),
        ]),
      }),
    ]),
    source: Type.String(),
  }),
);
const titles = new WeakMap<readonly string[], string>();

// Read the transformed paragraph, not the provider payload. Keep structured,
// multiline and multipart messages in their own selectable Markdown block.
function title(block: Prose, width: number) {
  if (block.role !== "progress" || !block.first || !block.last) return;
  const rows = block.markdown.render(
    proseWidth(block.role, width) + 2 * block.padding,
  );
  const cached = titles.get(rows);
  if (cached) return cached;
  const ref: unknown = block.markdown["cachedTokens"];
  const parsed: unknown = ref instanceof WeakRef ? ref.deref() : undefined;
  if (!Paragraph.Check(parsed)) return;
  const text = parsed.source.trim();
  if (
    !text ||
    text.length > 160 ||
    /[\p{Cc}\uFFF9-\uFFFB]/u.test(text) ||
    text !== parsed.tokens[0].tokens[0].raw.trim()
  )
    return;
  // Soft wrapping can remove a space or split a long identifier.
  let offset = 0;
  for (const row of rows) {
    const part = stripTerminalSequences(row).trim();
    if (!part) continue;
    if (!text.startsWith(part, offset)) return;
    offset += part.length;
    while (text[offset] === " ") offset++;
  }
  if (offset !== text.length) return;
  titles.set(rows, text);
  return text;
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

export function groupReports(items: Item[]) {
  const groups: Group[] = [];
  for (const group of groupAdjacent(items)) {
    if ("calls" in group) {
      // A sentence can describe only calls in its own assistant message.
      // Untitled runs may still group across adjacent messages.
      const prior = groups.at(-1);
      const owner = group.calls[0]?.owner;
      const titled =
        prior &&
        "other" in prior &&
        "role" in prior.other &&
        prior.other.role === "progress" &&
        prior.other.owner === owner;
      const split = titled
        ? group.calls.findIndex((call) => call.owner !== owner)
        : -1;
      if (split > 0)
        groups.push(
          {calls: group.calls.slice(0, split)},
          {calls: group.calls.slice(split)},
        );
      else groups.push(group);
      continue;
    }
    if ("render" in group.other || "markdown" in group.other) {
      groups.push({other: group.other});
      continue;
    }
    const {notice: report} = group.other;
    const previous = groups.at(-1);
    if (
      report.checks === "turn_end" &&
      previous &&
      "calls" in previous &&
      previous.calls.at(-1)?.verb !== "Notice"
    )
      previous.calls.push(report);
    else groups.push({calls: [report]});
  }
  return groups;
}

function joinStep(groups: Group[], group: Group, width: number) {
  if (!("calls" in group)) return;
  const block = prose(groups.at(-1));
  if (!block || group.calls[0]?.owner !== block.owner) return;
  const step = title(block, width);
  if (!step) return;
  groups.pop();
  group.step = {title: step, owner: block.owner, part: block.part};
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
  state: ActivityState,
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
      if (call.card === reading || state.openCalls.has(call.card))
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
  state: ActivityState,
  all: boolean,
  reading?: Component,
) {
  const work = requestOwner(groups[start]);
  if (!work) return;
  const content = collect(groups, start, state, reading);
  if (!content) return;
  const {calls, inspected} = content;
  // Explicit folds win over defaults. A new exchange exists only once Pi
  // actually renders the next request, never while a follow-up is queued.
  if (!state.seenWork.has(work)) {
    if (latest || inspected || reading === work) state.openWork.add(work);
    else state.openWork.delete(work);
    if (!latest) state.seenWork.add(work);
  }
  const heading = {work, calls};
  if (all || state.openWork.has(work)) {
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
  groups: Group[],
  width: number,
  state: ActivityState,
  all: boolean,
  reading?: Component,
) {
  const result: Group[] = [];
  const latest = groups.findLastIndex(requestOwner);
  let start = -1;
  for (const [index, group] of groups.entries()) {
    const block = prose(group);
    if (requestOwner(group)) start = result.length;
    else if (block && block.role !== "progress") {
      if (start >= 0 && block.completeReply && state.conversation) {
        foldExchange(result, start, index > latest, state, all, reading);
      }
      start = -1;
    }
    joinStep(result, group, width);
    result.push(group);
  }
  return result;
}
