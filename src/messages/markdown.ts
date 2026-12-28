import {Type} from "typebox";
import {Compile} from "typebox/compile";
import {
  type DefaultTextStyle,
  Markdown,
  type MarkdownTheme,
  stripTerminalSequences,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import type {blockLinks} from "./links.js";

// [UNTIL] Pi exposes parsed Markdown blocks. Until then, these schemas read the
// private tokens of its renderer, after its transforms, reference resolution,
// streaming fixes and comment removal.
const Token = Type.Object({
  type: Type.String(),
  text: Type.Optional(Type.String()),
  block: Type.Optional(Type.Boolean()),
  pending: Type.Optional(Type.Boolean()),
  depth: Type.Optional(Type.Integer({minimum: 1, maximum: 6})),
  lang: Type.Optional(Type.String()),
  href: Type.Optional(Type.String()),
  raw: Type.String(),
});
export type Block = Type.Static<typeof Token>;
export const Children = Compile(Type.Array(Token));

const Cell = Type.Object({tokens: Type.Array(Token)});
export const Table = Compile(
  Type.Object({header: Type.Array(Cell), rows: Type.Array(Type.Array(Cell))}),
);

export const Parsed = Compile(
  Type.Object({tokens: Type.Array(Token), source: Type.String()}),
);

const TextStyle = Type.Function([Type.String()], Type.String());
const Renderer = Type.Object({
  options: Type.Optional(
    Type.Object({
      preserveOrderedListMarkers: Type.Optional(Type.Boolean()),
      preserveBackslashEscapes: Type.Optional(Type.Boolean()),
      renderLatex: Type.Optional(Type.Boolean()),
    }),
  ),
  theme: Type.Object({
    codeBlockIndent: Type.Optional(Type.String()),
    showLinkUrls: Type.Optional(Type.Boolean()),
    linkUrl: TextStyle,
    quoteBorder: Type.Function([Type.String()], Type.String()),
    resolveLink: Type.Optional(
      Type.Function(
        [Type.String()],
        Type.Union([Type.String(), Type.Undefined()]),
      ),
    ),
  }),
  renderToken: Type.Function(
    [Token, Type.Number(), Type.Optional(Type.String())],
    Type.Array(Type.String()),
  ),
  getStylePrefix: Type.Function([TextStyle], Type.String()),
  renderInlineTokens: Type.Function(
    [
      Type.Array(Token),
      Type.Object({applyText: TextStyle, stylePrefix: Type.String()}),
    ],
    Type.String(),
  ),
});
export type MarkdownRenderer = Type.Static<typeof Renderer>;
export const Native = Compile(Renderer);

export function visitTokens(
  token: Block,
  visit: (child: Block, next?: Block) => void,
  next?: Block,
) {
  visit(token, next);
  // Pi prints image alt text literally, without rendering its child tokens.
  if (token.type === "image") return;
  if (token.type === "table" && Table.Check(token)) {
    for (const cell of [...token.header, ...token.rows.flat()]) {
      for (const [i, child] of cell.tokens.entries()) {
        visitTokens(child, visit, cell.tokens[i + 1]);
      }
    }
    return;
  }

  const children: unknown = Reflect.get(
    token,
    token.type === "list" ? "items" : "tokens",
  );
  if (Children.Check(children)) {
    for (const [i, child] of children.entries()) {
      visitTokens(child, visit, children[i + 1]);
    }
  }
}

/**
 * Pi drops standalone comments before caching tokens and hides others on
 * render. Account for every opener in the source using only tokens Pi prints
 * literally. Counting rendered text instead would let unrelated adjacent spans
 * form `<!--`.
 */
export function literalCommentMarkers(source: string, tokens: Block[]) {
  if (!source.includes("<!--")) return true;

  let remaining = source.match(/<!--/gu)?.length ?? 0;
  function accountForLiteral(child: Block, next?: Block) {
    // An escaped opener splits into `\<` and the following text.
    if (
      child.type === "escape" &&
      child.raw === "\\<" &&
      next?.type === "text" &&
      next.raw.startsWith("!--")
    ) {
      remaining--;
    }
    if (
      child.type === "code" ||
      child.type === "codespan" ||
      child.type === "image" ||
      // An unmatched `$` (e.g. a shell variable) can capture the rest of a line.
      ((child.type === "latex" || child.type === "latexBlock") &&
        child.pending) ||
      (child.type === "text" && !("tokens" in child)) ||
      (child.type === "html" &&
        child.block === false &&
        !child.raw.startsWith("<!--"))
    ) {
      remaining -= child.text?.match(/<!--/gu)?.length ?? 0;
    }
  }

  for (const token of tokens) {
    if (token.raw.includes("<!--")) visitTokens(token, accountForLiteral);
  }
  return remaining === 0;
}

/**
 * Share a resolution between the visible and marked renders without modifying
 * Pi's theme.
 */
export function blockRenderer(
  renderer: MarkdownRenderer,
  {resolveLink, linkUrl}: ReturnType<typeof blockLinks>,
) {
  const theme: unknown = Object.create(renderer.theme, {
    linkUrl: {value: linkUrl},
    resolveLink: {value: renderer.theme.resolveLink && resolveLink},
  });
  const local: unknown = Object.create(renderer, {theme: {value: theme}});
  if (!Native.Check(local)) throw new TypeError("Unknown Markdown renderer");
  return local;
}

/** Render parsed blocks independently of styles that could redact text. */
export function stockRenderer(
  renderer: MarkdownRenderer,
  theme: MarkdownTheme,
  style?: DefaultTextStyle,
) {
  const stock: unknown = new Markdown("", 0, 0, theme, style, renderer.options);
  if (!Native.Check(stock)) throw new TypeError("Unknown Markdown renderer");
  return stock;
}

export function cachedTokens(markdown: Markdown): unknown {
  const ref: unknown = markdown["cachedTokens"];
  return ref instanceof WeakRef ? ref.deref() : undefined;
}

export function renderedBlocks(
  markdown: Markdown,
): ReadonlyMap<string, unknown> | undefined {
  const ref: unknown = markdown["blocks"];
  const blocks: unknown = ref instanceof WeakRef ? ref.deref() : undefined;
  return blocks instanceof Map ? blocks : undefined;
}

/**
 * Cell text before wrapping, with the same inline styles and link policy as the
 * table.
 */
export function tableSource(
  renderer: MarkdownRenderer,
  token: Block,
  rows: string[],
) {
  if (
    !Table.Check(token) ||
    !stripTerminalSequences(rows[0] ?? "").startsWith("┌")
  ) {
    return {rows, source: stripTerminalSequences(rows.join("\n"))};
  }
  const cells = [token.header, ...token.rows].map((row) =>
    row.map(({tokens}) =>
      stripTerminalSequences(
        renderer.renderInlineTokens(tokens, {
          applyText: (text) => text,
          stylePrefix: "",
        }),
      ),
    ),
  );
  return {rows, cells, source: cells.flat().join("\n")};
}

export function renderNativeBlock(
  renderer: MarkdownRenderer,
  token: Block,
  prose: number,
  next?: string,
): {
  rows: string[];
  gap: number;
  source: string;
  gutters?: number[];
  cells?: string[][];
} {
  const rendered = renderer.renderToken(token, prose, next);
  // Keep Pi's inter-block spacing out of the logical source.
  const gap = next && rendered.at(-1) === "" ? 1 : 0;
  if (gap) rendered.pop();
  const rows = rendered.flatMap((row) => wrapTextWithAnsi(row, prose));

  if (token.type === "table") {
    return {...tableSource(renderer, token, rows), gap};
  }

  // Pi wraps lists and quotes internally. A very wide render separates soft
  // wraps from real newlines. Selection then checks the result against the
  // visible cells.
  const quote = token.type === "blockquote";
  const logical =
    (token.type === "list" || quote) && token.raw.length > prose
      ? renderer.renderToken(token, Math.min(8192, token.raw.length * 2))
      : rendered;

  if (!quote) {
    return {rows, gap, source: stripTerminalSequences(logical.join("\n"))};
  }

  // Nested quotes repeat the styled border. Comparing with that exact border
  // keeps a literal pipe in quoted text or code from counting as another level.
  const border = renderer.theme.quoteBorder("│ ");

  function gutter(row: string) {
    if (border === "│ " || !border) return 2;
    let width = 2;
    for (const part of row.split(border).slice(1, -1)) {
      if (stripTerminalSequences(part)) break;
      width += 2;
    }
    return width;
  }

  const source = logical
    .map((row) => stripTerminalSequences(row).slice(gutter(row)))
    .join("\n");
  return {rows, gap, source, gutters: rows.map(gutter)};
}
