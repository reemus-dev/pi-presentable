import {isDeepStrictEqual} from "node:util";
import type {ImageContent, UserMessage} from "@earendil-works/pi-ai";
import {
  type ExtensionContext,
  parseSkillBlock,
  SkillInvocationMessageComponent,
  UserMessageComponent,
} from "@earendil-works/pi-coding-agent";
import type {Component, Container} from "@earendil-works/pi-tui";

export type RequestImages = (card: Component) => readonly ImageContent[];

function requestText({content}: UserMessage) {
  return typeof content === "string"
    ? content
    : content
        .filter((part) => part.type === "text")
        .map((part) => part.text)
        .join("");
}

/**
 * Whether a card shows the text of `message`, and so owns its images.
 *
 * A skill with arguments adds two cards, and its images belong to the separate
 * request.
 */
function shows(card: Component, message: UserMessage) {
  const text = requestText(message);
  const skill = parseSkillBlock(text);

  if (card instanceof UserMessageComponent) {
    return card["text"] === (skill ? skill.userMessage : text);
  }
  return (
    card instanceof SkillInvocationMessageComponent &&
    !!skill &&
    !skill.userMessage &&
    isDeepStrictEqual(card["skillBlock"], skill)
  );
}

export function imageRecords(
  session: Pick<ExtensionContext["sessionManager"], "getEntry">,
) {
  /**
   * Messages of live cards.
   *
   * Restored cards carry their entry ID, but live ones don't, so `start` and
   * `end` pair a message with the card Pi adds between them.
   */
  const live = new WeakMap<Component, UserMessage>();

  let started:
    | {
        chat: Container;
        offset: number;
        previous: Component | undefined;
        message: UserMessage;
      }
    | undefined;

  function messageOf(card: Component) {
    if (!("messageId" in card) || typeof card.messageId !== "string") {
      return live.get(card);
    }

    const entry = session.getEntry(card.messageId);
    if (entry?.type === "message" && entry.message.role === "user") {
      return entry.message;
    }
  }

  /**
   * Returns the images a card shows.
   *
   * Later handlers can replace a live message's content in place while Pi keeps
   * showing the original text, so the text is checked on every read.
   */
  function request(card: Component) {
    const message = messageOf(card);
    if (!message || !Array.isArray(message.content)) return [];

    const images = message.content.filter((part) => part.type === "image");
    // Layout decodes these fields. A malformed recording must not stop the view.
    const valid = images.every(
      ({data, mimeType}) =>
        typeof data === "string" && typeof mimeType === "string",
    );

    return images.length > 0 && valid && shows(card, message) ? images : [];
  }

  return {
    request,
    start(chat: Container, message: UserMessage) {
      const {children} = chat;
      const offset = children.length;
      started = {chat, offset, previous: children.at(-1), message};
    },
    end(chat?: Container) {
      const insertion = started;
      started = undefined;
      if (!insertion || insertion.chat !== chat) return;

      const {offset, previous, message} = insertion;
      // Pi rebuilt the chat, so the offset no longer marks our message.
      if (chat.children[offset - 1] !== previous) return;

      const [card, ...others] = chat.children
        .slice(offset)
        .filter((child) => shows(child, message));
      if (card && others.length === 0) live.set(card, message);
    },
  };
}
