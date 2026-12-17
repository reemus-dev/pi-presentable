import {isDeepStrictEqual} from "node:util";
import type {
  ImageContent,
  TextContent,
  ToolResultMessage,
  UserMessage,
} from "@earendil-works/pi-ai";
import {
  type ExtensionContext,
  parseSkillBlock,
  SkillInvocationMessageComponent,
  UserMessageComponent,
} from "@earendil-works/pi-coding-agent";
import {type Component, type Container, Spacer} from "@earendil-works/pi-tui";

export type ImageRecords = {
  request(card: Component): readonly ImageContent[] | undefined;
  matchesResult(
    id: string,
    name: string,
    content: readonly (TextContent | ImageContent)[],
    isError: boolean,
    details: unknown,
  ): boolean;
};

function imageWarning(details: unknown) {
  if (
    typeof details === "object" &&
    details !== null &&
    "imageUnsupportedByModel" in details
  )
    return details.imageUnsupportedByModel;
}

function hasImages({content}: UserMessage) {
  return (
    Array.isArray(content) && content.some((part) => part?.type === "image")
  );
}

function requestText({content}: UserMessage) {
  return typeof content === "string"
    ? content
    : content
        .filter((part) => part.type === "text")
        .map((part) => part.text)
        .join("");
}

type Insertion = {
  chat: Container;
  offset: number;
  previous: Component | undefined;
  message: UserMessage;
  text: string;
};

// Pi 1.10 inserts a leading spacer except at the start of chat, then either
// one card or a skill followed by a spacer and its separate request.
function insertedCard({chat, offset: start, previous, text}: Insertion) {
  const {children} = chat;
  let offset = start;
  if (!text || children[offset - 1] !== previous) return;
  if (offset && !(children[offset++] instanceof Spacer)) return;
  const skill = parseSkillBlock(text);
  if (skill) {
    const card = children[offset++];
    if (
      !(card instanceof SkillInvocationMessageComponent) ||
      card["messageId"] !== undefined ||
      !isDeepStrictEqual(card["skillBlock"], skill)
    )
      return;
    if (!skill.userMessage)
      return offset === children.length ? card : undefined;
    if (!(children[offset++] instanceof Spacer)) return;
  }
  const card = children[offset++];
  if (
    offset === children.length &&
    card instanceof UserMessageComponent &&
    card["messageId"] === undefined &&
    card["text"] === (skill?.userMessage ?? text)
  )
    return card;
}

export function imageRecords(session: ExtensionContext["sessionManager"]) {
  let pending: Insertion | undefined;
  const live = new WeakMap<Component, {message: UserMessage; text: string}>();
  const requests = new Map<UserMessage, ImageContent[]>();
  const results = new Map<string, ToolResultMessage | undefined>();
  let leaf: string | null | undefined;

  // Persistence follows message_end. Index the active context only once per
  // leaf, including when navigating back to another branch or compacting.
  function refresh() {
    const current = session.getLeafId();
    if (leaf === current) return;
    requests.clear();
    results.clear();
    for (const entry of session.buildContextEntries()) {
      if (entry.type !== "message") continue;
      const {message} = entry;
      if (message.role === "user" && Array.isArray(message.content)) {
        const images = message.content.filter((part) => part?.type === "image");
        if (
          images.length > 0 &&
          images.every(
            (part) =>
              typeof part.data === "string" &&
              typeof part.mimeType === "string",
          )
        )
          requests.set(message, images);
      }
      if (message.role === "toolResult") {
        const id = message.toolCallId;
        results.set(id, results.has(id) ? undefined : message);
      }
    }
    leaf = current;
  }

  function request(card: Component) {
    const source = live.get(card);
    if (source) {
      if (!hasImages(source.message)) return;
      refresh();
      const images = requests.get(source.message);
      if (images && requestText(source.message) === source.text) return images;
      return;
    }
    if (!("messageId" in card) || typeof card.messageId !== "string") return;
    const entry = session.getEntry(card.messageId);
    if (
      entry?.type !== "message" ||
      entry.message.role !== "user" ||
      !hasImages(entry.message)
    )
      return;
    refresh();
    const images = requests.get(entry.message);
    if (!images) return;
    const text = requestText(entry.message);
    if (!text) return;
    const skill = parseSkillBlock(text);
    if (card instanceof UserMessageComponent) {
      if (card["text"] === (skill ? skill.userMessage : text)) return images;
    } else if (
      card instanceof SkillInvocationMessageComponent &&
      skill &&
      !skill.userMessage &&
      isDeepStrictEqual(card["skillBlock"], skill)
    ) {
      return images;
    }
  }

  const records: ImageRecords = {
    request,
    matchesResult(id, name, content, isError, details) {
      refresh();
      const result = results.get(id);
      return (
        result?.toolName === name &&
        result.isError === isError &&
        (name !== "read" ||
          imageWarning(result.details) === imageWarning(details)) &&
        isDeepStrictEqual(result.content, content)
      );
    },
  };
  return {
    records,
    start(chat: Container, message: UserMessage) {
      pending = {
        chat,
        offset: chat.children.length,
        previous: chat.children.at(-1),
        message,
        text: requestText(message),
      };
    },
    end(chat?: Container) {
      const insertion = pending;
      pending = undefined;
      if (!insertion || insertion.chat !== chat) return;
      const card = insertedCard(insertion);
      // Later handlers can replace content in place on the original object.
      if (card)
        live.set(card, {message: insertion.message, text: insertion.text});
    },
  };
}
