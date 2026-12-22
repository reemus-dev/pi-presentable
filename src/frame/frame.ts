import {Type} from "typebox";
import {Compile} from "typebox/compile";
import {
  SkillInvocationMessageComponent,
  type Theme,
} from "@earendil-works/pi-coding-agent";
import {
  type Component,
  Container,
  type ScrollView,
  Spacer,
} from "@earendil-works/pi-tui";
import type {Call} from "../activity/activity.js";
import {type Group, requestOwner, ThinkingBox} from "../activity/history.js";
import type {ImageArea} from "../images/images.js";
import type {RequestImages} from "../images/records.js";
import {
  markPrompt,
  message,
  type MessageLayout,
  type Prose,
  readingInset,
} from "../messages/messages.js";
import type {SelectionFrame} from "../messages/selection.js";
import {skillView} from "../messages/skill.js";
import {fill, surfaces} from "../theme/surfaces.js";
import {
  activity,
  type ActivityLayout,
  type ActivityState,
  type CachedActivity,
} from "./presentation.js";
import type {Stop} from "./stops.js";

const Nested = Compile(Type.Object({height: Type.Integer({minimum: 0})}));

function rowCount(entry: unknown) {
  // Pi 1.10 keeps the rows themselves.
  if (Array.isArray(entry)) return entry.length;
  if (typeof entry !== "object" || entry === null) return;
  if ("lines" in entry && Array.isArray(entry.lines)) return entry.lines.length;
  if ("childLines" in entry && Nested.Check(entry.childLines)) {
    return entry.childLines.height;
  }
}

function renderedEntries(container: Container): unknown {
  const layout: unknown = container["childLines"];
  if (typeof layout !== "object" || layout === null) return;
  return "parts" in layout ? layout.parts : Reflect.get(layout, "entries");
}

/**
 * Pi can render the native chat even while detached, e.g. for an external
 * editor. Its last layout keeps removed cards and image data through
 * compaction. Drop only the plain container's cache, never the children or
 * their own state.
 */
export function releaseNativeLayout(chat: Container) {
  if (
    chat.render === Container.prototype.render &&
    Array.isArray(renderedEntries(chat)) &&
    Object.getOwnPropertyDescriptor(chat, "childLines")?.writable
  ) {
    chat["childLines"] = undefined;
  }
}

function childHeights(container: Container) {
  const entries = renderedEntries(container);
  if (!Array.isArray(entries) || entries.length !== container.children.length) {
    return;
  }

  const heights: number[] = [];
  for (const entry of entries) {
    const height = rowCount(entry);
    if (height === undefined) return;
    heights.push(height);
  }
  return heights;
}

// ─── Message stops ───

function addLinks(stop: Stop, meta: MessageLayout, top: number) {
  if (!meta.links) return;

  stop.links ??= new Map();
  for (const [offset, line] of meta.links) {
    stop.links.set(top + offset - stop.row, line);
  }
}

/**
 * Returns a function that adds rendered prose to `stops`. Adjacent parts of a
 * message share one stop.
 *
 * Copying the whole message needs Markdown from every part, so one part that is
 * invisible or has no copyable Markdown removes that action. Actions for single
 * blocks stay.
 */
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
        buttons: {copies: [...meta.local]},
      };
      stops.push(stop);
      markdown = block.first ? meta.markdown : undefined;
    } else {
      stop.lastRow = lastRow;
      if (markdown !== undefined) {
        markdown =
          meta.markdown === undefined
            ? undefined
            : markdown + "\n\n" + meta.markdown;
      }

      for (const action of meta.local) {
        stop.buttons?.copies.push({
          ...action,
          offset: top - stop.row + (action.offset ?? 0),
        });
      }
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

// ─── Native position ───

/**
 * Finds `target`, or the first card in view, and its row in Pi's native layout.
 *
 * Card heights differ between the two views, so a scroll offset from one points
 * at different content in the other. The rows are only current after Pi has
 * rendered the native chat.
 */
export function nativeAnchor(
  document: Container,
  chat: Container,
  viewport: ScrollView,
  target?: Component,
) {
  if (viewport.isFollowingEnd && !target) return;

  // The header and loaded resources sit above the chat.
  const [header, resources] = childHeights(document) ?? [];
  const heights = childHeights(chat);
  if (header === undefined || resources === undefined || !heights) return;

  let row = header + resources;
  for (const [i, card] of chat.children.entries()) {
    const height = heights[i] ?? 0;

    if (
      target
        ? card === target
        : row + height > viewport.scrollTop &&
          height > 0 &&
          !(card instanceof Spacer)
    ) {
      return {card, row};
    }
    row += height;
  }
}

// ─── Activity ───

function sameBatch(
  previous: CachedActivity,
  group: Extract<Group, {calls: Call[]}>,
  state: ActivityState,
) {
  return (
    previous.preferences === state.preferences &&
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
  // Running calls, native views, images and open or focused rows can change
  // independently of the batch and its layout inputs.
  const reusable =
    !all &&
    selected?.card !== key &&
    calls.every(
      (call) =>
        call.state !== "running" &&
        call.state !== "queued" &&
        !call.images &&
        !("view" in call) &&
        (work !== undefined ||
          (!state.folds.isOpen({kind: "call", card: call.card}) &&
            selected?.card !== call.card)),
    );
  const open = state.folds.isOpen({kind: work ? "work" : "group", card: key});

  if (reusable) {
    const previous = state.activitiesByCard.get(key);
    if (
      previous &&
      previous.width === width &&
      previous.base === base &&
      previous.colors === theme.colors &&
      previous.open === open &&
      sameBatch(previous, group, state)
    ) {
      return previous;
    }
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
    // Keep the component. Its mouse handler still matches the stored rows.
    const rows = component.render(width);
    component.render = () => rows;
    state.activitiesByCard.set(key, {
      preferences: state.preferences,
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
      guideRows: meta.heading.open ? 0 : undefined,
      parent,
    };
    stops.push(root);
  }

  // A stored layout is reused at new positions, so `parentIndex` counts from
  // the first call of this activity, not from the start of `stops`.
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

/**
 * Returns the Work that continues past `group`, or nothing when prose ends it.
 *
 * Standalone cards appear among Work's rows but don't fold with it, so its
 * guide skips their full height, including native rows without stops.
 */
function trackWork(
  work: Stop | undefined,
  group: Group,
  top: number,
  height: number,
) {
  if (!work) return;
  const start = top - work.row;
  if (group.parent) {
    // Pi-visible thinking belongs to Work but has no navigation stop from
    // which to extend the guide or recover a selected search match.
    if ("component" in group && group.component instanceof ThinkingBox) {
      work.guideRows = start + height - 1;
    }
    return work;
  }
  if ("prose" in group) return;

  (work.guideGaps ??= []).push({start, end: start + height});
  return work;
}

// ─── Request images ───

/**
 * Adds image previews to a request, above the last padding row of its panel.
 *
 * In a message, that row also carries the prompt-end marker that terminals use
 * for navigation, so it has to stay last.
 */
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
      // Pi reports the height of the whole panel. The content expects its own.
      if (event.y < height) return content.handleMouse?.({...event, height});
    },
    render(width) {
      const rows = content.render(width);
      height = rows.length;

      const inset = readingInset(width, state.preferences["reading.width"]);
      const left = inset + 2;
      const area = state.previews.layout(
        images,
        left,
        width - left - inset,
        0,
        expanded,
        theme,
        state.preferences,
      );
      panels.set(card, area);

      const bg = surfaces(theme).user.bg;
      const blank = fill(theme, "", width, bg);
      const pictures = area.rows.map((line) =>
        fill(theme, " ".repeat(left) + line, width, bg),
      );

      // An image-only request renders no rows, so it has no panel to extend.
      if (height === 0 && "prose" in group) {
        const panel = [blank, ...pictures, blank];
        markPrompt(panel, group.prose);
        return panel;
      }

      // The rows can be the message cache's own array, so return a copy.
      return rows.toSpliced(height - 1, 0, blank, ...pictures);
    },
  };
}

// ─── Chat ───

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
  const readingWidth = state.preferences["reading.width"];

  view.children = groups.map((group, index) => {
    if ("component" in group) {
      const {component} = group;
      state.expandedHere.delete(component);
      if (component instanceof SkillInvocationMessageComponent) {
        const meta: MessageLayout = {local: [], spans: []};
        messages.set(index, meta);
        return requestPanel(
          group,
          skillView(component, theme, meta.spans, state.icons, readingWidth),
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
      const meta: MessageLayout = {local: [], spans: []};
      messages.set(index, meta);

      return requestPanel(
        group,
        message(
          block,
          theme,
          focused,
          meta,
          state.icons,
          readingWidth,
          group.parent ? 2 : 0,
        ),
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
    // Leaves out the previews and the blank row above them. An image-only
    // request has 1 row left, its top padding.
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
        role: textHeight > 1 ? undefined : "user",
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
  // Pi's measured heights also cover native cards, which have no layout here.
  // Without them the view has no targets, so leave Pi in control.
  const heights = childHeights(view);
  if (!heights) throw new TypeError("Unknown container layout");

  let top = 0;
  let work: Stop | undefined;

  for (const [index, group] of groups.entries()) {
    const height = heights[index] ?? 0;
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
        for (const span of meta.spans) {
          spans.push({...span, owner, at: top + span.at});
        }
      }
      addPanel(group, meta, top, height, parent);
    }
    top += height;
  }

  return {rows, stops, spans, width};
}
