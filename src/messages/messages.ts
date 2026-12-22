import {getMarkdownTheme, type Theme} from "@earendil-works/pi-coding-agent";
import {
  type Color,
  type Component,
  getCapabilities,
  hyperlink,
  Markdown,
  type MarkdownTheme,
  mixColors,
  stripTerminalSequences,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import type {Preferences} from "../settings/settings.js";
import type {Icons} from "../theme/icons.js";
import {fill, surfaces} from "../theme/surfaces.js";
import type {Role} from "./conversation.js";
import {type CopyAction, plain} from "./copy.js";
import {blockLinks, copyableLink, type LinkTarget} from "./links.js";
import {
  type Block,
  blockRenderer,
  cachedTokens,
  Children,
  type MarkdownRenderer,
  Native,
  Parsed,
  renderedBlocks,
  renderNativeBlock,
  Table,
  tableSource,
  withTheme,
} from "./markdown.js";
import {quoteContents, sameContent, type Span} from "./selection.js";

export type Prose = {
  owner: Component;
  cwd?: string;
  part: number;
  markdown: Markdown;
  role: Role;
  padding: number;
  streaming: boolean;
  completeReply?: boolean;
  first: boolean;
  last: boolean;
};

export type MessageLayout = {
  marker?: number;
  links?: Map<number, string>;
  markdown?: string;
  local: CopyAction[];
  spans: Span[];
};

export const PROGRESS_INDENT = 3;
export type ReadingWidth = Preferences["reading.width"];

export function readingInset(width: number, size: ReadingWidth) {
  return size === "full" ? 2 : Math.max(2, Math.floor((width - size) / 2));
}

/**
 * Finished layouts, keyed by the rows Pi rendered.
 *
 * Projection creates new message wrappers every frame. Pi replaces those rows
 * on `setText` and invalidation, including when only the streaming state
 * changes.
 */
const layouts = new WeakMap<
  readonly string[],
  {
    block: Prose;
    icons: Icons;
    width: number;
    prose: number;
    colors: Theme["colors"];
    lines: string[];
    meta: MessageLayout;
    focused: boolean;
  }
>();

// ─── Block rendering ───

function table(rows: string[], theme: Theme, stripe: Color) {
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

  const compact = rows.filter(
    (row, index) => wrapped || index === header || !row.startsWith("├"),
  );
  const bodyRows = compact.length - header - 2;
  const striped = !wrapped && bodyRows >= 6;

  return compact.map((row, index) => {
    if (!row.startsWith("│")) return theme.style(row, {fg});
    const cells = row.replaceAll(/(?:^|(?<= ))│(?= |$)/gu, border);
    if (striped && index > header && (index - header) % 2 === 0) {
      return fill(theme, cells, 0, stripe);
    }
    return cells;
  });
}

/**
 * Rendered blocks of a streaming message, keyed by Pi's own block.
 *
 * Pi drops those on `invalidate()` and keeps none for reference links. The
 * parsed token must match too, because Pi reuses tokens only for stable blocks,
 * not for a final fence that is still changing.
 */
const streamingBlocks = new WeakMap<
  object,
  {
    token: Block;
    icons: Icons;
    width: number;
    prose: number;
    codeBg: Color;
    rendered: RenderedBlock;
    links?: ReturnType<typeof blockLinks>;
  }
>();

type RenderedBlock = {
  rows: string[];
  codeMatches?: boolean;
  cells?: string[][];
  source?: string;
  gutters?: number[];
  underline?: boolean;
};

function renderHeading(
  renderer: MarkdownRenderer,
  token: Block,
  depth: number,
  icons: Icons,
  theme: Theme,
  prose: number,
) {
  const tokens: unknown = Reflect.get(token, "tokens");
  if (!Children.Check(tokens)) return;

  const {headingShades, headingMarker} = surfaces(theme);
  const fg = headingShades[depth - 3] ?? theme.colors.mdHeading;
  const applyText = (text: string) => theme.style(text, {fg, bold: true});
  // Restore the heading style after inline code, links and emphasis.
  const title = renderer.renderInlineTokens(tokens, {
    applyText,
    stylePrefix: renderer.getStylePrefix(applyText),
  });
  const source = stripTerminalSequences(title);
  const marker = prose >= 4 ? icons.headingMarkers[depth - 2] : undefined;
  const prefix = marker ? marker + " " : "";
  const gutter = visibleWidth(prefix);
  const rows = wrapTextWithAnsi(title, prose - gutter);
  if (depth === 1 && source.trim()) {
    const width = rows.reduce(
      (max, row) => Math.max(max, visibleWidth(row)),
      0,
    );
    rows.push(theme.fg("mdHeading", "━".repeat(width)));
    return {rows, source, underline: true};
  }

  if (!prefix) return {rows, source};
  return {
    rows: rows.map(
      (row, i) =>
        (i === 0
          ? theme.style(prefix, {fg: headingMarker})
          : " ".repeat(gutter)) + row,
    ),
    source,
    gutters: rows.map(() => gutter),
  };
}

function renderBlock(
  renderer: MarkdownRenderer,
  token: Block,
  theme: Theme,
  codeBg: Color,
  prose: number,
  wide: number,
  icons: Icons,
): RenderedBlock {
  if (token.type === "heading" && token.depth !== undefined) {
    const heading = renderHeading(
      renderer,
      token,
      token.depth,
      icons,
      theme,
      prose,
    );
    if (heading) return heading;
  }

  if (token.type === "code") {
    // renderToken adds two fences and the theme indent, so remove both before
    // wrapping.
    const indent = renderer.theme.codeBlockIndent ?? "  ";
    const body = renderer.renderToken(token, wide).slice(1, -1);
    const text = token.text?.split("\n");
    const codeMatches =
      text?.length === body.length &&
      body.every((row, i) => plain(row) === indent + text[i]);
    const code = body.flatMap((row) =>
      wrapTextWithAnsi(row.slice(indent.length), wide - 2),
    );

    const size = code.reduce(
      (max, row) => Math.max(max, visibleWidth(row) + 2),
      prose,
    );
    const padding = fill(theme, "", size, codeBg);
    const rows = code.map((row) => fill(theme, " " + row, size, codeBg));
    return {rows: [padding, ...rows, padding], codeMatches};
  }

  if (token.type === "table") {
    const rows = table(
      renderer.renderToken(token, wide),
      theme,
      codeBg,
    ).flatMap((row) => wrapTextWithAnsi(row, wide));
    return tableSource(renderer, token, rows);
  }

  return renderNativeBlock(renderer, token, prose);
}

// ─── Copy sources ───

/**
 * Restores the original tabs.
 *
 * Pi caches transformed Markdown with expanded tabs and before comment removal,
 * so the input is used only when it still matches.
 */
function messageSource(markdown: Markdown, source: string) {
  const input: unknown = markdown["text"];
  return typeof input === "string" && input.replaceAll("\t", "   ") === source
    ? input
    : source;
}

/**
 * Whether a table's raw Markdown holds only the cells Pi shows.
 *
 * The parser discards extra cells but leaves them in the raw text, so this
 * counts unescaped separators without the optional outer edges.
 */
function completeTable(token: Block) {
  if (token.type !== "table") return true;
  if (!Table.Check(token)) return false;

  const {header, rows} = token;
  const lines = token.raw.trimEnd().split("\n");
  return (
    lines.length === rows.length + 2 &&
    lines.every((line) => {
      const cells = line
        .trim()
        .replaceAll(/\\[\\|]/gu, "_")
        .replaceAll(/^\||\|$/gu, "");
      return cells.split("|").length <= header.length;
    })
  );
}

/**
 * Whether the raw Markdown of a block, including everything inside it, is safe
 * to copy.
 *
 * Pi doesn't paint some children, such as definitions, removed comments and
 * discarded cells. Code children are added to `nested` either way, because each
 * can be copied on its own.
 */
function inspectBlock(token: Block, nested: Block[]): boolean {
  if (!["list", "list_item", "blockquote"].includes(token.type)) {
    return safeBlock(token);
  }

  const children: unknown = Reflect.get(
    token,
    token.type === "list" ? "items" : "tokens",
  );
  if (!Children.Check(children)) return false;

  let safe = safeBlock(token);
  for (const child of children) {
    if (child.type === "code") nested.push(child);
    if (!inspectBlock(child, nested)) safe = false;
  }
  return safe;
}

function safeBlock(token: Block) {
  return (
    token.type !== "def" &&
    !token.raw.includes("<!--") &&
    stripTerminalSequences(token.raw) === token.raw &&
    completeTable(token)
  );
}

function canCopyMarkdown(source: string, tokens: Block[]) {
  // Definitions can be invisible even without HTML (e.g. [//]: # (note)).
  const links: unknown = Reflect.get(tokens, "links");
  return (
    !source.includes("<!--") &&
    stripTerminalSequences(source) === source &&
    (links === undefined ||
      (typeof links === "object" &&
        links !== null &&
        Object.keys(links).length === 0))
  );
}

/** Pi 1.10 has no link settings. */
type LinkTheme = MarkdownTheme & {
  resolveLink?: LinkTarget;
  showLinkUrls?: boolean;
};

/** Actions that `markdownAction` already checked, keyed by the rows Pi rendered. */
const verified = new WeakMap<readonly string[], CopyAction>();

/**
 * Offers the transformed source only when stock Pi renders the same cells from
 * it, because a custom theme can redact part of an otherwise ordinary block.
 *
 * Pi resolves links in its own messages. Pass `links` only for those, because a
 * custom resolver can redact a URL.
 */
export function markdownAction(
  component: Component | undefined,
  rows: readonly string[],
  width: number,
  links?: LinkTheme,
  cwd?: string,
): CopyAction | undefined {
  if (
    !(component instanceof Markdown) ||
    component.constructor !== Markdown ||
    component.render !== Markdown.prototype.render ||
    rows.length === 0
  ) {
    return;
  }

  const rendered = component.render(width);
  const cached = verified.get(rendered);
  if (cached) return cached;

  const parsed = cachedTokens(component);
  if (!Parsed.Check(parsed)) return;
  const {source, tokens} = parsed;
  if (
    !canCopyMarkdown(source, tokens) ||
    !tokens.every((token) => inspectBlock(token, []))
  ) {
    return;
  }

  let safe = true;
  const resolveLink = links?.resolveLink;
  const theme = {
    ...getMarkdownTheme(),
    resolveLink:
      resolveLink &&
      ((href: string) => {
        const target = resolveLink.call(links, href);
        if (target !== undefined && !copyableLink(href, target, cwd)) {
          safe = false;
        }
        return target;
      }),
    showLinkUrls: links?.showLinkUrls,
  };
  const stock = new Markdown(source, 0, 0, theme).render(width);
  if (
    !safe ||
    stock.length !== rows.length ||
    !stock.every((line, i) => line === rows[i])
  ) {
    return;
  }

  const action: CopyAction = {label: "Markdown", text: source};
  verified.set(rendered, action);
  return action;
}

/**
 * Restores the original tabs of a code block.
 *
 * Rows are matched in order, because a search could find code that occurs
 * twice. Only indentation that Pi removed is removed here, and part of a tab
 * can't be, so that case returns nothing.
 */
function restoreCode(text: string, lines: string[], first: number) {
  const result = [];

  for (const [index, line] of text.split("\n").entries()) {
    const input = lines[first + index];
    if (input === undefined) return;

    const expanded = input.replaceAll("\t", "   ");
    const indent = expanded.length - line.length;
    if (!expanded.endsWith(line) || !input.startsWith(" ".repeat(indent))) {
      return;
    }
    result.push(input.slice(indent));
  }

  return result.join("\n");
}

/** Only restore tabs if the complete sequence of parsed blocks still lines up. */
function tabLines(source: string, tokens: Block[]) {
  if (!source.includes("\t")) return;
  const raw = tokens.map((token) => token.raw).join("");
  const input = source.replaceAll(/\r\n?/gu, "\n");
  if (input.replaceAll("\t", "   ") === raw) return input.split("\n");

  // Pi discards standalone comments and their spacing. Never search ahead
  // for a matching line, which could pick up another copy of the same code.
  const visible = input.replaceAll(/^ *<!--[^\n]*?--> *\n(?: *\n)*/gmu, "");
  if (visible.replaceAll("\t", "   ") === raw) return visible.split("\n");
}

type Source = {markdown?: string; code?: string; nested?: Block[]};

function sources(
  {markdown, streaming}: Pick<Prose, "markdown" | "streaming">,
  parsed: ReturnType<typeof Parsed.Parse>,
  meta?: MessageLayout,
) {
  const blocks = new Map<Block, Source>();
  if (streaming) return blocks;
  const source = messageSource(markdown, parsed.source);
  const {tokens} = parsed;
  let whole = canCopyMarkdown(source, tokens);

  const lines = tabLines(source, tokens);

  let row = 0;
  for (const token of tokens) {
    const count = token.raw.split("\n").length;
    const part: Source = {};
    const nested: Block[] = [];
    const safe = inspectBlock(token, nested);
    if (nested.length > 0) part.nested = nested;
    if (!safe) whole = false;

    if (
      safe &&
      ["paragraph", "heading", "list", "table", "code", "blockquote"].includes(
        token.type,
      )
    ) {
      const raw = token.raw.replace(/\n+$/u, "");
      const original =
        lines?.slice(row, row + raw.split("\n").length).join("\n") ?? raw;
      if (original.replaceAll("\t", "   ") === raw) part.markdown = original;
    }

    if (
      token.type === "code" &&
      token.text &&
      stripTerminalSequences(token.text) === token.text
    ) {
      const first = row + (/^ {0,3}(?:`{3}|~{3})/u.test(token.raw) ? 1 : 0);
      const text = lines ? restoreCode(token.text, lines, first) : token.text;
      part.code = text;
    }

    blocks.set(token, part);
    row += count - 1;
  }

  if (whole && meta) meta.markdown = source;
  return blocks;
}

/**
 * Maps each code row to the column where its text starts.
 *
 * A container repeats its gutter on every wrap, but the code indent only starts
 * logical lines, so both are checked against the actual rows.
 */
function codeColumns(
  source: string,
  rows: string[],
  prefix: string,
  indent: string,
  width: number,
) {
  const columns: number[] = [];

  for (const line of source.split("\n")) {
    const wrapped = wrapTextWithAnsi(
      indent + line.replaceAll("\t", "   "),
      Math.max(1, width - prefix.length),
    );

    for (const [i, row] of wrapped.entries()) {
      if ((prefix + row).trimEnd() !== rows[columns.length]) return;
      columns.push(prefix.length + (i === 0 ? indent.length : 0));
    }
  }

  if (columns.length === rows.length) return columns;
}

function closedFence(markdown: string) {
  const marker = /^ {0,3}(`{3,}|~{3,})/u.exec(markdown)?.[1];
  const closing = /\n {0,3}(`{3,}|~{3,})$/u.exec(markdown)?.[1];
  return marker !== undefined && closing?.startsWith(marker) === true;
}

/**
 * Finds code blocks inside lists and quotes, where Pi leaves the fences in the
 * rows.
 *
 * Fences are paired in parser order. A different number of fence-like rows
 * makes the pairing uncertain, so nothing is returned.
 */
function nestedCode(
  tokens: Block[] | undefined,
  rows: string[],
  width: number,
  indent = "  ",
) {
  if (!tokens || tokens.length === 0) return [];

  const result: NonNullable<Span["nested"]> = [];
  const visible = rows.map((row) => stripTerminalSequences(row).trimEnd());
  const fences = visible.flatMap((row, i) =>
    /^[ │]*(?:(?:[-+*]|\d+[.)]) (?:\[[ xX]\] )?[ │]*)?```/u.test(row)
      ? [i]
      : [],
  );
  if (fences.length !== tokens.length * 2) return [];

  for (const [i, token] of tokens.entries()) {
    const open = fences[2 * i];
    const close = fences[2 * i + 1];
    if (open === undefined || close === undefined) return [];

    const border = visible[close];
    const start = visible[open];
    if (
      !border ||
      !start ||
      !/^[ │]*```$/u.test(border) ||
      start.slice(border.length - 3) !== "```" + (token.lang ?? "")
    ) {
      return [];
    }

    const source = token.text;
    const markdown = token.raw.trimEnd();
    if (!source || !safeBlock(token) || !closedFence(markdown)) continue;

    const columns = codeColumns(
      source,
      visible.slice(open + 1, close),
      border.slice(0, -3),
      indent,
      width,
    );
    if (columns) result.push({at: open + 1, columns, source, markdown});
  }

  return result;
}

// ─── Links and inline code ───

function visitTokens(token: Block, visit: (child: Block) => void) {
  visit(token);
  // Pi prints image alt text literally, without rendering its child tokens.
  if (token.type === "image") return;
  if (token.type === "table" && Table.Check(token)) {
    for (const cell of [...token.header, ...token.rows.flat()]) {
      for (const child of cell.tokens) visitTokens(child, visit);
    }
    return;
  }

  const children: unknown = Reflect.get(
    token,
    token.type === "list" ? "items" : "tokens",
  );
  if (Children.Check(children)) {
    for (const child of children) visitTokens(child, visit);
  }
}

function mayLink(token: Block) {
  return token.type !== "code" && /[[:<@]|www\./iu.test(token.raw);
}

/**
 * Adds hyperlinks to rendered rows.
 *
 * Without OSC 8 support, Pi prints the URL after the label. Marking link tokens
 * in a private render lets Pi place and wrap the label, even a repeated one.
 */
function linkRows(
  token: Block,
  rows: string[],
  render: (block: Block) => {rows: string[]},
  linkTarget?: LinkTarget,
) {
  if (token.type === "code" || token.raw.includes("\u001B")) return;
  if (getCapabilities().hyperlinks) return rows;
  if (!linkTarget) return;

  const copy = structuredClone(token);
  let marked = false;
  visitTokens(copy, (child) => {
    if (child.type !== "link" || !child.href || /\p{Cc}/u.test(child.href)) {
      return;
    }

    const tokens: unknown = Reflect.get(child, "tokens");
    if (!Children.Check(tokens)) return;
    const target = linkTarget(child.href);
    if (target === undefined) return;
    const [before, after] = hyperlink("\0", target).split("\0");
    if (!before || !after) return;

    tokens.unshift({type: "text", text: before, raw: before});
    tokens.push({type: "text", text: after, raw: after});
    marked = true;
  });

  if (!marked) return;

  const linked = render(copy).rows;
  if (
    linked.length === rows.length &&
    linked.every(
      (line, i) =>
        stripTerminalSequences(line) === stripTerminalSequences(rows[i] ?? ""),
    )
  ) {
    return linked;
  }
}

function recordLinks(
  meta: MessageLayout,
  linked: string[] | undefined,
  top: number,
  left: number,
) {
  if (!linked) return;

  for (const [i, line] of linked.entries()) {
    if (!line.includes("\u001B]8;")) continue;
    meta.links ??= new Map();
    meta.links.set(top + i, " ".repeat(left) + line);
  }
}

/**
 * Finds inline code in the rendered text.
 *
 * Pi places code inside lists, headings and table cells, so its starts are
 * marked in a private render whose unmarked text must match exactly. Searching
 * for the code itself would confuse a repeated path with plain text.
 */
function inlineCode(
  token: Block,
  source: string | undefined,
  render: (token: Block) => {source?: string},
) {
  const marker = "\u200B";
  if (!source || !token.raw.includes("`") || source.includes(marker)) return;

  const copy = structuredClone(token);
  const codes: {text: string; raw: string}[] = [];
  visitTokens(copy, (child) => {
    if (child.type !== "codespan" || !child.text) return;
    codes.push({text: child.text, raw: child.raw});
    child.text = marker + child.text;
  });
  if (codes.length === 0) return;

  const chunks = render(copy).source?.split(marker);
  if (
    !chunks ||
    chunks.length !== codes.length + 1 ||
    chunks.join("") !== source
  ) {
    return;
  }

  const spans: NonNullable<Span["inline"]> = [];
  let start = 0;
  for (const [i, {text, raw}] of codes.entries()) {
    start += chunks[i]?.length ?? 0;
    if (chunks[i + 1]?.startsWith(text)) {
      spans.push({start, end: start + text.length, raw});
    }
  }

  return spans;
}

// ─── Copy actions ───

/**
 * Places a block's copy button.
 *
 * The first part's copy offsets are relative to its first content row.
 * Continuations start directly below the previous part.
 */
function placement(
  {first, role}: Prose,
  at: number,
  spans: Span[],
  end: number,
) {
  const offset = first ? at - (spans[0]?.at ?? at) : at;
  return {offset, end, paddingAbove: at > 0 || (first && role !== "progress")};
}

function proseCopy(
  token: Block,
  part: Source | undefined,
  linked: string[] | undefined,
  source: string | undefined,
  render: (token: Block) => {source?: string},
  block: ReturnType<typeof blockLinks> | undefined,
  meta?: MessageLayout,
  position?: ReturnType<typeof placement>,
  cwd?: string,
): Pick<Span, "markdown" | "inline"> {
  if (!part) return {};
  const {markdown} = part;
  if (token.type === "code") return {markdown};

  const inline = markdown ? inlineCode(token, source, render) : undefined;
  if (!block && token.type !== "blockquote") return {markdown, inline};
  const labels: Block[] = [];
  if (block) {
    visitTokens(token, (child) => {
      if (
        child.type === "image" ||
        (child.type === "link" && child.raw !== child.href)
      ) {
        labels.push(child);
      }
    });
  }
  const links = labels.filter((child) => child.type === "link");
  const safe = links.filter((link) => block?.safe(link, cwd));
  const complete = safe.length === links.length;
  if (!complete && meta) meta.markdown = undefined;

  if (meta && complete && markdown && token.type === "blockquote") {
    const text = quoteContents(markdown);
    if (text.trim()) {
      meta.local.push({label: "quote contents", text, ...position});
    }
  }

  if (!block) return {markdown, inline};
  for (const url of block.urls(safe, linked)) {
    meta?.local.push({kind: "url", label: "URL", text: url, ...position});
  }

  return {
    markdown:
      complete && markdown ? block.labelled(markdown, labels) : undefined,
    inline,
  };
}

// ─── Presenter Markdown ───

/** Keep Pi's stock rows. Only attach sources if every block lines up in order. */
export function markdownSpans(
  markdown: Markdown,
  rows: readonly string[],
  width: number,
) {
  const parsed = cachedTokens(markdown);
  const renderer: unknown = markdown;
  if (!Parsed.Check(parsed) || !Native.Check(renderer)) return;

  const blocks = sources({markdown, streaming: false}, parsed);
  const spans: Span[] = [];
  const indent = renderer.theme.codeBlockIndent ?? "  ";
  let at = 0;
  for (const [i, token] of parsed.tokens.entries()) {
    const links = mayLink(token) ? blockLinks(renderer.theme) : undefined;
    const local = links ? blockRenderer(renderer, links) : renderer;
    const render = (child: Block) =>
      renderNativeBlock(local, child, width, parsed.tokens[i + 1]?.type);
    const rendered = render(token);
    const lines = rendered.rows;
    const height = lines.length;
    const visible = rows.slice(at, at + height);
    if (
      lines.some(
        (line, j) =>
          stripTerminalSequences(line).trimEnd() !==
          stripTerminalSequences(visible[j] ?? "").trimEnd(),
      )
    ) {
      return;
    }
    if (
      rendered.gap &&
      stripTerminalSequences(rows[at + height] ?? "").trim()
    ) {
      return;
    }

    const part = blocks.get(token);
    const span: Span = {at, left: 0, height};
    if (token.type === "code" && part?.code) {
      const body = lines
        .slice(1, -1)
        .map((line) => stripTerminalSequences(line).trimEnd());
      const gutters = codeColumns(part.code, body, "", indent, width);
      if (gutters) {
        span.at++;
        span.height -= 2;
        span.padding = 1;
        span.kind = "code";
        span.gutters = gutters;
        span.source = part.code;
        span.markdown = part.markdown;
      }
    } else {
      span.kind = token.type;
      span.source = rendered.source;
      span.gutters = rendered.gutters;
      span.cells = rendered.cells;
      span.nested = nestedCode(part?.nested, lines, width, indent);
      Object.assign(
        span,
        proseCopy(token, part, undefined, rendered.source, render, links),
      );
    }
    if (span.height) spans.push(span);
    at += height + rendered.gap;
  }
  if (at === rows.length) return spans;
}

// ─── Layout ───

function headingLabel(
  token: Block,
  span: Span,
  block: Prose,
  theme: Theme,
  icons: Icons,
) {
  if (
    token.type !== "heading" ||
    token.depth === undefined ||
    token.depth === 1 ||
    !span.source?.trim()
  ) {
    return;
  }

  // Leave three clear cells before the conversation marker or reading column.
  const label = icons.headingLabels[token.depth - 2];
  if (!label) return;
  const left =
    span.left - (block.first && span.at === 0 ? 5 : 3) - visibleWidth(label);
  if (left < 0) return;
  const {bg} = surfaces(theme)[block.role];
  const fg = bg
    ? mixColors(theme.colors.dim, bg, 0.25, "srgb")
    : theme.colors.dim;
  span.headingLabel = {
    left,
    text: theme.style(label, {fg, bg}),
  };
}

function layout(
  block: Prose,
  theme: Theme,
  width: number,
  prose: number,
  native: readonly string[],
  parsed: unknown,
  focused: boolean,
  meta: MessageLayout,
  icons: Icons,
  inset: number,
) {
  const {role, first} = block;
  const renderer: unknown = block.markdown;
  if (
    !Parsed.Check(parsed) ||
    !Native.Check(renderer) ||
    native.some((row) => row.includes("\u001B_G"))
  ) {
    return [...native];
  }

  const progress = role === "progress";
  const user = role === "user";
  const {bg, codeBg} = surfaces(theme)[role];
  const marker = theme.style(icons[role], {
    fg: "accent",
    bold: user,
    inverse: focused,
  });

  const blocks = sources(block, parsed, meta);
  const stock = {
    ...getMarkdownTheme(),
    highlightCode: undefined,
    codeBlockIndent: renderer.theme.codeBlockIndent,
    showLinkUrls: renderer.theme.showLinkUrls,
  };

  const panel = (line: string) => (bg ? fill(theme, line, width, bg) : line);
  const lines: string[] = [];
  const nativeBlocks = renderedBlocks(block.markdown);

  const prepare = (token: Block) => {
    const key = nativeBlocks?.get(token.raw);
    const nativeBlock =
      typeof key === "object" && key !== null ? key : undefined;
    const cached = nativeBlock && streamingBlocks.get(nativeBlock);

    // `codeBg` identifies both the resolved theme and the role's inset.
    // Placement and copy metadata are rebuilt on every frame, including the
    // last.
    const prior =
      cached?.token === token &&
      cached.icons === icons &&
      cached.width === width &&
      cached.prose === prose &&
      cached.codeBg === codeBg
        ? cached
        : undefined;
    const links =
      prior?.links ?? (mayLink(token) ? blockLinks(renderer.theme) : undefined);
    const local = links ? blockRenderer(renderer, links) : renderer;
    const render = (child: Block, style = local) =>
      renderBlock(style, child, theme, codeBg, prose, width - 4 - inset, icons);
    const rendered = prior?.rendered ?? render(token);
    if (!prior && block.streaming && nativeBlock) {
      streamingBlocks.set(nativeBlock, {
        token,
        icons,
        width,
        prose,
        codeBg,
        rendered,
        links,
      });
    }
    return {rendered, links, render};
  };

  // Compare finished blocks independently. Reuse parsed tokens and link
  // resolutions without rerunning transformers or syntax highlighting.
  const copySource = (
    token: Block,
    {rendered, links, render}: ReturnType<typeof prepare>,
  ) => {
    const part = blocks.get(token);
    if (!part || (!part.markdown && !part.code)) return part;
    if (
      rendered.codeMatches ||
      (token.type === "paragraph" && rendered.source === part.markdown)
    ) {
      return part;
    }
    if (token.type !== "code") {
      const resolveLink = renderer.theme.resolveLink && links?.resolveLink;
      const reference = withTheme(renderer, {...stock, resolveLink});
      if (sameContent(rendered.rows, render(token, reference).rows)) {
        return part;
      }
    }
    meta.markdown = undefined;
    return {...part, markdown: undefined, code: undefined};
  };

  for (const token of parsed.tokens) {
    if (token.type === "space") continue;
    const prepared = prepare(token);
    const part = copySource(token, prepared);
    const {rendered, links, render} = prepared;
    const {rows, source, gutters, underline} = rendered;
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
        ? rows.reduce((max, row) => Math.max(max, visibleWidth(row)), 0)
        : prose;
    const left = progress
      ? PROGRESS_INDENT + inset
      : readingInset(width, Math.max(prose, size));

    const padding = Number(token.type === "code");
    const at = lines.length + padding;
    const {code, nested} = part ?? {};
    const position = placement(block, at, meta.spans, left + size);
    if (code) meta.local.push({label: "code", text: code, ...position});

    const commands = nestedCode(
      nested,
      rows,
      prose,
      renderer.theme.codeBlockIndent,
    );
    for (const command of commands) {
      meta.local.push({
        label: "code",
        text: command.source,
        end: position.end,
        offset: position.offset + command.at,
      });
    }

    // Use the same verified link positions for opening and copying. A theme
    // can drop the entire link after it styled the URL.
    const linked = linkRows(token, rows, render, links?.resolveLink);
    const span: Span = {
      nested: commands,
      cells: rendered.cells,
      at,
      padding,
      left: left + padding,
      gutters,
      underline,
      height: rows.length - 2 * padding,
      kind: token.type,
      source: code ?? source,
      ...proseCopy(
        token,
        part,
        linked,
        source,
        render,
        links,
        meta,
        position,
        block.cwd,
      ),
    };
    headingLabel(token, span, block, theme, icons);
    meta.spans.push(span);

    recordLinks(meta, linked, lines.length + Number(first), left);

    const gutter = " ".repeat(left - 2);
    for (const row of rows) {
      const leading = first && lines.length === padding;
      if (leading) meta.marker = gutter.length;
      lines.push(panel(gutter + (leading ? marker : " ") + " " + row));
    }
  }

  return padded(lines, block, panel, meta.spans);
}

function padded(
  lines: string[],
  {role, first, last}: Prose,
  panel: (line: string) => string,
  spans: Span[],
) {
  if (lines.length === 0) return lines;

  if (first) {
    lines.unshift(panel(""));
    for (const span of spans) span.at++;
  }
  if (last && role !== "progress") lines.push(panel(""));
  return lines;
}

/**
 * Marks OSC 133 zones, which Pi uses for prompt navigation.
 *
 * Progress isn't a stop.
 */
export function markPrompt(lines: string[], {role, first, last}: Prose) {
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

export function message(
  block: Prose,
  theme: Theme,
  focused: boolean,
  meta: MessageLayout,
  icons: Icons,
  readingWidth: ReadingWidth,
  inset = 0,
): Component {
  const {markdown, role, padding} = block;

  return {
    invalidate() {
      markdown.invalidate();
    },
    render(width) {
      const available = width - inset - 4;
      const prose =
        role === "progress" || readingWidth === "full"
          ? available
          : Math.min(readingWidth, available);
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
        cached.prose === prose &&
        cached.icons === icons &&
        cached.focused === focused &&
        cached.block.role === role &&
        cached.block.streaming === block.streaming &&
        cached.block.first === block.first &&
        cached.block.last === block.last &&
        cached.colors === theme.colors
      ) {
        Object.assign(meta, cached.meta);
        return cached.lines;
      }

      // Pi holds its tokens weakly. They can be collected while the rows stay
      // valid, for example before a resize that changes only the wide column,
      // so render again to get them back.
      let parsed = cachedTokens(markdown);
      if (parsed === undefined) {
        markdown.invalidate();
        native = markdown.render(nativeWidth);
        if (native.length === 0) {
          return native;
        }
        parsed = cachedTokens(markdown);
      }

      const lines = layout(
        block,
        theme,
        width,
        prose,
        native,
        parsed,
        focused,
        meta,
        icons,
        inset,
      );

      markPrompt(lines, block);
      layouts.set(native, {
        block,
        icons,
        width,
        prose,
        colors: theme.colors,
        lines,
        focused,
        meta,
      });
      return lines;
    },
  };
}
