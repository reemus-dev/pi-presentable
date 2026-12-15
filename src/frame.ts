import {Type} from "typebox";
import {Compile} from "typebox/compile";
import type {Theme} from "@earendil-works/pi-coding-agent";
import {
  type Component,
  type Container,
  type ScrollView,
  Spacer,
} from "@earendil-works/pi-tui";
import {type Group, requestOwner} from "./history.js";
import {message, type MessageLayout, type Prose} from "./messages.js";
import type {Stop} from "./navigation.js";
import {
  activity,
  type ActivityLayout,
  type ActivityState,
  type Call,
} from "./presentation.js";
import type {SelectionFrame} from "./selection.js";

function addMessage(
  stops: Stop[],
  block: Prose,
  meta: MessageLayout,
  top: number,
  height: number,
) {
  const {role, owner: card, part} = block;
  const {marker, end, actions} = meta;
  if (block.first) {
    const above = meta.spans[0]?.at ?? 0;
    const below = height - above - 1;
    const copy =
      actions.length > 0
        ? {actions: [...actions], end, above, below}
        : undefined;
    stops.push({
      kind: "message",
      role,
      card,
      part,
      marker,
      row: top + above,
      copy,
    });
    return;
  }
  // Adjacent text parts share a single marker and inspection stop. Never
  // collect another part across a tool call or a change of role.
  const stop = stops.at(-1);
  if (stop?.kind !== "message" || stop.card !== card || !stop.copy) return;
  const head = stop.copy.actions[0];
  const next = actions[0];
  if (head?.label === "Markdown" && next?.label === "Markdown") {
    stop.copy.actions[0] = {
      label: "Markdown",
      text: head.text + "\n\n" + next.text,
    };
  } else if (head?.label === "Markdown") stop.copy.actions.shift();
  for (const action of actions) {
    if (action.label !== "Markdown")
      stop.copy.actions.push({
        ...action,
        offset: top - stop.row + (action.offset ?? 0),
      });
  }
  stop.copy.below += height;
}

const Layout = Compile(Type.Object({parts: Type.Array(Type.Unknown())}));

// Pi measures native rows after the wrapper is detached. Resolve toggles by
// the owning card, never by reusing a scroll offset across two layouts.
export function nativeAnchor(
  document: Container,
  chat: Container,
  viewport: ScrollView,
  target?: Component,
) {
  if (viewport.isFollowingEnd && !target) return;
  const root: unknown = document["childLines"];
  const layout: unknown = chat["childLines"];
  if (
    !Layout.Check(root) ||
    !Layout.Check(layout) ||
    layout.parts.length !== chat.children.length
  )
    return;
  const [a, b] = root.parts;
  if (!Array.isArray(a) || !Array.isArray(b)) return;
  let row = a.length + b.length;
  for (const [i, card] of chat.children.entries()) {
    const rows = layout.parts[i];
    if (!Array.isArray(rows)) return;
    if (
      target
        ? card === target
        : row + rows.length > viewport.scrollTop &&
          rows.length > 0 &&
          !(card instanceof Spacer)
    )
      return {card, row};
    row += rows.length;
  }
}

function assignParent(stops: Stop[], parent: Component) {
  for (const stop of stops) {
    if (stop.parent) continue;
    stop.parent = parent;
    stop.parentKind = "work";
  }
}

type CachedActivity = {
  state: ActivityState;
  calls: readonly Call[];
  step?: string;
  parent?: Component;
  open: boolean;
  width: number;
  colors: Theme["colors"];
  component: Component;
  meta: ActivityLayout;
};

// One entry per surviving heading. Never memoize a live body, custom
// renderer or expansion. A cached row still routes clicks to its own card.
const activitiesByCard = new WeakMap<Component, CachedActivity>();

function sameBatch(
  previous: CachedActivity,
  group: Extract<Group, {calls: Call[]}>,
) {
  return (
    previous.step === group.step?.title &&
    previous.parent === group.parent &&
    group.calls.length === previous.calls.length &&
    group.calls.every((call, i) => call === previous.calls[i])
  );
}

function activityView(
  group: Extract<Group, {calls: Call[]}>,
  state: ActivityState,
  all: boolean,
  theme: Theme,
  width: number,
  focus?: Stop,
) {
  const {calls, work, parent} = group;
  const step = group.step?.title;
  const key = work ?? calls[0]?.card;
  if (!key) throw new Error("An activity needs an owning card");
  const selected = focus?.kind === "message" ? undefined : focus;
  const reusable =
    !all &&
    selected?.card !== key &&
    calls.every(
      (call) =>
        call.state !== "running" &&
        call.state !== "queued" &&
        !("view" in call) &&
        (work !== undefined ||
          (!state.openCalls.has(call.card) && selected?.card !== call.card)),
    );
  const open = state.isOpen({kind: work ? "work" : "group", card: key});
  if (reusable) {
    const previous = activitiesByCard.get(key);
    if (
      previous &&
      previous.state === state &&
      previous.width === width &&
      previous.colors === theme.colors &&
      previous.open === open &&
      sameBatch(previous, group)
    )
      return previous;
  }
  const meta: ActivityLayout = {headers: new Map(), spans: []};
  const component = activity(
    calls,
    state,
    all,
    theme,
    meta,
    selected,
    work,
    step,
    parent,
  );
  if (reusable) {
    const rows = component.render(width);
    component.render = () => rows;
    activitiesByCard.set(key, {
      state,
      component,
      meta,
      width,
      calls,
      step,
      parent,
      open,
      colors: theme.colors,
    });
  }
  return {component, meta};
}

export function renderChat(
  view: Container,
  groups: Group[],
  state: ActivityState,
  all: boolean,
  theme: Theme,
  width: number,
  focus: Stop | undefined,
) {
  const activities = new Map<number, ActivityLayout>();
  const messages = new Map<number, MessageLayout>();
  view.children = groups.map((group, index) => {
    if ("other" in group) {
      const block = group.other;
      if ("render" in block) return block;
      const focused =
        focus?.kind === "message" &&
        focus.card === block.owner &&
        focus.part === block.part;
      const meta: MessageLayout = {end: 0, actions: [], spans: []};
      messages.set(index, meta);
      return message(block, theme, focused, meta);
    }
    const item = activityView(group, state, all, theme, width, focus);
    activities.set(index, item.meta);
    return item.component;
  });
  const rows = view.render(width);
  const stops: Stop[] = [];
  const spans: SelectionFrame["spans"] = [];
  // Use the heights Pi measured, including native cards we don't project.
  const layout: unknown = view["childLines"];
  if (!Layout.Check(layout) || layout.parts.length !== groups.length)
    return {rows, stops, spans, width};
  const {parts} = layout;
  let top = 0;
  for (const [index, group] of groups.entries()) {
    const part = parts[index];
    if (!Array.isArray(part)) return {rows, stops: [], spans: [], width};
    const height = part.length;
    const firstStop = stops.length;
    if ("other" in group) {
      const block = group.other;
      const meta = messages.get(index);
      if (!("render" in block) && meta && height > 0) {
        addMessage(stops, block, meta, top, height);
        for (const span of meta.spans)
          spans.push({...span, owner: block.owner, at: top + span.at});
      } else {
        // Leave Pi's native skill card and its expansion control intact.
        const card = requestOwner(group);
        if (card)
          stops.push({
            kind: "message",
            role: "user",
            part: 0,
            card,
            row: top + 1,
          });
      }
    } else {
      const parent = group.calls[0]?.card;
      const meta = activities.get(index);
      if (parent && meta) {
        for (const span of meta.spans) spans.push({...span, at: top + span.at});
        if (meta.headerRow !== undefined)
          stops.push({
            kind: group.work ? "work" : "group",
            card: group.work ?? parent,
            row: top + meta.headerRow,
            marker: meta.headerMarker,
            progress: group.step,
            copy: meta.stepCopy,
          });
        for (const [offset, header] of meta.headers) {
          stops.push({kind: "call", ...header, row: top + offset});
        }
      }
    }
    if (group.parent) assignParent(stops.slice(firstStop), group.parent);
    top += height;
  }
  return {rows, stops, spans, width};
}
