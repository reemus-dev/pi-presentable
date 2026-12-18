import {Type} from "typebox";
import {Compile} from "typebox/compile";
import {
  AssistantMessageComponent,
  SkillInvocationMessageComponent,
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
} from "@earendil-works/pi-tui";
import {observedStart} from "./activity.js";
import {proseRole} from "./conversation.js";
import {outputText} from "./copy.js";
import {timelineEvent} from "./events.js";
import {type Item, ThinkingBox} from "./history.js";
import type {ImageRecords} from "./image-records.js";
import type {Prose} from "./messages.js";
import {nativeCall, notice, validImages} from "./native.js";
import {changeCache, stockCall} from "./stock.js";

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
const ImageResult = Compile(
  Type.Array(
    Type.Union([
      Type.Object({type: Type.Literal("text"), text: Type.String()}),
      Type.Object({
        type: Type.Literal("image"),
        mimeType: Type.String({minLength: 1}),
        data: Type.String(),
      }),
    ]),
  ),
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

export type CardFields = ReturnType<typeof Card.Parse>;
export type ToolPart = Type.Static<typeof Tool>;
type StopReason = ReturnType<
  typeof Assistant.Parse
>["lastMessage"]["stopReason"];

function callState(fields: CardFields, stop: StopReason) {
  if (stop === "error") return "not run";
  if (stop === "aborted") return "cancelled";
  if (fields.isPartial) return fields.executionStarted ? "running" : "queued";
  if (!fields.result?.isError) return "done";
  // Pi and Node's abortable timers throw these exact messages. A later
  // aborted turn says nothing about other failures in this parallel batch.
  const [only] = fields.result.content;
  if (
    fields.result.content.length === 1 &&
    only?.type === "text" &&
    (only.text === "Operation aborted" ||
      only.text === "The operation was aborted")
  )
    return "cancelled";
  return "failed";
}

function callItem(
  part: ToolPart,
  sibling: Component | undefined,
  stop: StopReason,
  builtins: ReadonlySet<string>,
  theme: Theme,
  records: ImageRecords,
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
  let images;
  const {result} = fields;
  if (result?.content.some((block) => block.type !== "text")) {
    const {content, isError, details} = result;
    if (fields.isPartial || !ImageResult.Check(content))
      return {component: sibling};
    const status = records.resultStatus(part, content, isError, details);
    if (
      status === "conflict" ||
      (status === "pending" && !fields.executionStarted)
    )
      return {component: sibling};
    images = {
      card: sibling,
      status,
      blocks: content.filter((block) => block.type === "image"),
      nativeFallback: fields.toolDefinition?.renderResult === undefined,
    };
    if (!validImages(images)) return {component: sibling};
  }
  const state = callState(fields, stop);
  if (builtins.has(part.name)) {
    const call = stockCall(part, sibling, fields, state, theme, images);
    if (call) return {call};
  }
  const call = nativeCall(
    sibling,
    part.name,
    state,
    fields.toolDefinition,
    images,
  );
  return call
    ? {call: {...call, durationMs: fields.result?.durationMs}}
    : {component: sibling};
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
  records: ImageRecords,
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
  function appendTool(part: ToolPart) {
    if (ids.has(part.id)) return false;
    // Restoring queued input can insert a status before the next card.
    // Keep the pair as a native group boundary regardless of wording or
    // severity. Never search ahead for a matching card.
    const spacer = siblings[next];
    const text = siblings[next + 1];
    if (spacer instanceof Spacer && text instanceof Text) {
      items.push({component: spacer}, {component: text});
      next += 2;
    }
    const item = callItem(
      part,
      siblings[next++],
      stopReason,
      builtins,
      theme,
      records,
    );
    if (!item) return false;
    ids.add(part.id);
    if ("call" in item && item.call.state === "running")
      item.call.startedAt = observedStart(item.call.card);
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
        items.push({component: new Spacer(1)}, {component: thinking});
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
          items: [
            {component: assistant},
            {component: new Spacer(1)},
            {component: warning},
          ],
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
      items.push({prose: previous});
      index++;
    }
  }
  if (cursor !== visible.length) return;
  if (warning) items.push({component: new Spacer(1)}, {component: warning});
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
      item.call.images ||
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

export function invalidateProjection(children: readonly Component[]) {
  for (const child of children) {
    changeCache.delete(child);
    if (child instanceof AssistantMessageComponent) settled.delete(child);
  }
}

function panel(item: Item) {
  return "prose" in item && item.prose.role !== "progress";
}

function needsSpacer(prior: Item) {
  if (
    "component" in prior &&
    prior.component instanceof SkillInvocationMessageComponent
  )
    return false;
  return !panel(prior);
}

export function project(
  children: readonly Component[],
  builtins: ReadonlySet<string>,
  theme: Theme,
  records: ImageRecords,
): Item[] {
  const items: Item[] = [];
  for (let index = 0; index < children.length; index++) {
    const child = children[index];
    if (!child) {
      throw new Error("Missing transcript component");
    }
    if (child instanceof AssistantMessageComponent) {
      let batch = settled.get(child)?.(children, index + 1, builtins, theme);
      if (!batch) {
        batch = assistantItems(
          child,
          children,
          index + 1,
          builtins,
          theme,
          records,
        );
        const reuse = batch && settledBatch(child, batch, theme);
        if (reuse) settled.set(child, reuse);
        else settled.delete(child);
      }
      if (!batch) {
        items.push({component: child});
        continue;
      }
      // A reply follows its request directly but needs a gap after activity.
      // Keep the gap a separate item so it folds with Work.
      for (const item of batch.items) {
        const prior = items.at(-1);
        if (panel(item) && prior && needsSpacer(prior)) {
          items.push({component: new Spacer(1)});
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
        prose: {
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
      items.push(entry ? {notice: entry} : {component: child});
    }
  }
  return items;
}
