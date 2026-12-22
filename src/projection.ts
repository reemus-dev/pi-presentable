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
import {type Call, observedStart, type ResultImages} from "./activity.js";
import type {ToolContext, ToolPresentation} from "./api.js";
import {proseRole} from "./conversation.js";
import {outputText} from "./copy.js";
import {timelineEvent} from "./events.js";
import {type Item, ThinkingBox} from "./history.js";
import type {Prose} from "./messages.js";
import {invalidateNotice, nativeCall, notice, validImages} from "./native.js";
import type {Registry} from "./registry.js";
import {liveDiff, stockRenderer} from "./stock.js";
import {presentedCall} from "./tool.js";

// ─── Pi's private fields ───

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
    argsComplete: Type.Optional(Type.Boolean()),
    cwd: Type.Optional(Type.String()),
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
type ToolPart = Type.Static<typeof Tool>;

type StopReason = ReturnType<
  typeof Assistant.Parse
>["lastMessage"]["stopReason"];

// ─── Calls ───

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
  ) {
    return "cancelled";
  }

  return "failed";
}

type Tools = {builtins: ReadonlySet<string>; registry: Registry; cwd: string};

// One live sibling prevents reuse of a whole batch. Retain static rows (and
// their lazily formatted diffs) independently while those siblings update.
type Presentation = {
  inputs: readonly unknown[];
  description?: ToolPresentation;
  call?: Call;
};
const presented = new WeakMap<Component, Presentation>();

function present(
  card: ToolExecutionComponent,
  fields: CardFields,
  input: ToolContext,
  registry: Registry,
  theme: Theme,
  images?: ResultImages,
): Item | undefined {
  const definition = fields.toolDefinition;
  const inputs = [
    registry,
    theme.colors,
    definition,
    definition?.renderCall,
    definition?.renderResult,
    definition?.renderShell,
    input.name,
    input.args,
    input.argsComplete,
    input.isPartial,
    input.native.label,
    input.state,
    input.result,
    input.cwd,
    input.native.isStock,
    input.native.liveDiff,
  ];
  const prior = presented.get(card);
  let current: Presentation;
  if (prior && inputs.every((value, index) => value === prior.inputs[index])) {
    current = prior;
  } else {
    // Pi replaces argument and result snapshots on updates. Remember declines
    // too, so broken candidates don't run again on unrelated frames.
    current = {inputs, description: registry.resolve(input, theme)};
    presented.set(card, current);
  }
  if (!current.description) return;
  if (current.call) return {call: current.call};
  const call = presentedCall(
    card,
    fields,
    input,
    current.description,
    theme,
    images,
  );
  if (!call) return {component: card};
  if (!("view" in call)) current.call = call;
  return {call};
}

function toolItem(
  part: ToolPart,
  card: ToolExecutionComponent,
  fields: CardFields,
  stop: StopReason,
  {registry, builtins, cwd}: Tools,
  theme: Theme,
  images?: ResultImages,
): Item {
  const state = callState(fields, stop);
  if (registry.has(part.name)) {
    const isStock = builtins.has(part.name) && stockRenderer(card, fields);
    // Pi calls setArgsComplete on live cards only. Restored results also
    // establish completeness, except synthetic errors on interrupted calls.
    const input: ToolContext = {
      name: part.name,
      args: part.arguments,
      argsComplete:
        stop !== "error" &&
        stop !== "aborted" &&
        stop !== "length" &&
        (fields.argsComplete === true ||
          fields.executionStarted ||
          !fields.isPartial),
      cwd: fields.cwd ?? cwd,
      state,
      isPartial: fields.isPartial,
      result: fields.result,
      native: {
        label: fields.toolDefinition?.label,
        isStock,
        liveDiff: isStock ? liveDiff(card, fields) : undefined,
      },
    };
    const item = present(card, fields, input, registry, theme, images);
    if (item) return item;
  }

  const call = nativeCall(
    card,
    part.name,
    state,
    fields.toolDefinition,
    images,
  );
  return call
    ? {call: {...call, durationMs: fields.result?.durationMs}}
    : {component: card};
}

function callItem(
  part: ToolPart,
  sibling: Component | undefined,
  stop: StopReason,
  tools: Tools,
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

  let images;
  const {result} = fields;
  if (result?.content.some((block) => block.type !== "text")) {
    const {content} = result;
    if (fields.isPartial || !ImageResult.Check(content)) {
      return {component: sibling};
    }
    images = {
      card: sibling,
      blocks: content.filter((block) => block.type === "image"),
      nativeFallback: fields.toolDefinition?.renderResult === undefined,
    };
    if (!validImages(images)) return {component: sibling};
  }

  return toolItem(part, sibling, fields, stop, tools, theme, images);
}

// ─── Messages ───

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
  tools: Tools,
  theme: Theme,
) {
  const parts = assistantContent(assistant, theme);
  if (!parts) return;

  const {fields, visible, warning, thinkingVisible, progress} = parts;
  const {content, stopReason} = fields.lastMessage;
  const items: Item[] = [];
  let cursor = 0;
  let inThinking = false;

  // Pi joins results by ID. Every card is checked in content order before the
  // batch is used, and a mismatch leaves the whole sequence native.
  let next = start;
  const ids = new Set<string>();

  function appendTool(part: ToolPart) {
    if (ids.has(part.id)) return false;

    // Restoring queued input can insert a status before the next card. Keep the
    // pair as a native group boundary, whatever it says, and check only the
    // card right after it.
    const spacer = siblings[next];
    const text = siblings[next + 1];
    if (spacer instanceof Spacer && text instanceof Text) {
      items.push({component: spacer}, {component: text});
      next += 2;
    }

    const item = callItem(part, siblings[next++], stopReason, tools, theme);
    if (!item) return false;

    ids.add(part.id);
    if ("call" in item && item.call.state === "running") {
      item.call.startedAt = observedStart(item.call.card);
    }
    items.push(item);
    return true;
  }

  let index = 0;
  let previous: Prose | undefined;
  for (const part of content) {
    // Pi emits at most one region per contiguous thinking run, so only those
    // regions are reused. A partial or ambiguous match leaves the message
    // native.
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
        cwd: tools.cwd,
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

// ─── Settled messages ───

type Batch = NonNullable<ReturnType<typeof assistantItems>>;

function sameRenderer(card: ToolExecutionComponent) {
  const definition: unknown = card["toolDefinition"];
  if (typeof definition !== "object" || definition === null) {
    return () => card["toolDefinition"] === definition;
  }
  const call: unknown = Reflect.get(definition, "renderCall");
  const result: unknown = Reflect.get(definition, "renderResult");
  const shell: unknown = Reflect.get(definition, "renderShell");
  return () =>
    card["toolDefinition"] === definition &&
    Reflect.get(definition, "renderCall") === call &&
    Reflect.get(definition, "renderResult") === result &&
    Reflect.get(definition, "renderShell") === shell;
}

/**
 * Returns a function that reuses `batch` while everything it was built from is
 * unchanged, or nothing if the batch isn't settled.
 *
 * Pi replaces the content container's children on updates, including hidden
 * thinking changes, and replaces the tool result in `updateResult`, so
 * comparing identities is enough. In-flight cards, native views and batches
 * with unmatched cards aren't reused.
 */
function settledBatch(
  assistant: AssistantMessageComponent,
  batch: Batch,
  tools: Tools,
  theme: Theme,
) {
  const body = assistant.children[0];
  const message: unknown = assistant["lastMessage"];
  if (
    !(body instanceof Container) ||
    assistant["isStreaming"] !== false ||
    message === undefined
  ) {
    return;
  }

  const children = body.children;
  const colors = theme.colors;
  const installed = tools.registry;
  const cards: {
    card: ToolExecutionComponent;
    result: unknown;
    sameRenderer: () => boolean;
    builtin: boolean;
    name: string;
  }[] = [];

  for (const item of batch.items) {
    if (!("call" in item)) continue;
    const {card} = item.call;
    if (
      !(card instanceof ToolExecutionComponent) ||
      "view" in item.call ||
      item.call.images ||
      card["isPartial"] !== false ||
      card["result"] === undefined
    ) {
      return;
    }

    const name: unknown = card["toolName"];
    if (typeof name !== "string") return;
    cards.push({
      name,
      card,
      result: card["result"],
      sameRenderer: sameRenderer(card),
      builtin: tools.builtins.has(name),
    });
  }

  if (cards.length !== batch.consumed) return;
  return (
    siblings: readonly Component[],
    start: number,
    {builtins, registry}: Tools,
    current: Theme,
  ) => {
    if (
      registry !== installed ||
      current.colors !== colors ||
      assistant["lastMessage"] !== message ||
      assistant["isStreaming"] !== false ||
      assistant.children[0] !== body ||
      body.children !== children
    ) {
      return;
    }

    for (let i = 0; i < cards.length; i++) {
      const saved = cards[i];
      if (!saved) return;
      const {card, result} = saved;
      if (
        siblings[start + i] !== card ||
        card["result"] !== result ||
        card["isPartial"] !== false ||
        !saved.sameRenderer() ||
        card["toolName"] !== saved.name ||
        builtins.has(saved.name) !== saved.builtin
      ) {
        return;
      }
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
    presented.delete(child);
    invalidateNotice(child);
    if (child instanceof AssistantMessageComponent) settled.delete(child);
  }
}

// ─── Transcript ───

function panel(item: Item) {
  return "prose" in item && item.prose.role !== "progress";
}

function needsSpacer(prior: Item) {
  if (
    "component" in prior &&
    prior.component instanceof SkillInvocationMessageComponent
  ) {
    return false;
  }
  return !panel(prior);
}

export function project(
  children: readonly Component[],
  tools: Tools,
  theme: Theme,
): Item[] {
  const items: Item[] = [];

  for (let index = 0; index < children.length; index++) {
    const child = children[index];
    if (!child) {
      throw new Error("Missing transcript component");
    }

    if (child instanceof AssistantMessageComponent) {
      let batch = settled.get(child)?.(children, index + 1, tools, theme);
      if (!batch) {
        batch = assistantItems(child, children, index + 1, tools, theme);
        const reuse = batch && settledBatch(child, batch, tools, theme);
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
          cwd: tools.cwd,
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
      const entry =
        timelineEvent(child, tools.cwd) ??
        notice(child, tools.registry, theme, tools.cwd);
      items.push(entry ? {notice: entry} : {component: child});
    }
  }

  return items;
}
