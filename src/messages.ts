import {Type} from "typebox";
import {Compile} from "typebox/compile";
import type {Theme} from "@earendil-works/pi-coding-agent";
import {
  backgroundAnsi,
  type Color,
  type Component,
  type Markdown,
  mixColors,
  rgbColor,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import type {Role} from "./conversation.js";

export type Prose = {
  markdown: Markdown;
  role: Role;
  padding: number;
  first: boolean;
  last: boolean;
};

const PROSE_WIDTH = 88;
const MARKERS = {user: "❯", progress: "○", pending: "○", reply: "●"};

// Pi has no reply background. A trace of its link color distinguishes
// replies from both the user panel and unpainted tool activity.
function panelColor(theme: Theme, user: boolean) {
  const {userMessageBg, toolPendingBg, mdLink} = theme.colors;
  const base = user
    ? userMessageBg
    : mixColors(toolPendingBg, mdLink, 0.04, "srgb");
  const edge = theme.appearance === "dark" ? 0 : 255;
  return mixColors(base, rgbColor(edge, edge, edge), 0.35, "srgb");
}

// [UNTIL] Pi exposes parsed Markdown blocks. Use the pinned renderer *after*
// its transform, reference resolution, streaming fixes and comment removal.
const Token = Type.Object({type: Type.String()});
const Parsed = Compile(Type.Object({tokens: Type.Array(Token)}));
const Renderer = Type.Object({
  theme: Type.Object({codeBlockIndent: Type.Optional(Type.String())}),
  renderToken: Type.Function([Token, Type.Number()], Type.Array(Type.String())),
});
const Native = Compile(Renderer);

// Projection creates new message wrappers every frame. Pi replaces its rendered
// array on setText and invalidation, even when only streaming state changed.
const layouts = new WeakMap<
  readonly string[],
  {block: Prose; width: number; colors: Theme["colors"]; lines: string[]}
>();

function fill(theme: Theme, line: string, width: number, bg: Color) {
  const start = backgroundAnsi(bg, theme.getColorMode());
  const spaces = " ".repeat(Math.max(0, width - visibleWidth(line)));
  // Restore the surrounding message fill after syntax resets and code panels.
  const text = line
    .replaceAll("\u001B[0m", "\u001B[0m" + start)
    .replaceAll("\u001B[49m", start);
  return start + text + spaces + "\u001B[49m";
}

function table(rows: string[], theme: Theme) {
  // Pi falls back to raw Markdown if even one cell per column won't fit.
  if (!rows[0]?.startsWith("┌") || !rows.at(-1)?.endsWith("┘")) {
    return rows;
  }
  const fg = theme.colors.borderMuted;
  const wrapped = rows.some(
    (row, index) => row.startsWith("│") && rows[index - 1]?.startsWith("│"),
  );
  const header = rows.findIndex((row) => row.startsWith("├"));
  const border = theme.style("│", {fg});
  return rows
    .filter((row, index) => wrapped || index === header || !row.startsWith("├"))
    .map((row) =>
      row.startsWith("│")
        ? row.replaceAll(/(?:^|(?<= ))│(?= |$)/gu, border)
        : theme.style(row, {fg}),
    );
}

function renderBlock(
  renderer: Type.Static<typeof Renderer>,
  token: Type.Static<typeof Token>,
  theme: Theme,
  prose: number,
  wide: number,
) {
  if (token.type === "code") {
    // renderToken supplies the two fences and the theme indent before wrapping.
    const indent = renderer.theme.codeBlockIndent ?? "  ";
    const code = renderer
      .renderToken(token, wide)
      .slice(1, -1)
      .flatMap((row) => wrapTextWithAnsi(row.slice(indent.length), wide - 2));
    const size = code.reduce(
      (max, row) => Math.max(max, visibleWidth(row) + 2),
      prose,
    );
    const {toolPendingBg, text} = theme.colors;
    const bg = mixColors(toolPendingBg, text, 0.035, "srgb");
    return code.map((row) => fill(theme, " " + row, size, bg));
  }
  if (token.type === "table") {
    return table(renderer.renderToken(token, wide), theme).flatMap((row) =>
      wrapTextWithAnsi(row, wide),
    );
  }
  return renderer
    .renderToken(token, prose)
    .flatMap((row) => wrapTextWithAnsi(row, prose));
}

function layout(
  block: Prose,
  theme: Theme,
  width: number,
  prose: number,
  native: readonly string[],
  parsed: unknown,
) {
  const {role, first, last} = block;
  const renderer: unknown = block.markdown;
  if (
    !Parsed.Check(parsed) ||
    !Native.Check(renderer) ||
    native.some(
      (row) => row.includes("\u001B_G") || row.includes("\u001B]1337;File="),
    )
  ) {
    return [...native];
  }
  const progress = role === "progress";
  const user = role === "user";
  const bg = panelColor(theme, user);
  const marker = theme.style(MARKERS[role], {fg: "accent", bold: user});
  const panel = (line: string) =>
    progress ? line : fill(theme, line, width, bg);
  const lines: string[] = [];
  for (const token of parsed.tokens) {
    if (token.type === "space") {
      continue;
    }
    const rows = renderBlock(renderer, token, theme, prose, width - 4);
    if (rows.length === 0) {
      continue;
    }
    if (lines.length > 0) {
      lines.push(panel(""));
    }
    // The marker hangs outside the reading column. Only a block that needs
    // the extra space moves its left edge, and all its rows move together.
    const size =
      token.type === "table" || token.type === "code"
        ? rows.reduce((max, row) => Math.max(max, visibleWidth(row)), prose)
        : prose;
    const left = progress ? 3 : Math.max(2, Math.floor((width - size) / 2));
    const gutter = " ".repeat(left - 2);
    for (const row of rows) {
      const prefix =
        gutter + (first && lines.length === 0 ? marker : " ") + " ";
      lines.push(panel(prefix + row));
    }
  }
  if (lines.length === 0) {
    return lines;
  }
  if (!progress) {
    if (first) {
      lines.unshift(panel(""));
    }
    if (last) {
      lines.push(panel(""));
    }
  }
  if (first && !user) {
    lines.unshift("");
  }
  return lines;
}

// Pi uses OSC 133 zones for prompt navigation. Progress isn't a stop.
function markPrompt(lines: string[], {role, first, last}: Prose) {
  if (lines.length === 0 || (role !== "user" && role !== "reply")) {
    return;
  }
  if (first) {
    lines[0] = "\u001B]133;A\u0007" + lines[0];
  }
  if (last) {
    lines[lines.length - 1] =
      "\u001B]133;B\u0007\u001B]133;C\u0007" + lines.at(-1);
  }
}

export function message(block: Prose, theme: Theme): Component {
  const {markdown, role, padding} = block;
  return {
    invalidate() {
      markdown.invalidate();
    },
    render(width) {
      const prose =
        role === "progress" ? width - 4 : Math.min(PROSE_WIDTH, width - 4);
      const nativeWidth = prose + 2 * padding;
      if (prose < 3 || nativeWidth > width) {
        const lines = [...markdown.render(width)];
        markPrompt(lines, block);
        return lines;
      }
      let native = markdown.render(nativeWidth);
      if (native.length === 0) {
        return native;
      }
      const cached = layouts.get(native);
      if (
        cached?.width === width &&
        cached.block.role === role &&
        cached.block.first === block.first &&
        cached.block.last === block.last &&
        cached.colors === theme.colors
      ) {
        return cached.lines;
      }
      // A resize can change only the wide column. Refresh Pi's weak token
      // cache if it was collected while its prose-width rows stayed valid.
      let ref: unknown = markdown["cachedTokens"];
      if (ref instanceof WeakRef && ref.deref() === undefined) {
        markdown.invalidate();
        native = markdown.render(nativeWidth);
        if (native.length === 0) {
          return native;
        }
        ref = markdown["cachedTokens"];
      }
      const parsed: unknown = ref instanceof WeakRef ? ref.deref() : undefined;
      const lines = layout(block, theme, width, prose, native, parsed);
      markPrompt(lines, block);
      layouts.set(native, {block, width, colors: theme.colors, lines});
      return lines;
    },
  };
}
