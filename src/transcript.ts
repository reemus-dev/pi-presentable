import {Type} from "typebox";
import {Compile} from "typebox/compile";
import {
  AssistantMessageComponent,
  createBashToolDefinition,
  createEditToolDefinition,
  createFindToolDefinition,
  createGrepToolDefinition,
  createLsToolDefinition,
  createReadToolDefinition,
  createWriteToolDefinition,
  CustomEditor,
  type Theme,
  ToolExecutionComponent,
  UserMessageComponent,
} from "@earendil-works/pi-coding-agent";
import {
  Box,
  type Component,
  Container,
  Markdown,
  MouseRegion,
  ScrollView,
  Spacer,
  Text,
  type TUI,
  TuiAltScreen,
  type TuiMouseEvent,
} from "@earendil-works/pi-tui";
import {parseEdit, renderEdit, renderWrite} from "./changes.js";
import {codemode} from "./codemode.js";
import {describeCall, groupAdjacent, proseRole} from "./conversation.js";
import {blockText, toolActions} from "./copy.js";
import {timelineEvent} from "./events.js";
import {
  message,
  type MessageLayout,
  PROGRESS_INDENT,
  type Prose,
} from "./messages.js";
import {expand, nativeCall, notice, restoreExpansion} from "./native.js";
import {navigation, type Stop} from "./navigation.js";
import {
  activity,
  type ActivityLayout,
  ActivityState,
  type Body,
  type Call,
} from "./presentation.js";
import {decorate, selectedMarkers} from "./screen.js";
import type {SelectionFrame} from "./selection.js";

// [UNTIL] Pi offers a transcript presentation hook. InteractiveMode mounts the
// same document for both renderers and keeps writing to its original chat.
// Check the private fields we read here, never a constructor name or painted row.
export const SUPPORTED_PI = "1.10.0";
const padding = Type.Integer({minimum: 0});
const User = Compile(Type.Object({outputPad: padding}));
const Tool = Type.Object({
  type: Type.Literal("toolCall"),
  id: Type.String(),
  name: Type.String(),
  arguments: Type.Record(Type.String(), Type.Unknown()),
});
const Assistant = Compile(
  Type.Object({
    outputPad: padding,
    isStreaming: Type.Boolean(),
    lastMessage: Type.Object({
      stopReason: Type.Union([
        Type.Literal("pending"),
        Type.Literal("stop"),
        Type.Literal("toolUse"),
        Type.Literal("length"),
        Type.Literal("aborted"),
        Type.Literal("error"),
      ]),
      content: Type.Array(
        Type.Union([
          Type.Object({
            type: Type.Literal("text"),
            text: Type.String(),
            textSignature: Type.Optional(Type.String()),
          }),
          Type.Object({type: Type.Literal("thinking")}),
          Tool,
        ]),
      ),
    }),
  }),
);
const Card = Compile(
  Type.Object({
    toolName: Type.String(),
    toolCallId: Type.String(),
    toolDefinition: Type.Optional(
      Type.Object({
        name: Type.Optional(Type.String()),
        label: Type.Optional(Type.String()),
        renderShell: Type.Optional(Type.String()),
        renderCall: Type.Optional(Type.Unknown()),
        renderResult: Type.Optional(Type.Unknown()),
      }),
    ),
    isPartial: Type.Boolean(),
    executionStarted: Type.Boolean(),
    expanded: Type.Boolean(),
    result: Type.Optional(
      Type.Object({
        isError: Type.Boolean(),
        durationMs: Type.Optional(Type.Number()),
        content: Type.Array(
          Type.Object({
            type: Type.String(),
            text: Type.Optional(Type.String()),
          }),
        ),
        details: Type.Optional(Type.Unknown()),
      }),
    ),
  }),
);

type Item = {call: Call} | {other: Component | Prose | {notice: Call}};

// A renderer extension may override a built-in without replacing the tool.
// Pi shares these render functions across definitions. No tool is run here.
const BASH = createBashToolDefinition(".");
const RENDERERS = [
  createReadToolDefinition("."),
  createEditToolDefinition("."),
  createWriteToolDefinition("."),
  createGrepToolDefinition("."),
  createFindToolDefinition("."),
  createLsToolDefinition("."),
];

function stockRenderer(
  card: ToolExecutionComponent,
  fields: ReturnType<typeof Card.Parse>,
) {
  const {toolName: name, toolDefinition: definition} = fields;
  if (!definition) return false;
  // Pi creates fresh shell closures. Compare both implementations from the
  // same host build. An override can return stock-looking Text and Container
  // while redacting arguments or output that we must not offer to copy.
  if (name === "bash") {
    const result: unknown = card["resultRendererComponent"];
    return (
      definition.name === name &&
      !definition.renderShell &&
      typeof definition.renderCall === "function" &&
      typeof definition.renderResult === "function" &&
      Function.prototype.toString.call(definition.renderCall) ===
        String(BASH.renderCall) &&
      Function.prototype.toString.call(definition.renderResult) ===
        String(BASH.renderResult) &&
      card["callRendererComponent"] instanceof Text &&
      (result === undefined || result instanceof Container)
    );
  }
  const stock = RENDERERS.find((tool) => tool.name === name);
  return (
    stock &&
    stock.renderCall === definition.renderCall &&
    stock.renderResult === definition.renderResult &&
    stock.renderShell === definition.renderShell
  );
}

// Reuse Pi's expanded result for syntax, truncation warnings and timers,
// without wrapping another native title and success box around it.
function detail(
  card: ToolExecutionComponent,
  width: number,
  expandedHere: WeakSet<Component>,
) {
  expand(card, expandedHere);
  const result: unknown = card["resultRendererComponent"];
  if (result instanceof Text || result instanceof Container) {
    const lines = result.render(width);
    return lines[0]?.trim() === "" ? lines.slice(1) : lines;
  }
  return [];
}

const Diff = Compile(Type.Object({diff: Type.String()}));
const Preview = Compile(
  Type.Object({preview: Type.Object({diff: Type.String()})}),
);

type Change = Pick<Call, "changes" | "note"> & Pick<Body, "detail">;
// Keep only the current rendering per card. Pi rebuilds the projection on
// every streaming frame, including edits far above the viewport.
const changes = new WeakMap<
  Component,
  {source: string; path: string; colors: Theme["colors"]; change: Change}
>();

function writtenLines(content: string) {
  if (content === "") return "empty file";
  const count = content.replace(/\n$/u, "").split("\n").length;
  return `${count} ${count === 1 ? "line" : "lines"}`;
}

function changeDetail(
  card: ToolExecutionComponent,
  path: string,
  source: string,
  theme: Theme,
) {
  const cached = changes.get(card);
  if (
    cached?.source === source &&
    cached.path === path &&
    cached.colors === theme.colors
  )
    return cached.change;
  const edit = card["toolName"] === "edit" ? parseEdit(source) : undefined;
  if (!edit && card["toolName"] === "edit") return;
  let columns = 0;
  let rendered: ReturnType<NonNullable<Body["detail"]>> = {rows: [], gutter: 0};
  const change: Change = {
    changes: edit,
    note: edit ? undefined : writtenLines(source),
    detail(width) {
      if (columns !== width) {
        rendered = edit
          ? renderEdit(edit.lines, path, width, theme)
          : renderWrite(source, path, width, theme);
        columns = width;
      }
      return rendered;
    },
  };
  changes.set(card, {source, path, colors: theme.colors, change});
  return change;
}

function changeSource(
  card: ToolExecutionComponent,
  part: Type.Static<typeof Tool>,
  fields: ReturnType<typeof Card.Parse>,
) {
  if (part.name === "write") {
    const {content} = part.arguments;
    return typeof content === "string" ? content : undefined;
  }
  const details = fields.result?.details;
  if (Diff.Check(details)) return details.diff;
  const call: unknown = card["callRendererComponent"];
  if (fields.isPartial && Preview.Check(call)) return call.preview.diff;
}

function callState(fields: ReturnType<typeof Card.Parse>) {
  if (fields.isPartial) return fields.executionStarted ? "running" : "queued";
  return fields.result?.isError ? "failed" : "done";
}

function callItem(
  part: Type.Static<typeof Tool>,
  sibling: Component | undefined,
  builtins: ReadonlySet<string>,
  theme: Theme,
): Item | undefined {
  if (!(sibling instanceof ToolExecutionComponent)) {
    return;
  }
  const fields: unknown = sibling;
  if (!Card.Check(fields)) {
    return;
  }
  if (fields.toolCallId !== part.id || fields.toolName !== part.name) {
    return;
  }
  if (fields.result?.content.some((block) => block.type !== "text")) {
    return {other: sibling};
  }
  return presentCall(part, sibling, fields, builtins.has(part.name), theme);
}

function presentCall(
  part: Type.Static<typeof Tool>,
  sibling: ToolExecutionComponent,
  fields: ReturnType<typeof Card.Parse>,
  builtin: boolean,
  theme: Theme,
): Item {
  const state = callState(fields);
  const durationMs = fields.result?.durationMs;
  const generic = (): Item => {
    const call = nativeCall(
      sibling,
      part.name,
      state,
      fields.toolDefinition?.label,
    );
    return call ? {call: {...call, durationMs}} : {other: sibling};
  };
  if (part.name === "codemode" && builtin) {
    const script = codemode(sibling, part.arguments.code, state, fields);
    if (script) return {call: script};
  }
  const label = describeCall(part.name, part.arguments);
  if (!label || !builtin || !stockRenderer(sibling, fields)) {
    return generic();
  }
  const header = {...label, card: sibling, durationMs, state} as const;
  const isChange = part.name === "edit" || part.name === "write";
  if (isChange && fields.result?.isError) {
    // Pi suppresses an Edit result that repeats the preview error. Both
    // stock renderers display the recorded error, never a completed change.
    const error = fields.result.content.map(blockText).join("\n");
    return {
      call: {
        ...header,
        actions: [],
        detail(width) {
          const text = new Text(theme.fg("error", error), 0, 0);
          return {rows: text.render(width), gutter: 0, source: error};
        },
      },
    };
  }
  const actions =
    !fields.isPartial && fields.result ? toolActions(part, fields.result) : [];
  const call: Call = {
    ...header,
    actions,
    detail(width, expandedHere) {
      const output = actions.find(
        (action) => action.label === "output" || action.label === "excerpt",
      );
      return {
        rows: detail(sibling, width, expandedHere),
        gutter: 0,
        source:
          part.name === "bash" ? output?.text.trim() : output?.text.trimEnd(),
      };
    },
  };
  if (isChange) {
    const source = changeSource(sibling, part, fields);
    if (source === undefined) {
      if (!fields.isPartial) return generic();
    } else {
      const change = changeDetail(sibling, label.target, source, theme);
      if (!change) return generic();
      return {call: {...call, ...change}};
    }
  }
  return {call};
}

function assistantContent(assistant: AssistantMessageComponent) {
  const fields: unknown = assistant;
  const body = assistant.children[0];
  if (
    !Assistant.Check(fields) ||
    !(body instanceof Container) ||
    assistant.children.length !== 1
  ) {
    return;
  }
  const {content, stopReason} = fields.lastMessage;
  const interrupted = stopReason === "aborted" || stopReason === "error";
  const hasCalls = content.some((part) => part.type === "toolCall");
  const visible = body.children.filter((child) => !(child instanceof Spacer));
  // Pi puts length warnings after partial content. Aborts and errors with
  // calls instead carry the interruption on the tool cards themselves.
  const trailing = stopReason === "length" || (interrupted && !hasCalls);
  const warning = trailing ? visible.pop() : undefined;
  if (trailing && !(warning instanceof Text)) return;
  const thinkingVisible = visible.some((child) => child instanceof MouseRegion);
  return {
    fields,
    visible,
    warning,
    thinkingVisible,
    progress: hasCalls || trailing,
    complete: stopReason === "stop" && !fields.isStreaming && !hasCalls,
  };
}

// Only Pi's already-visible regions may travel with folded work.
const thinkingRegions = new WeakSet<Component>();

function assistantItems(
  assistant: AssistantMessageComponent,
  siblings: readonly Component[],
  start: number,
  builtins: ReadonlySet<string>,
  theme: Theme,
) {
  const parts = assistantContent(assistant);
  if (!parts) return;
  const {fields, visible, warning, thinkingVisible, progress} = parts;
  const {content, stopReason} = fields.lastMessage;
  const items: Item[] = [];
  let cursor = 0;
  let inThinking = false;
  // Pi joins results by ID. Verify every card in content order before
  // consuming the batch. A mismatch leaves the entire sequence native.
  let next = start;
  const ids = new Set<string>();
  function appendTool(part: Type.Static<typeof Tool>) {
    if (ids.has(part.id)) return false;
    // Restoring queued input can insert a status before the next card.
    // Keep the pair as a native group boundary regardless of wording or
    // severity. Never search ahead for a matching card.
    const spacer = siblings[next];
    const text = siblings[next + 1];
    if (spacer instanceof Spacer && text instanceof Text) {
      items.push({other: spacer}, {other: text});
      next += 2;
    }
    const item = callItem(part, siblings[next++], builtins, theme);
    if (!item) return false;
    ids.add(part.id);
    if (
      stopReason === "aborted" &&
      "call" in item &&
      item.call.state === "failed"
    )
      item.call.state = "cancelled";
    items.push(item);
    return true;
  }

  let index = 0;
  let previous: Prose | undefined;
  for (const part of content) {
    // Pi emits at most one region per contiguous thinking run. Only reuse
    // those regions. A partial or ambiguous match stays entirely native.
    if (part.type === "thinking") {
      if (!inThinking && thinkingVisible) {
        const region = visible[cursor++];
        if (!(region instanceof MouseRegion)) return;
        const thinking = new Box(
          Math.max(0, PROGRESS_INDENT - fields.outputPad),
          0,
        );
        thinking.addChild(region);
        thinkingRegions.add(thinking);
        items.push({other: new Spacer(1)}, {other: thinking});
        previous = undefined;
      }
      inThinking = true;
      continue;
    }
    inThinking = false;
    if (part.type === "toolCall") {
      previous = undefined;
      if (!appendTool(part)) return;
    } else if (part.text.trim()) {
      const markdown = visible[cursor++];
      if (!(markdown instanceof Markdown)) return;
      const role = proseRole(part.textSignature, progress, fields.isStreaming);
      const first = previous?.role !== role;
      if (previous) previous.last = first;
      previous = {
        owner: assistant,
        part: index,
        markdown,
        role,
        padding: fields.outputPad,
        streaming: fields.isStreaming,
        completeReply: role === "reply" && parts.complete,
        first,
        last: true,
      };
      items.push({other: previous});
      index++;
    }
  }
  if (cursor !== visible.length) return;
  if (warning) items.push({other: new Spacer(1)}, {other: warning});
  return {items, consumed: next - start};
}

function isPanel(item: Item | undefined) {
  return (
    item &&
    "other" in item &&
    "role" in item.other &&
    item.other.role !== "progress"
  );
}

type Group = (
  | {other: Component | Prose}
  | {calls: Call[]; work?: Component}
) & {parent?: Component};

// Only fold a complete request → work → reply. Unclassified components,
// interruptions, steering and session boundaries must never disappear.
function exchanges(
  groups: Group[],
  state: ActivityState,
  all: boolean,
  reading?: Component,
) {
  const result: Group[] = [];
  let start = -1;
  for (const group of groups) {
    if ("other" in group && !("render" in group.other)) {
      const block = group.other;
      if (block.role === "user") start = result.length;
      else if (block.role !== "progress") {
        if (start >= 0 && block.completeReply)
          foldExchange(result, start, state, all, reading);
        start = -1;
      }
    }
    result.push(group);
  }
  return result;
}

function containsCard(group: Group, card: Component) {
  if ("calls" in group) return group.calls.some((call) => call.card === card);
  return !("render" in group.other) && group.other.owner === card;
}

function canFold(call: Call) {
  if (call.verb === "Notice") return !!call.checks;
  return call.state !== "queued" && call.state !== "running";
}

function foldExchange(
  groups: Group[],
  start: number,
  state: ActivityState,
  all: boolean,
  reading?: Component,
) {
  const request = groups[start];
  if (!request || !("other" in request) || "render" in request.other) return;
  const work = request.other.owner;
  const children = groups.slice(start + 1);
  const calls: Call[] = [];
  for (const child of children) {
    if ("other" in child) {
      if (
        "render" in child.other &&
        !(child.other instanceof Spacer) &&
        !thinkingRegions.has(child.other)
      )
        return;
      continue;
    }
    for (const call of child.calls) {
      if (!canFold(call)) return;
      calls.push(call);
    }
  }
  if (!calls.some((call) => call.verb !== "Notice")) return;
  if (!state.seenWork.has(work)) {
    state.seenWork.add(work);
    if (reading && children.some((child) => containsCard(child, reading)))
      state.openWork.add(work);
  }
  groups.length = start + 1;
  groups.push({work, calls});
  if (all || state.openWork.has(work)) {
    for (const child of children) groups.push({...child, parent: work});
  } else groups.push({other: new Spacer(1)});
}

function project(
  children: readonly Component[],
  builtins: ReadonlySet<string>,
  theme: Theme,
) {
  const items: Item[] = [];
  for (let index = 0; index < children.length; index++) {
    const child = children[index];
    if (!child) {
      throw new Error("Missing transcript component");
    }
    if (child instanceof AssistantMessageComponent) {
      const batch = assistantItems(child, children, index + 1, builtins, theme);
      if (!batch) {
        items.push({other: child});
        continue;
      }
      // Padded panels meet directly. Only work needs a gap before a reply.
      for (const item of batch.items) {
        if (isPanel(item) && items.length > 0 && !isPanel(items.at(-1))) {
          items.push({other: new Spacer(1)});
        }
        items.push(item);
      }
      index += batch.consumed;
      continue;
    }
    const fields: unknown = child;
    if (
      child instanceof UserMessageComponent &&
      User.Check(fields) &&
      child.children.length === 1 &&
      child.children[0] instanceof Markdown
    ) {
      // Pi inserts its own spacer before user messages.
      if (children[index - 1] instanceof Spacer && isPanel(items.at(-2))) {
        items.pop();
      }
      items.push({
        other: {
          owner: child,
          part: 0,
          markdown: child.children[0],
          role: "user",
          padding: fields.outputPad,
          streaming: false,
          first: true,
          last: true,
        },
      });
    } else {
      const entry = timelineEvent(child) ?? notice(child);
      items.push({other: entry ? {notice: entry} : child});
    }
  }
  return groupReports(items);
}

function groupReports(items: Item[]) {
  const groups: Group[] = [];
  for (const group of groupAdjacent(items)) {
    if ("calls" in group) {
      groups.push(group);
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

function assignParent(stops: Stop[], parent: Component) {
  for (const stop of stops) {
    if (stop.parent) continue;
    stop.parent = parent;
    stop.parentKind = "work";
  }
}

function renderChat(
  view: Container,
  groups: ReturnType<typeof project>,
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
    const meta: ActivityLayout = {headers: new Map(), spans: []};
    activities.set(index, meta);
    return activity(
      group.calls,
      state,
      all,
      theme,
      meta,
      focus?.kind === "message" ? undefined : focus,
      group.work,
    );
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
      }
    } else {
      const parent = group.calls[0]?.card;
      const meta = activities.get(index);
      if (parent && meta) {
        for (const span of meta.spans) spans.push({...span, at: top + span.at});
        if (group.work)
          stops.push({kind: "work", card: group.work, row: top + 1});
        else if (group.calls.length > 1 && group.calls[1]?.verb !== "Notice")
          stops.push({kind: "group", card: parent, row: top + 1});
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

type Host = {
  tui: TUI;
  theme: Theme;
  builtins: () => ReadonlySet<string>;
  expandAll: () => boolean;
  failed: () => void;
};

export function mount({tui, theme, builtins, expandAll, failed}: Host) {
  const document = tui.children[0];
  if (
    tui.mode !== "fullscreen" ||
    !(tui instanceof TuiAltScreen) ||
    !(document instanceof Container) ||
    document.children.length !== 3
  ) {
    return;
  }
  const chat = document.children[2];
  if (!(chat instanceof Container) || chat.constructor !== Container) {
    return;
  }
  const root: unknown = tui["layoutRoot"];
  const viewport = root instanceof Container ? root.children[0] : undefined;
  if (
    !(viewport instanceof ScrollView) ||
    viewport.children[0] !== document ||
    viewport.updateLayout !== ScrollView.prototype.updateLayout ||
    Object.hasOwn(viewport, "updateLayout")
  )
    return;
  let disposed = false;
  function fail() {
    if (disposed) return;
    queueMicrotask(failed);
    restore();
  }
  const state = new ActivityState();
  const dock = decorate(
    tui,
    viewport,
    (screen, width, selection) => {
      selectedMarkers(screen, width, viewport, nav.stops, selection);
      return nav.paint(screen, width, theme, selection !== undefined);
    },
    fail,
  );
  const nav = navigation(tui, viewport, state, expandAll, dock);
  let frame: ReturnType<typeof renderChat> | undefined;
  const update: ScrollView["updateLayout"] = (height, rows, request) => {
    const {scrollTop, isFollowingEnd, viewportHeight} = viewport;
    ScrollView.prototype.updateLayout.call(viewport, height, rows, request);
    try {
      // Chat is the final child, after the header and loaded resources.
      if (frame) {
        const prefix = height - frame.rows.length;
        for (const stop of frame.stops) stop.row += prefix;
        dock.update({...frame, top: prefix});
      }
      nav.layout(
        frame?.stops,
        height,
        scrollTop,
        isFollowingEnd,
        viewportHeight,
      );
      frame = undefined;
    } catch {
      fail();
    }
  };
  viewport.updateLayout = update;
  const clearHover = () => {
    if (!nav.clearPointer() && !state.hover) return;
    state.hover = undefined;
    tui.requestRender();
  };
  // Pi sends moves only to the layout beneath the pointer, with no leave
  // event. Observe unhandled moves over the editor and footer at the root.
  const leave = (event: TuiMouseEvent): undefined => {
    try {
      if (event.type === "move") clearHover();
      if (
        event.type === "press" &&
        event.button === "left" &&
        dock.inEditor(event.screenY)
      )
        nav.edit();
    } catch {
      fail();
    }
  };
  if (
    root instanceof Container &&
    root.handleMouse === Container.prototype.handleMouse &&
    !Object.hasOwn(root, "handleMouse")
  ) {
    root.handleMouse = leave;
  }
  const view = new Container();
  let current = chat;
  const releaseCards = () => {
    for (const child of chat.children) {
      if (state.expandedHere.delete(child) && !expandAll())
        restoreExpansion(child);
    }
  };
  // Pi routes keys straight to a focused child, even after a fold removes
  // it. Only return focus if that child still owns it, never from a prompt.
  const releaseFocus = (spans: SelectionFrame["spans"]) => {
    const focus = state.bodyFocus;
    if (
      !focus ||
      spans.some((span) => span.owner === focus.card && span.kind !== "header")
    )
      return;
    state.bodyFocus = undefined;
    if (tui.getFocusedComponent() !== focus.target) return;
    const editors = tui.children[4];
    const editor =
      editors instanceof Container ? editors.children[0] : undefined;
    if (editor instanceof CustomEditor) tui.setFocus(editor);
  };
  const restore = () => {
    if (disposed) return;
    disposed = true;
    frame = undefined;
    current = chat;
    if (viewport.updateLayout === update)
      Reflect.deleteProperty(viewport, "updateLayout");
    if (root instanceof Container && root.handleMouse === leave) {
      Reflect.deleteProperty(root, "handleMouse");
    }
    if (document.children[2] === wrapper) {
      document.children[2] = chat;
    }
    dock.restore();
    releaseFocus([]);
    releaseCards();
  };
  const wrapper: Component = {
    invalidate() {
      for (const child of chat.children) changes.delete(child);
      chat.invalidate();
    },
    handleMouse(event) {
      try {
        const pointer = nav.pointer(event);
        if (event.type === "click" && pointer?.handled) return pointer;
        const result = current.handleMouse(event);
        if (event.type === "move") {
          if (pointer?.render) tui.requestRender();
          if (!result && state.hover) {
            state.hover = undefined;
            tui.requestRender();
          }
          return result ?? pointer;
        }
        if (
          event.type === "wheel" ||
          event.type === "drag" ||
          (event.type === "click" && state.hover?.kind === "guide")
        )
          clearHover();
        return result;
      } catch {
        fail();
        return {handled: true};
      }
    },
    render(width) {
      if (disposed) return chat.render(width);
      try {
        dock.sync();
        if (tui.mode !== "fullscreen" || width < 18) {
          if (current === view) {
            state.hover = undefined;
            releaseFocus([]);
            releaseCards();
          }
          current = chat;
          const rows = chat.render(width);
          frame = {rows, stops: [], spans: [], width};
          return rows;
        }
        const all = expandAll();
        if (all) state.hover = undefined;
        const groups = project(chat.children, builtins(), theme);
        const visible = state.conversation
          ? exchanges(groups, state, all, nav.reading)
          : groups;
        frame = renderChat(view, visible, state, all, theme, width, nav.focus);
        releaseFocus(frame.spans);
        current = view;
        return frame.rows;
      } catch {
        fail();
        return chat.render(width);
      }
    },
  };
  document.children[2] = wrapper;
  return {
    conversation(enabled: boolean) {
      if (disposed || enabled === state.conversation) return;
      state.conversation = enabled;
      clearHover();
      tui.resetTextSelection();
      tui.requestRender();
    },
    input(data: string, alternate?: string) {
      if (disposed) return;
      try {
        return nav.input(data, alternate);
      } catch {
        // Do not let a failed inspection keystroke submit the user's draft.
        fail();
        return {consume: true};
      }
    },
    submitted() {
      if (disposed) return;
      try {
        nav.submitted();
      } catch {
        fail();
      }
    },
    restore,
  };
}
