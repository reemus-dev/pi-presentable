import {Type} from "typebox";
import {Compile} from "typebox/compile";
import {
  BranchSummaryMessageComponent,
  CompactionSummaryMessageComponent,
  type MarkdownTransformContext,
} from "@earendil-works/pi-coding-agent";
import {
  type Component,
  Container,
  Markdown,
  type MarkdownTheme,
  MouseRegion,
  Spacer,
  Text,
} from "@earendil-works/pi-tui";
import {markdownAction} from "../messages/messages.js";
import type {Call} from "./activity.js";

const Summary = Compile(
  Type.Object({
    message: Type.Union([
      Type.Object({
        role: Type.Literal("compactionSummary"),
        summary: Type.String(),
        tokensBefore: Type.Integer({minimum: 0}),
      }),
      Type.Object({
        role: Type.Literal("branchSummary"),
        summary: Type.String(),
      }),
    ]),
    messageId: Type.Optional(Type.String()),
    timestamp: Type.Optional(Type.String()),
    markdownTransformers: Type.Array(
      Type.Function([Type.String(), Type.Unknown()], Type.String()),
    ),
  }),
);

/**
 * Pi replaces the region on invalidation, so an entry lasts as long as that
 * display.
 */
const summaries = new WeakMap<MouseRegion, Markdown>();

function isMarkdownTheme(value: unknown): value is MarkdownTheme {
  return (
    typeof value === "object" &&
    value !== null &&
    "heading" in value &&
    typeof value.heading === "function"
  );
}

export function timelineEvent(
  component: Component,
  cwd: string,
): Call | undefined {
  if (
    !(
      component instanceof CompactionSummaryMessageComponent ||
      component instanceof BranchSummaryMessageComponent
    )
  ) {
    return;
  }

  const [region] = component.children;
  if (component.children.length !== 1 || !(region instanceof MouseRegion)) {
    return;
  }
  const content: unknown = region["child"];
  if (!(content instanceof Container) || content.children.length !== 3) return;

  const [title, gap, body] = content.children;
  if (
    !(
      title instanceof Text &&
      gap instanceof Spacer &&
      (body instanceof Text || body instanceof Markdown)
    )
  ) {
    return;
  }

  const fields: unknown = component;
  if (!Summary.Check(fields)) return;
  const {message, messageId, timestamp, markdownTransformers} = fields;
  const compacted = message.role === "compactionSummary";
  if (
    component.constructor !==
    (compacted
      ? CompactionSummaryMessageComponent
      : BranchSummaryMessageComponent)
  ) {
    return;
  }

  const theme: unknown = Reflect.get(component, "markdownTheme");
  if (!isMarkdownTheme(theme)) return;

  return {
    card: component,
    kind: "notice",
    icon: "",
    color: "accent",
    milestone: true,
    state: "done",
    label: compacted ? "Context compacted" : "Branch summary",
    target: compacted
      ? `· from ${message.tokensBefore.toLocaleString()} tokens`
      : "",
    actions: [],
    detail(width) {
      let markdown = summaries.get(region);
      if (!markdown) {
        // Pi transforms the summary before adding its own heading. Repeat that
        // here, because reusing the native region would also bring its click
        // handler.
        markdown = new Markdown("", 0, 0, theme, undefined, {
          transform(_, availableWidth) {
            const context: MarkdownTransformContext = {
              messageType: "summary",
              isStreaming: false,
              availableWidth,
              messageId,
              timestamp,
            };

            let text = message.summary;
            for (const transform of markdownTransformers) {
              try {
                const next = transform(text, context);
                if (typeof next === "string") text = next;
              } catch {
                // Pi continues with the last successful transformation.
              }
            }
            return text;
          },
        });
        summaries.set(region, markdown);
      }

      const rows = markdown.render(width);
      return {
        rows,
        gutter: 0,
        action: markdownAction(markdown, rows, width, theme, cwd),
      };
    },
  };
}
