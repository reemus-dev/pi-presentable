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
  type ExtensionUIContext,
  type Theme,
  ToolExecutionComponent,
  UserMessageComponent,
} from "@earendil-works/pi-coding-agent";
import {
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
import {describeCall, proseRole} from "./conversation.js";
import {blockText, outputText, toolActions} from "./copy.js";
import {timelineEvent} from "./events.js";
import {nativeAnchor, renderChat} from "./frame.js";
import {
  exchanges,
  type Group,
  groupReports,
  type Item,
  ThinkingBox,
} from "./history.js";
import type {Prose} from "./messages.js";
import {
  expand,
  nativeCall,
  notice,
  observedStart,
  restoreExpansion,
  stockOutcome,
} from "./native.js";
import {navigation} from "./navigation.js";
import {
  bookmark,
  keepReadingOpen,
  requestLabel,
  searchSession,
} from "./orientation.js";
import {outline} from "./outline.js";
import {
  ActivityState,
  type Body,
  type Call,
  paintHover,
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
      errorMessage: Type.Optional(Type.String()),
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
          Type.Object({
            type: Type.Literal("thinking"),
            thinking: Type.String(),
          }),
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

type StopReason = ReturnType<
  typeof Assistant.Parse
>["lastMessage"]["stopReason"];

function callState(fields: ReturnType<typeof Card.Parse>, stop: StopReason) {
  if (stop === "error") return "not run";
  if (stop === "aborted") return "cancelled";
  if (fields.isPartial) return fields.executionStarted ? "running" : "queued";
  if (!fields.result?.isError) return "done";
  // Pi and Node's abortable timers throw these exact messages. A later
  // aborted turn says nothing about other failures in this parallel batch.
  const [only] = fields.result.content;
  if (
    fields.result.content.length === 1 &&
    (only?.text === "Operation aborted" ||
      only?.text === "The operation was aborted")
  )
    return "cancelled";
  return "failed";
}

function callItem(
  part: Type.Static<typeof Tool>,
  sibling: Component | undefined,
  stop: StopReason,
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
  return presentCall(
    part,
    sibling,
    fields,
    callState(fields, stop),
    builtins.has(part.name),
    theme,
  );
}

function bashTail(
  name: string,
  state: Call["state"],
  fields: ReturnType<typeof Card.Parse>,
) {
  if (name !== "bash" || state !== "running") return;
  const output = fields.result?.content.at(-1);
  if (!output?.text) return;
  const text = blockText(output).trimEnd();
  const previous = text.lastIndexOf("\n", text.lastIndexOf("\n") - 1);
  return text.slice(previous + 1).split("\n");
}

function presentCall(
  part: Type.Static<typeof Tool>,
  sibling: ToolExecutionComponent,
  fields: ReturnType<typeof Card.Parse>,
  state: Call["state"],
  builtin: boolean,
  theme: Theme,
): Item {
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
  const error = fields.result?.isError
    ? fields.result.content.map(blockText).join("\n")
    : undefined;
  const header = {
    ...label,
    tail: bashTail(part.name, state, fields),
    ...stockOutcome(state, error, part.name === "bash", part.arguments.timeout),
    card: sibling,
    durationMs,
  };
  // Pi synthesizes the same provider error on every unexecuted card.
  if (state === "not run") return {call: {...header, actions: []}};
  const isChange = part.name === "edit" || part.name === "write";
  if (isChange && error !== undefined) {
    // Pi suppresses an Edit result that repeats the preview error. Both
    // stock renderers display the recorded error, never a completed change.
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

function assistantContent(assistant: AssistantMessageComponent, theme: Theme) {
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
  let warning = trailing ? visible.pop() : undefined;
  if (trailing && !(warning instanceof Text)) return;
  if (stopReason === "error" && hasCalls) {
    const reason =
      outputText(fields.lastMessage.errorMessage ?? "").trim() ||
      "Unknown error";
    warning = new Text(
      theme.fg("error", `Error: ${reason}`),
      fields.outputPad,
      0,
    );
  }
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

function assistantItems(
  assistant: AssistantMessageComponent,
  siblings: readonly Component[],
  start: number,
  builtins: ReadonlySet<string>,
  theme: Theme,
) {
  const parts = assistantContent(assistant, theme);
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
    const item = callItem(part, siblings[next++], stopReason, builtins, theme);
    if (!item) return false;
    ids.add(part.id);
    if ("call" in item) {
      item.call.owner = assistant;
      if (item.call.state === "running")
        item.call.startedAt = observedStart(item.call.card);
    }
    items.push(item);
    return true;
  }

  let index = 0;
  let previous: Prose | undefined;
  for (const part of content) {
    // Pi emits at most one region per contiguous thinking run. Only reuse
    // those regions. A partial or ambiguous match stays entirely native.
    if (part.type === "thinking") {
      if (!part.thinking.trim()) continue;
      if (!inThinking && thinkingVisible) {
        const region = visible[cursor++];
        if (!(region instanceof MouseRegion)) return;
        const thinking = new ThinkingBox(fields.outputPad);
        thinking.addChild(region);
        items.push({other: new Spacer(1)}, {other: thinking});
        previous = undefined;
      }
      inThinking = true;
      continue;
    }
    inThinking = false;
    if (part.type === "toolCall") {
      previous = undefined;
      if (!appendTool(part)) {
        // A live error can end the message before Pi creates every card.
        // Leave unmatched siblings native without losing the provider warning.
        if (stopReason !== "error" || !warning) return;
        return {
          items: [{other: assistant}, {other: new Spacer(1)}, {other: warning}],
          consumed: 0,
        };
      }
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

type Batch = NonNullable<ReturnType<typeof assistantItems>>;

// Pi replaces the content container's children on updates (including hidden
// thinking changes), and the tool result on updateResult. Never cache an
// in-flight card, a custom renderer, or a batch with an ambiguous boundary.
function settledBatch(
  assistant: AssistantMessageComponent,
  batch: Batch,
  theme: Theme,
) {
  const body = assistant.children[0];
  const message: unknown = assistant["lastMessage"];
  if (
    !(body instanceof Container) ||
    assistant["isStreaming"] !== false ||
    message === undefined
  )
    return;
  const children = body.children;
  const colors = theme.colors;
  const cards: {
    card: ToolExecutionComponent;
    result: unknown;
    definition: unknown;
    name: string;
  }[] = [];
  for (const item of batch.items) {
    if (!("call" in item)) continue;
    const {card} = item.call;
    if (
      !(card instanceof ToolExecutionComponent) ||
      "view" in item.call ||
      item.call.children ||
      card["isPartial"] !== false ||
      card["result"] === undefined
    )
      return;
    const name: unknown = card["toolName"];
    if (typeof name !== "string") return;
    cards.push({
      name,
      card,
      result: card["result"],
      definition: card["toolDefinition"],
    });
  }
  if (cards.length !== batch.consumed) return;
  return (
    siblings: readonly Component[],
    start: number,
    builtins: ReadonlySet<string>,
    current: Theme,
  ) => {
    if (
      current.colors !== colors ||
      assistant["lastMessage"] !== message ||
      assistant["isStreaming"] !== false ||
      assistant.children[0] !== body ||
      body.children !== children
    )
      return;
    for (let i = 0; i < cards.length; i++) {
      const saved = cards[i];
      if (!saved) return;
      const {card, result, definition} = saved;
      if (
        siblings[start + i] !== card ||
        card["result"] !== result ||
        card["isPartial"] !== false ||
        card["toolDefinition"] !== definition ||
        card["toolName"] !== saved.name ||
        !builtins.has(saved.name)
      )
        return;
    }
    return batch;
  };
}

const settled = new WeakMap<
  AssistantMessageComponent,
  NonNullable<ReturnType<typeof settledBatch>>
>();

function isPanel(item: Item | undefined) {
  return (
    item &&
    "other" in item &&
    "role" in item.other &&
    item.other.role !== "progress"
  );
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
      let batch = settled.get(child)?.(children, index + 1, builtins, theme);
      if (!batch) {
        batch = assistantItems(child, children, index + 1, builtins, theme);
        const reuse = batch && settledBatch(child, batch, theme);
        if (reuse) settled.set(child, reuse);
        else settled.delete(child);
      }
      if (!batch) {
        items.push({other: child});
        continue;
      }
      // Keep Pi's spacer between exchanges, not between a folded Work row and its reply.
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

// Preserve useful local frames, never arbitrary tool errors, paths or payloads.
function diagnostic(error: unknown) {
  const kind = error instanceof TypeError ? "TypeError" : "render error";
  const trace =
    error instanceof Error ? error.stack?.split("\n").slice(1) : undefined;
  const frames = trace?.flatMap((line) => {
    const source = /[/\\]src[/\\]([a-z-]+\.ts:\d+:\d+)/u.exec(line)?.[1];
    return source ? [source] : [];
  });
  return [kind, ...(frames ?? []).slice(0, 5)].join(" ← ");
}

type Host = {
  tui: TUI;
  theme: Theme;
  builtins: () => ReadonlySet<string>;
  expandAll: () => boolean;
  failed: (reason: string) => void;
  settle?: boolean;
};

function inspectHost(tui: TUI) {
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
  return {document, chat, viewport, root};
}

export function mount({
  tui,
  theme,
  builtins,
  expandAll,
  failed,
  settle = true,
}: Host) {
  const host = inspectHost(tui);
  if (!host || !(tui instanceof TuiAltScreen)) return;
  const {document, chat, viewport, root} = host;
  let initial = nativeAnchor(document, chat, viewport);
  let disposed = false;
  function fail(error: unknown) {
    if (disposed) return;
    queueMicrotask(() => failed(diagnostic(error)));
    restore();
  }
  const state = new ActivityState();
  state.conversation = settle;
  let groups: Group[] = [];
  let rendered:
    | {rows: readonly string[]; top: number; width: number}
    | undefined;
  const search = searchSession(tui, state);
  const away = bookmark(
    viewport,
    () => nav.stops,
    () => tui["requestViewRender"](),
  );
  const dock = decorate(
    tui,
    viewport,
    (screen, width, selection) => {
      selectedMarkers(screen, width, viewport, nav.stops, selection);
      const decorateView = selection === undefined && !tui.hasOverlay();
      if (decorateView)
        paintHover(screen, theme, state, nav.stops, viewport, width);
      const marker = decorateView ? away.paint(screen, theme, width) : "";
      const introduction =
        !state.discovered && groups.some((group) => "calls" in group)
          ? " F4 inspect  ·  /presentable outline"
          : "";
      const hint = marker || introduction;
      return nav.paint(screen, width, theme, selection !== undefined, hint);
    },
    fail,
    (incoming) => away.focus(incoming),
  );
  const nav = navigation(tui, viewport, state, expandAll, dock);
  const picker = outline(viewport, state, nav);
  let frame: ReturnType<typeof renderChat> | undefined;
  const update: ScrollView["updateLayout"] = (height, rows, request) => {
    const {scrollTop, isFollowingEnd, viewportHeight} = viewport;
    ScrollView.prototype.updateLayout.call(viewport, height, rows, request);
    try {
      // Chat is the final child, after the header and loaded resources.
      if (frame) {
        const prefix = height - frame.rows.length;
        for (const stop of frame.stops) stop.row += prefix;
        rendered = {rows: frame.rows, top: prefix, width: frame.width};
        dock.update({...frame, top: prefix});
      }
      nav.layout(
        frame?.stops,
        height,
        scrollTop,
        isFollowingEnd,
        viewportHeight,
      );
      if (frame && initial) {
        const anchor = initial;
        initial = undefined;
        const stop = nav.stops.find((item) => item.card === anchor.card);
        if (stop)
          viewport.scrollTo(stop.row - Math.max(0, anchor.row - scrollTop));
      }
      picker.layout();
      frame = undefined;
    } catch (error) {
      fail(error);
    }
  };
  viewport.updateLayout = update;
  const clearHover = () => {
    if (!nav.clearPointer() && !state.hover) return;
    state.hover = undefined;
    tui["requestViewRender"]();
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
    } catch (error) {
      fail(error);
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
      for (const child of chat.children) {
        changes.delete(child);
        if (child instanceof AssistantMessageComponent) settled.delete(child);
      }
      chat.invalidate();
    },
    handleMouse(event) {
      try {
        const pointer = nav.pointer(event);
        if (event.type === "release" && pointer?.handled) return pointer;
        const before = state.hover;
        const result = current.handleMouse(event);
        if (event.type === "move") {
          if (!result) state.hover = undefined;
          if (state.hover !== before) tui["requestViewRender"]();
          return result ?? pointer;
        }
        if (
          event.type === "wheel" ||
          event.type === "drag" ||
          (event.type === "click" && state.hover?.kind === "guide")
        )
          clearHover();
        return result;
      } catch (error) {
        fail(error);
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
        const all = search(nav.stops) || expandAll();
        if (all) state.hover = undefined;
        groups = project(chat.children, builtins(), theme);
        const visible = exchanges(
          groups,
          width,
          state,
          all,
          initial?.card ?? nav.reading,
        );
        frame = renderChat(view, visible, state, all, theme, width, nav.focus);
        releaseFocus(frame.spans);
        current = view;
        return frame.rows;
      } catch (error) {
        fail(error);
        return chat.render(width);
      }
    },
  };
  document.children[2] = wrapper;
  return {
    get mode() {
      if (disposed || tui.mode !== "fullscreen") return "native";
      return state.conversation ? "conversation" : "activity";
    },
    outline(ui: ExtensionUIContext) {
      clearHover();
      return picker.show(ui, groups, (card) =>
        requestLabel(
          rendered,
          nav.stops.find(
            (item) => item.kind === "message" && item.card === card,
          ),
        ),
      );
    },
    prompt(active: boolean) {
      if (disposed) return;
      state.prompt = active;
      tui.requestRender();
    },
    conversation(enabled: boolean) {
      if (disposed || enabled === state.conversation) return;
      if (enabled) keepReadingOpen(nav.stops, nav.anchor, state);
      state.conversation = enabled;
      clearHover();
      tui.resetTextSelection();
      tui.requestRender();
    },
    input(data: string, alternate?: string) {
      if (disposed) return;
      try {
        return nav.input(data, alternate);
      } catch (error) {
        // Do not let a failed inspection keystroke submit the user's draft.
        fail(error);
        return {consume: true};
      }
    },
    submitted() {
      if (disposed) return;
      try {
        away.clear();
        state.discovered ||= groups.some((group) => "calls" in group);
        nav.submitted();
      } catch (error) {
        fail(error);
      }
    },
    disable() {
      const top = viewport.scrollTop;
      const item = nav.anchor;
      const stop = item && chat.children.includes(item.card) ? item : undefined;
      restore();
      if (!stop) return;
      tui.renderNow();
      const anchor = nativeAnchor(document, chat, viewport, stop.card);
      if (anchor) viewport.scrollTo(anchor.row - Math.max(0, stop.row - top));
    },
    restore,
  };
}
