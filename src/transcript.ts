import {Type} from "typebox";
import {Compile} from "typebox/compile";
import {
  AssistantMessageComponent,
  createEditToolDefinition,
  createFindToolDefinition,
  createGrepToolDefinition,
  createLsToolDefinition,
  createReadToolDefinition,
  createWriteToolDefinition,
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
  type TuiMouseEvent,
} from "@earendil-works/pi-tui";
import {parseEdit, renderEdit, renderWrite} from "./changes.js";
import {
  describeCall,
  groupAdjacent,
  proseRole,
  type Role,
} from "./conversation.js";
import {message} from "./messages.js";
import {activity, ActivityState, type Call} from "./presentation.js";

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

type Item = {call: Call} | {other: Component; role?: Role};

// A renderer extension may override a built-in without replacing the tool.
// Pi shares these render functions across definitions. No tool is run here.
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
  // Pi creates fresh shell closures. Require the full built-in definition
  // and its standard call and result slots, not just a renderer resolver.
  if (name === "bash") {
    const result: unknown = card["resultRendererComponent"];
    return (
      definition.name === name &&
      !definition.renderShell &&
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
  if (card["expanded"] !== true) {
    expandedHere.add(card);
    card.setExpanded(true);
  }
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

type Change = Pick<Call, "changes" | "detail">;
// Keep only the current rendering per card. Pi rebuilds the projection on
// every streaming frame, including edits far above the viewport.
const changes = new WeakMap<
  Component,
  {source: string; path: string; colors: Theme["colors"]; change: Change}
>();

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
  let rows: string[] = [];
  const change: Change = {
    changes: edit,
    detail(width) {
      if (columns !== width) {
        rows = edit
          ? renderEdit(edit.lines, path, width, theme)
          : renderWrite(source, path, width, theme);
        columns = width;
      }
      return rows;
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
  const label = describeCall(part.name, part.arguments);
  if (
    !label ||
    !builtins.has(part.name) ||
    !stockRenderer(sibling, fields) ||
    fields.result?.content.some((block) => block.type !== "text")
  ) {
    return {other: sibling};
  }
  const state = callState(fields);
  const call: Call = {
    ...label,
    card: sibling,
    state,
    detail: (width, expandedHere) => detail(sibling, width, expandedHere),
  };
  if (part.name === "edit" || part.name === "write") {
    if (fields.result?.isError) return {other: sibling};
    const source = changeSource(sibling, part, fields);
    if (source === undefined) {
      if (!fields.isPartial) return {other: sibling};
    } else {
      const change = changeDetail(sibling, label.target, source, theme);
      if (!change) return {other: sibling};
      return {call: {...call, ...change}};
    }
  }
  return {call};
}

function assistantItems(
  assistant: AssistantMessageComponent,
  siblings: readonly Component[],
  start: number,
  builtins: ReadonlySet<string>,
  theme: Theme,
) {
  const fields: unknown = assistant;
  const body = assistant.children[0];
  if (
    !Assistant.Check(fields) ||
    !(body instanceof Container) ||
    assistant.children.length !== 1
  ) {
    return;
  }
  const {content} = fields.lastMessage;
  const items: Item[] = [];
  // Pi decides which thinking runs are visible. Never recreate a hidden run.
  // Interleaved thinking can be ambiguous, so leave that whole message native.
  const first = content.findIndex((part) => part.type !== "thinking");
  if (
    first >= 0 &&
    content.slice(first).some((part) => part.type === "thinking")
  ) {
    return;
  }
  const prose: Markdown[] = [];
  for (const child of body.children) {
    if (child instanceof MouseRegion) {
      items.push({other: new Spacer(1)}, {other: child});
    } else if (child instanceof Markdown) {
      prose.push(child);
    } else if (!(child instanceof Spacer)) {
      return;
    }
  }
  // Both live and replay put the cards after the assistant. Pi has already
  // joined results by ID. Read the content order, verifying each adjacent card
  // before consuming it. A mismatch leaves the entire native sequence in place.
  const hasCalls = content.some((part) => part.type === "toolCall");
  const ids = new Set<string>();
  let index = 0;
  for (const part of content) {
    if (part.type === "toolCall") {
      const item = callItem(part, siblings[start + ids.size], builtins, theme);
      if (!item || ids.has(part.id)) {
        return;
      }
      ids.add(part.id);
      items.push(item);
    } else if (part.type === "text" && part.text.trim()) {
      const markdown = prose[index];
      if (!markdown) {
        return;
      }
      const role = proseRole(part.textSignature, hasCalls, fields.isStreaming);
      items.push({
        role,
        other: message(
          {
            markdown,
            role,
            padding: fields.outputPad,
            first: index === 0,
            last: index === prose.length - 1,
          },
          theme,
        ),
      });
      index++;
    }
  }
  if (index !== prose.length) {
    return;
  }
  return {items, consumed: ids.size};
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
      if (batch) {
        items.push(...batch.items);
        index += batch.consumed;
        continue;
      }
    }
    const fields: unknown = child;
    if (
      child instanceof UserMessageComponent &&
      User.Check(fields) &&
      child.children.length === 1 &&
      child.children[0] instanceof Markdown
    ) {
      // Both panels have their own padding. Pi's extra spacer would show
      // a stripe of terminal background between the reply and the next turn.
      const before = items.at(-2);
      if (
        children[index - 1] instanceof Spacer &&
        before &&
        "role" in before &&
        before.role === "reply"
      ) {
        items.pop();
      }
      items.push({
        other: message(
          {
            markdown: child.children[0],
            role: "user",
            padding: fields.outputPad,
            first: true,
            last: true,
          },
          theme,
        ),
      });
    } else {
      items.push({other: child});
    }
  }
  return groupAdjacent(items);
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
    !(document instanceof Container) ||
    document.children.length !== 3
  ) {
    return;
  }
  const chat = document.children[2];
  if (!(chat instanceof Container) || chat.constructor !== Container) {
    return;
  }
  const root = "layoutRoot" in tui ? tui.layoutRoot : undefined;
  const viewport = root instanceof Container ? root.children[0] : undefined;
  let clickedHeight: number | undefined;
  const state = new ActivityState();
  const clearHover = () => {
    if (!state.hover) return;
    state.hover = undefined;
    tui.requestRender();
  };
  // Pi sends moves only to the layout beneath the pointer, with no leave
  // event. Observe unhandled moves over the editor and footer at the root.
  const leave = (event: TuiMouseEvent): undefined => {
    if (event.type === "move") clearHover();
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
      if (
        state.expandedHere.delete(child) &&
        child instanceof ToolExecutionComponent &&
        !expandAll()
      ) {
        child.setExpanded(false);
      }
    }
  };
  const restore = () => {
    current = chat;
    if (root instanceof Container && root.handleMouse === leave) {
      Reflect.deleteProperty(root, "handleMouse");
    }
    if (document.children[2] === wrapper) {
      document.children[2] = chat;
    }
    releaseCards();
  };
  const wrapper: Component = {
    invalidate() {
      for (const child of chat.children) changes.delete(child);
      chat.invalidate();
    },
    handleMouse(event) {
      const result = current.handleMouse(event);
      if (
        (event.type === "move" && !result?.handled) ||
        event.type === "wheel" ||
        event.type === "drag" ||
        (event.type === "click" && state.hover?.kind === "guide")
      )
        clearHover();
      if (current === view && result?.handled && event.type === "click") {
        clickedHeight = event.height;
      }
      return result;
    },
    render(width) {
      if (tui.mode !== "fullscreen" || width < 18) {
        if (current === view) {
          state.hover = undefined;
          releaseCards();
        }
        current = chat;
        return chat.render(width);
      }
      try {
        const all = expandAll();
        if (all) state.hover = undefined;
        const groups = project(chat.children, builtins(), theme);
        view.children = groups.map((group) =>
          "other" in group
            ? group.other
            : activity(group.calls, state, all, theme),
        );
        const rows = view.render(width);
        // Let short expansions follow. Pin longer ones before Pi updates the
        // viewport so the beginning of the result stays under the pointer.
        if (
          clickedHeight !== undefined &&
          rows.length > clickedHeight + 2 &&
          viewport instanceof ScrollView &&
          viewport.isFollowingEnd &&
          rows.length > viewport.viewportHeight
        ) {
          viewport.scrollTo(viewport.scrollTop, {disableFollow: true});
        }
        clickedHeight = undefined;
        current = view;
        return rows;
      } catch {
        restore();
        queueMicrotask(failed);
        return chat.render(width);
      }
    },
  };
  document.children[2] = wrapper;
  return restore;
}
