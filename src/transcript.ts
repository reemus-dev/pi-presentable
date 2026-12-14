import {Type} from "typebox";
import {Compile} from "typebox/compile";
import {
  AssistantMessageComponent,
  type Theme,
  ToolExecutionComponent,
  UserMessageComponent,
} from "@earendil-works/pi-coding-agent";
import {
  type Component,
  Container,
  Markdown,
  MouseRegion,
  Spacer,
  Text,
  type TUI,
} from "@earendil-works/pi-tui";
import {describeCall, groupAdjacent, proseRole} from "./conversation.js";
import {activity, type Call, Folds, message} from "./presentation.js";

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
    isPartial: Type.Boolean(),
    executionStarted: Type.Boolean(),
    expanded: Type.Boolean(),
    result: Type.Optional(
      Type.Object({
        isError: Type.Boolean(),
        content: Type.Array(Type.Object({type: Type.String()})),
      }),
    ),
  }),
);

type Item = {call: Call} | {other: Component};

// The native Read renderer returns no output until Pi expands it. Reuse its
// result slot for highlighting and truncation warnings, not the surrounding box.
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
  if (card["toolName"] === "read" && result instanceof Text) {
    const lines = result.render(width);
    return lines[0]?.trim() === "" ? lines.slice(1) : lines;
  }
  return card.render(width);
}

function callItem(
  part: Type.Static<typeof Tool>,
  sibling: Component | undefined,
  builtins: ReadonlySet<string>,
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
  const label = builtins.has(part.name)
    ? describeCall(part.name, part.arguments)
    : undefined;
  if (!label || fields.result?.content.some((block) => block.type !== "text")) {
    return {other: sibling};
  }
  const pending = fields.executionStarted ? "running" : "queued";
  const settled = fields.result?.isError ? "failed" : "done";
  return {
    call: {
      ...label,
      card: sibling,
      state: fields.isPartial ? pending : settled,
      detail: (width, expandedHere) => detail(sibling, width, expandedHere),
    },
  };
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
      const item = callItem(part, siblings[start + ids.size], builtins);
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
  const folds = new Folds();
  const view = new Container();
  let current = chat;
  const releaseCards = () => {
    for (const child of chat.children) {
      if (
        folds.expandedHere.delete(child) &&
        child instanceof ToolExecutionComponent &&
        !expandAll()
      ) {
        child.setExpanded(false);
      }
    }
  };
  const restore = () => {
    current = chat;
    if (document.children[2] === wrapper) {
      document.children[2] = chat;
    }
    releaseCards();
  };
  const wrapper: Component = {
    invalidate() {
      chat.invalidate();
    },
    handleMouse(event) {
      return current.handleMouse(event);
    },
    render(width) {
      if (tui.mode !== "fullscreen" || width < 18) {
        if (current === view) {
          releaseCards();
        }
        current = chat;
        return chat.render(width);
      }
      try {
        const all = expandAll();
        const groups = project(chat.children, builtins(), theme);
        view.children = groups.map((group) =>
          "other" in group
            ? group.other
            : activity(group.calls, folds, all, theme),
        );
        const rows = view.render(width);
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
