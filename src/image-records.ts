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

// A card owns the images of the message whose text it shows. A skill with
// arguments adds two cards, and its images belong to the separate request.
function shows(card: Component, message: UserMessage) {
  const text = requestText(message);
  const skill = parseSkillBlock(text);
  if (card instanceof UserMessageComponent)
    return card["text"] === (skill ? skill.userMessage : text);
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
  // Restored cards carry their entry ID. Live cards don't, so pair the message
  // with the card Pi adds between its start and end events.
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
    if (!("messageId" in card) || typeof card.messageId !== "string")
      return live.get(card);
    const entry = session.getEntry(card.messageId);
    if (entry?.type === "message" && entry.message.role === "user")
      return entry.message;
  }

  // Later handlers can replace a live message's content in place, while Pi
  // keeps showing the original text. Check the text again on every read.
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
