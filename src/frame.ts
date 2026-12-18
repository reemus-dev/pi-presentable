import {Type} from "typebox";
import {Compile} from "typebox/compile";
import {
  SkillInvocationMessageComponent,
  type Theme,
} from "@earendil-works/pi-coding-agent";
import {
  type Component,
  type Container,
  type ScrollView,
  Spacer,
} from "@earendil-works/pi-tui";
import type {Call} from "./activity.js";
import {type Group, requestOwner, ThinkingBox} from "./history.js";
import type {RequestImages} from "./image-records.js";
import type {ImageArea} from "./images.js";
import {
  markPrompt,
  message,
  type MessageLayout,
  type Prose,
  readingInset,
} from "./messages.js";
import {
  activity,
  type ActivityLayout,
  type ActivityState,
} from "./presentation.js";
import type {SelectionFrame} from "./selection.js";
import {skillView} from "./skill.js";
import type {Stop} from "./stops.js";
import {fill, surfaces} from "./surfaces.js";

function addLinks(stop: Stop, meta: MessageLayout, top: number) {
  if (!meta.links) return;
  stop.links ??= new Map();
  for (const [offset, line] of meta.links)
    stop.links.set(top + offset - stop.row, line);
}

// Adjacent parts share one stop. Local actions survive unsafe or invisible
// parts, but only a complete run can supply whole-message Markdown.
function messageStops(stops: Stop[]) {
  let markdown: string | undefined;
  return (
    block: Prose,
    meta: MessageLayout,
    top: number,
    height: number,
    parent?: Stop,
  ) => {
    const {role, owner: card, part} = block;
    const lastRow = top + height - 1;
    let stop = stops.at(-1);
    if (!height) {
      markdown = undefined;
      return;
    }
    if (
      block.first ||
      stop?.kind !== "message" ||
      stop.card !== card ||
      stop.role !== role ||
      stop.lastRow + 1 !== top
    ) {
      const above = meta.spans[0]?.at ?? 0;
      stop = {
        kind: "message",
        role,
        card,
        part,
        parent,
        marker: meta.marker,
        row: top + above,
        above,
        lastRow,
        buttons: {copies: [...meta.local], end: meta.end},
      };
      stops.push(stop);
      markdown = block.first ? meta.markdown : undefined;
    } else {
      stop.lastRow = lastRow;
      if (markdown !== undefined)
        markdown =
          meta.markdown === undefined
            ? undefined
            : markdown + "\n\n" + meta.markdown;
      for (const action of meta.local)
        stop.buttons?.copies.push({
          ...action,
          offset: top - stop.row + (action.offset ?? 0),
        });
    }
    addLinks(stop, meta, top);
    if (!block.last || !stop.buttons) return;
    if (markdown !== undefined) {
      stop.buttons.message = {label: "Markdown", text: markdown};
      stop.buttons.copies.unshift(stop.buttons.message);
    }
    if (stop.buttons.copies.length === 0) stop.buttons = undefined;
  };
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

type CachedActivity = {
  state: ActivityState;
  calls: readonly Call[];
  base: number;
  flat?: boolean;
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
    previous.flat === group.flat &&
    group.calls.length === previous.calls.length &&
    group.calls.every((call, i) => call === previous.calls[i])
  );
}

function groupView(
  group: Extract<Group, {calls: Call[]}>,
  state: ActivityState,
  all: boolean,
  theme: Theme,
  width: number,
  focus?: Stop,
) {
  const {calls, work} = group;
  const base = group.parent ? 3 : 1;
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
          (!state.folds.isOpen({kind: "call", card: call.card}) &&
            selected?.card !== call.card)),
    );
  const open = state.folds.isOpen({kind: work ? "work" : "group", card: key});
  if (reusable) {
    const previous = activitiesByCard.get(key);
    if (
      previous &&
      previous.state === state &&
      previous.width === width &&
      previous.base === base &&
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
    base,
    group.flat,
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
      base,
      flat: group.flat,
      open,
      colors: theme.colors,
    });
  }
  return {component, meta};
}

function addActivity(
  stops: Stop[],
  group: Extract<Group, {calls: Call[]}>,
  meta: ActivityLayout,
  top: number,
  parent?: Stop,
) {
  const head = group.calls[0]?.card;
  if (!head) return;
  let root = parent;
  if (meta.heading) {
    const row = top + meta.heading.row;
    root = {
      kind: group.work ? "work" : "group",
      card: group.work ?? head,
      row,
      lastRow: row,
      marker: meta.heading.marker,
      parent,
    };

    stops.push(root);
  }
  // Cached layouts contain only local indices. Resolve them against
  // this frame, never against stops from a previous render.
  const first = stops.length;
  for (const [offset, {parentIndex, bodyRows, ...header}] of meta.headers) {
    const row = top + offset;
    stops.push({
      kind: "call",
      ...header,
      row,
      lastRow: row + bodyRows,
      parent: parentIndex === undefined ? root : stops[first + parentIndex],
    });
  }
  return root;
}

// Standalone cards stay visible when Work closes. Exclude their entire
// measured height from its guide, including native rows without stops.
function trackWork(
  work: Stop | undefined,
  group: Group,
  top: number,
  height: number,
) {
  if (!work || group.parent) return work;
  if ("prose" in group) return;
  const start = top - work.row;
  (work.guideGaps ??= []).push({start, end: start + height});
  return work;
}

// Extend the request inside its last padding row, without changing cached
// Markdown, prompt zones, or the native skill's mouse coordinates.
function requestPanel(
  group: Group,
  content: Component,
  state: ActivityState,
  all: boolean,
  theme: Theme,
  panels: Map<Component, ImageArea>,
  requestImages: RequestImages,
): Component {
  const card = requestOwner(group);
  const images = card && requestImages(card);
  if (!card || !images || images.length === 0) return content;
  const expanded = all || state.folds.isOpen({kind: "images", card});
  let height = 0;
  return {
    invalidate: () => content.invalidate(),
    handleMouse(event) {
      if (event.y < height) return content.handleMouse?.({...event, height});
    },
    render(width) {
      const rows = content.render(width);
      height = rows.length;
      const inset = readingInset(width);
      const left = inset + 2;
      const area = state.previews.layout(
        images,
        left,
        width - left - inset,
        0,
        expanded,
        theme,
      );
      panels.set(card, area);
      const bg = surfaces(theme).user.bg;
      const blank = fill(theme, "", width, bg);
      const pictures = area.rows.map((line) =>
        fill(theme, " ".repeat(left) + line, width, bg),
      );
      if (height === 0 && "prose" in group) {
        const panel = [blank, ...pictures, blank];
        markPrompt(panel, group.prose);
        return panel;
      }
      return rows.toSpliced(height - 1, 0, blank, ...pictures);
    },
  };
}

export function renderChat(
  view: Container,
  groups: Group[],
  state: ActivityState,
  expand: {activity: boolean; requests: boolean},
  theme: Theme,
  width: number,
  focus: Stop | undefined,
  requestImages: RequestImages,
) {
  const activities = new Map<number, ActivityLayout>();
  const messages = new Map<number, MessageLayout>();
  const panels = new Map<Component, ImageArea>();
  view.children = groups.map((group, index) => {
    if ("component" in group) {
      const {component} = group;
      if (component instanceof SkillInvocationMessageComponent) {
        const meta: MessageLayout = {end: 0, local: [], spans: []};
        messages.set(index, meta);
        return requestPanel(
          group,
          skillView(component, theme, meta.spans),
          state,
          expand.requests,
          theme,
          panels,
          requestImages,
        );
      }
      if (component instanceof ThinkingBox) component.setNested(!!group.parent);
      return component;
    }
    if ("prose" in group) {
      const block = group.prose;
      const focused =
        focus?.kind === "message" &&
        focus.card === block.owner &&
        focus.part === block.part;
      const meta: MessageLayout = {end: 0, local: [], spans: []};
      messages.set(index, meta);
      return requestPanel(
        group,
        message(block, theme, focused, meta, group.parent ? 2 : 0),
        state,
        expand.requests,
        theme,
        panels,
        requestImages,
      );
    }
    const item = groupView(group, state, expand.activity, theme, width, focus);
    activities.set(index, item.meta);
    return item.component;
  });
  const rows = view.render(width);
  const stops: Stop[] = [];
  const addMessage = messageStops(stops);
  function addPanel(
    group: Exclude<Group, {calls: Call[]}>,
    meta: MessageLayout | undefined,
    top: number,
    height: number,
    parent?: Stop,
  ) {
    const card = requestOwner(group);
    const images = card && panels.get(card);
    const textHeight = images ? height - images.rows.length - 1 : height;
    if ("prose" in group && meta && (!images || textHeight > 1)) {
      addMessage(group.prose, meta, top, textHeight, parent);
    } else if (card && textHeight > 1) {
      stops.push({
        kind: "message",
        role: "user",
        part: 0,
        card,
        row: top + 1,
        above: 1,
        lastRow: top + textHeight - 1,
      });
    }
    if (card && images) {
      stops.push({
        kind: "images",
        card,
        images,
        expandable: images.resizable,
        row: top + textHeight,
        parent: textHeight > 1 ? stops.at(-1) : undefined,
        lastRow: top + height - 1,
        marker: images.left - 2,
      });
    }
  }
  const spans: SelectionFrame["spans"] = [];
  // Use the heights Pi measured, including native cards we don't project.
  const layout: unknown = view["childLines"];
  if (!Layout.Check(layout) || layout.parts.length !== groups.length)
    return {rows, stops, spans, width};
  const {parts} = layout;
  let top = 0;
  let work: Stop | undefined;
  for (const [index, group] of groups.entries()) {
    const part = parts[index];
    if (!Array.isArray(part)) return {rows, stops: [], spans: [], width};
    const height = part.length;
    work = trackWork(work, group, top, height);
    const parent = group.parent ? work : undefined;
    if ("calls" in group) {
      const meta = activities.get(index);
      if (meta) {
        for (const span of meta.spans) spans.push({...span, at: top + span.at});
        const root = addActivity(stops, group, meta, top, parent);
        if (group.work) work = root;
      }
    } else {
      const meta = messages.get(index);
      if (meta) {
        const owner = "prose" in group ? group.prose.owner : group.component;
        for (const span of meta.spans)
          spans.push({...span, owner, at: top + span.at});
      }
      addPanel(group, meta, top, height, parent);
    }
    top += height;
  }
  return {rows, stops, spans, width};
}
