import {Type} from "typebox";
import {Compile} from "typebox/compile";
import type {
  SkillInvocationMessageComponent,
  Theme,
} from "@earendil-works/pi-coding-agent";
import {
  type Component,
  Container,
  Markdown,
  MouseRegion,
  stripTerminalSequences,
  Text,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import type {Icons} from "../theme/icons.js";
import {fill, surfaces} from "../theme/surfaces.js";
import {outputText} from "./copy.js";
import {message, readingInset, type ReadingWidth} from "./messages.js";
import type {Span} from "./selection.js";

const Skill = Compile(Type.Object({name: Type.String()}));

function skillBody(
  card: SkillInvocationMessageComponent,
  markdown: Markdown,
  theme: Theme,
  width: number,
  name: string,
  offset: number,
  spans: Span[],
  icons: Icons,
  readingWidth: ReadingWidth,
) {
  // Only the visible selection spans go back to the transcript. The skill's
  // instructions get no whole-message copy action.
  const meta = {local: [], spans: new Array<Span>()};

  const rows = message(
    {
      owner: card,
      part: 0,
      markdown,
      role: "user",
      padding: 0,
      streaming: false,
      first: false,
      last: false,
    },
    theme,
    false,
    meta,
    icons,
    readingWidth,
  ).render(width);

  // Pi prepends a bold name outside the transform. Only an exact match is
  // removed.
  const skip = Number(stripTerminalSequences(rows[0] ?? "").trim() === name);
  for (const span of meta.spans) {
    if (span.at >= skip) spans.push({...span, at: span.at + offset - skip});
  }

  return rows.slice(skip);
}

export function skillView(
  card: SkillInvocationMessageComponent,
  theme: Theme,
  spans: Span[],
  icons: Icons,
  readingWidth: ReadingWidth,
): Component {
  let region: MouseRegion | undefined;

  return {
    invalidate() {},
    handleMouse(event) {
      if (!region) return card.handleMouse(event);

      if (
        event.type !== "click" ||
        event.y < 1 ||
        event.y >= event.height - 1
      ) {
        return;
      }

      const inset = readingInset(event.width, readingWidth);
      return region.handleMouse({
        ...event,
        y: event.y - 1,
        height: event.height - 2,
        width: event.width - 2 * inset,
      });
    },
    render(width) {
      region = undefined;
      spans.length = 0;

      const [child] = card.children;
      const content: unknown =
        child instanceof MouseRegion ? child["child"] : undefined;
      const skill: unknown = card["skillBlock"];
      const expanded: unknown = card["expanded"];
      const markdown =
        content instanceof Container ? content.children[1] : undefined;

      if (
        width < 7 ||
        !Skill.Check(skill) ||
        typeof expanded !== "boolean" ||
        card.children.length !== 1 ||
        !(child instanceof MouseRegion) ||
        !(content instanceof Container) ||
        !(content.children[0] instanceof Text) ||
        content.children.length !== (expanded ? 2 : 1) ||
        (expanded && !(markdown instanceof Markdown))
      ) {
        return card.render(width);
      }

      const {name} = skill;
      region = child;
      const left = readingInset(width, readingWidth);
      const bg = surfaces(theme).user.bg;
      const blank = fill(theme, "", width, bg);

      const marker = theme.style(icons.user, {
        fg: "accent",
        bold: true,
      });
      const arrow = theme.fg(
        "accent",
        expanded ? icons.expanded : icons.collapsed,
      );
      const label = theme.fg("muted", "[skill]");
      const title = `${arrow} ${label} /${outputText(name)}`;
      const heading = wrapTextWithAnsi(title, width - 2 * left).map((line, i) =>
        fill(
          theme,
          " ".repeat(left - 2) + (i === 0 ? marker : " ") + " " + line,
          width,
          bg,
        ),
      );

      const body =
        markdown instanceof Markdown
          ? skillBody(
              card,
              markdown,
              theme,
              width,
              name,
              1 + heading.length,
              spans,
              icons,
              readingWidth,
            )
          : [];

      return [blank, ...heading, ...body, blank];
    },
  };
}
