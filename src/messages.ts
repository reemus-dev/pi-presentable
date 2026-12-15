import {Type} from "typebox";
import {Compile} from "typebox/compile";
import {getMarkdownTheme, type Theme} from "@earendil-works/pi-coding-agent";
import {
  type Color,
  type Component,
  getCapabilities,
  Markdown,
  stripTerminalSequences,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import type {Role} from "./conversation.js";
import type {CopyAction} from "./copy.js";
import type {Span} from "./selection.js";
import {fill, surfaces} from "./surfaces.js";

export type Prose = {
  owner: Component;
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
  end: number;
  markdown?: string;
  local: CopyAction[];
  spans: Span[];
};

export const PROGRESS_INDENT = 3;
const PROSE_WIDTH = 88;
const MARKERS = {user: "❯", progress: "○", pending: "○", reply: "●"};

function proseWidth(role: Role, width: number) {
  return role === "progress" ? width - 4 : Math.min(PROSE_WIDTH, width - 4);
}

export function readingInset(width: number, size = proseWidth("user", width)) {
  return Math.max(2, Math.floor((width - size) / 2));
}

// [UNTIL] Pi exposes parsed Markdown blocks. Use the pinned renderer *after*
// its transform, reference resolution, streaming fixes and comment removal.
const Token = Type.Object({
  type: Type.String(),
  text: Type.Optional(Type.String()),
  lang: Type.Optional(Type.String()),
  href: Type.Optional(Type.String()),
  raw: Type.String(),
});
type Block = Type.Static<typeof Token>;
const Children = Compile(Type.Array(Token));
const Cell = Type.Object({tokens: Type.Array(Token)});
const Table = Compile(
  Type.Object({header: Type.Array(Cell), rows: Type.Array(Type.Array(Cell))}),
);
const Parsed = Compile(
  Type.Object({tokens: Type.Array(Token), source: Type.String()}),
);
const Renderer = Type.Object({
  theme: Type.Object({
    codeBlockIndent: Type.Optional(Type.String()),
    quoteBorder: Type.Function([Type.String()], Type.String()),
  }),
  renderToken: Type.Function([Token, Type.Number()], Type.Array(Type.String())),
});
const Native = Compile(Renderer);

function cachedTokens(markdown: Markdown): unknown {
  const ref: unknown = markdown["cachedTokens"];
  return ref instanceof WeakRef ? ref.deref() : undefined;
}

const Paragraph = Compile(
  Type.Object({
    tokens: Type.Tuple([
      Type.Object({
        type: Type.Literal("paragraph"),
        tokens: Type.Tuple([
          Type.Object({type: Type.Literal("text"), raw: Type.String()}),
        ]),
      }),
    ]),
    source: Type.String(),
  }),
);
const titles = new WeakMap<readonly string[], string>();

// Read the transformed paragraph, not the provider payload. Keep structured,
// multiline and multipart messages in their own selectable Markdown block.
export function stepTitle(block: Prose, width: number) {
  if (block.role !== "progress" || !block.first || !block.last) return;
  const rows = block.markdown.render(
    proseWidth(block.role, width) + 2 * block.padding,
  );
  const cached = titles.get(rows);
  if (cached) return cached;
  const parsed = cachedTokens(block.markdown);
  if (!Paragraph.Check(parsed)) return;
  const text = parsed.source.trim();
  if (
    !text ||
    text.length > 160 ||
    /[\p{Cc}\uFFF9-\uFFFB]/u.test(text) ||
    text !== parsed.tokens[0].tokens[0].raw.trim()
  )
    return;
  // Soft wrapping can remove a space or split a long identifier.
  let offset = 0;
  for (const row of rows) {
    const part = stripTerminalSequences(row).trim();
    if (!part) continue;
    if (!text.startsWith(part, offset)) return;
    offset += part.length;
    while (text[offset] === " ") offset++;
  }
  if (offset !== text.length) return;
  titles.set(rows, text);
  return text;
}

// Projection creates new message wrappers every frame. Pi replaces its rendered
// array on setText and invalidation, even when only streaming state changed.
const layouts = new WeakMap<
  readonly string[],
  {
    block: Prose;
    width: number;
    colors: Theme["colors"];
    lines: string[];
    meta: MessageLayout;
    focused: boolean;
  }
>();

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
    if (striped && index > header && (index - header) % 2 === 0)
      return fill(theme, cells, 0, stripe);
    return cells;
  });
}

// Pi drops its rendered blocks on invalidate() and leaves the map empty for
// reference links. Also require the same parsed token: Pi reuses those only
// for stable blocks after transforms, not a changing final fence.
const streamingBlocks = new WeakMap<
  object,
  {
    token: Block;
    width: number;
    codeBg: Color;
    rendered: ReturnType<typeof renderBlock>;
  }
>();

function renderedBlocks(
  markdown: Markdown,
): ReadonlyMap<string, unknown> | undefined {
  const ref: unknown = markdown["blocks"];
  const blocks: unknown = ref instanceof WeakRef ? ref.deref() : undefined;
  return blocks instanceof Map ? blocks : undefined;
}

function renderBlock(
  renderer: Type.Static<typeof Renderer>,
  token: Type.Static<typeof Token>,
  theme: Theme,
  codeBg: Color,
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
    return {rows: code.map((row) => fill(theme, " " + row, size, codeBg))};
  }
  if (token.type === "table") {
    const rows = table(
      renderer.renderToken(token, wide),
      theme,
      codeBg,
    ).flatMap((row) => wrapTextWithAnsi(row, wide));
    return {rows};
  }
  const rendered = renderer.renderToken(token, prose);
  const rows = rendered.flatMap((row) => wrapTextWithAnsi(row, prose));
  // Pi wraps lists and quotes internally. Use a wide reference to separate
  // soft wraps from real newlines, then verify against the selected cells.
  const quote = token.type === "blockquote";
  const logical =
    (token.type === "list" || quote) && token.raw.length > prose
      ? renderer.renderToken(token, Math.min(8192, token.raw.length * 2))
      : rendered;
  if (!quote) return {rows, source: stripTerminalSequences(logical.join("\n"))};

  // Nested quotes repeat the styled border. Never treat a literal pipe in
  // the quoted text (or in a code sample) as another level of indentation.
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
  return {rows, source, gutters: rows.map(gutter)};
}

// Pi caches transformed Markdown with expanded tabs. Restore original tabs
// only when that input still matches. The cache source precedes comment removal.
function messageSource(markdown: Markdown, source: string) {
  const input: unknown = markdown["text"];
  return typeof input === "string" && input.replaceAll("\t", "   ") === source
    ? input
    : source;
}

// The parser discards extra cells but leaves them in raw Markdown. Count
// unescaped separators after removing the optional outer edges.
function completeTable(token: Type.Static<typeof Token>) {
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

// Container raw includes children Pi doesn't paint, including definitions,
// removed comments and discarded cells. Check the entire subtree before
// offering the container, but keep independent code children available.
function inspectBlock(token: Block, nested: Block[]): boolean {
  if (!["list", "list_item", "blockquote"].includes(token.type))
    return safeBlock(token);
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

// A custom theme can redact part of an otherwise ordinary Markdown block.
// Only offer its transformed source if stock Pi produces the same cells.
const verified = new WeakMap<readonly string[], CopyAction>();
export function markdownAction(
  component: Component | undefined,
  rows: readonly string[],
  width: number,
): CopyAction | undefined {
  if (
    !(component instanceof Markdown) ||
    component.constructor !== Markdown ||
    component.render !== Markdown.prototype.render ||
    rows.length === 0
  )
    return;
  const rendered = component.render(width);
  const cached = verified.get(rendered);
  if (cached) return cached;
  const parsed = cachedTokens(component);
  if (!Parsed.Check(parsed)) return;
  const {source, tokens} = parsed;
  if (
    !canCopyMarkdown(source, tokens) ||
    !tokens.every((token) => inspectBlock(token, []))
  )
    return;
  const stock = new Markdown(source, 0, 0, getMarkdownTheme()).render(width);
  if (
    stock.length !== rows.length ||
    !stock.every((line, i) => line === rows[i])
  )
    return;
  const action: CopyAction = {label: "Markdown", text: source};
  verified.set(rendered, action);
  return action;
}

// Match the parser's rows in order, not by searching for code that might
// occur twice. Only remove indentation Pi also removed, never part of a tab.
function restoreCode(text: string, lines: string[], first: number) {
  const result = [];
  for (const [index, line] of text.split("\n").entries()) {
    const input = lines[first + index];
    if (input === undefined) return;
    const expanded = input.replaceAll("\t", "   ");
    const indent = expanded.length - line.length;
    if (!expanded.endsWith(line) || !input.startsWith(" ".repeat(indent)))
      return;
    result.push(input.slice(indent));
  }
  return result.join("\n");
}

function sources(
  block: Prose,
  parsed: ReturnType<typeof Parsed.Parse>,
  meta: MessageLayout,
) {
  type Source = {markdown?: string; code?: string; nested?: Block[]};
  const blocks = new Map<Block, Source>();
  if (block.streaming) return blocks;
  const source = messageSource(block.markdown, parsed.source);
  const {tokens} = parsed;
  let whole = canCopyMarkdown(source, tokens);
  const lines =
    source.includes("\t") &&
    tokens.map(({raw}) => raw).join("") ===
      parsed.source.replaceAll(/\r\n?/gu, "\n")
      ? source.split(/\r\n?|\n/gu)
      : undefined;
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
  if (whole) meta.markdown = source;
  return blocks;
}

// A container repeats its gutter on every wrap, but the code indent only
// starts logical lines. Verify both against the actual rows before mapping.
function codeColumns(
  source: string,
  rows: string[],
  prefix: string,
  indent: string,
  left: number,
  width: number,
) {
  const columns: number[] = [];
  for (const line of source.split("\n")) {
    const wrapped = wrapTextWithAnsi(
      indent + line,
      Math.max(1, width - prefix.length),
    );
    for (const [i, row] of wrapped.entries()) {
      if ((prefix + row).trimEnd() !== rows[columns.length]) return;
      columns.push(left + prefix.length + (i === 0 ? indent.length : 0));
    }
  }
  if (columns.length === rows.length) return columns;
}

function closedFence(markdown: string) {
  const marker = /^ {0,3}(`{3,}|~{3,})/u.exec(markdown)?.[1];
  const closing = /\n {0,3}(`{3,}|~{3,})$/u.exec(markdown)?.[1];
  return marker !== undefined && closing?.startsWith(marker) === true;
}

// Pi leaves the delimiters in lists and quotes. Pair every rendered fence
// in parser order; extra fence-like rows make the correspondence uncertain.
function nestedCode(
  tokens: Block[] | undefined,
  rows: string[],
  left: number,
  width: number,
  indent = "  ",
) {
  if (!tokens || tokens.length === 0) return [];
  const result: NonNullable<Span["nested"]> = [];
  const plain = rows.map((row) => stripTerminalSequences(row).trimEnd());
  const fences = plain.flatMap((row, i) =>
    /^[ │]*(?:(?:[-+*]|\d+[.)]) (?:\[[ xX]\] )?[ │]*)?```/u.test(row)
      ? [i]
      : [],
  );
  if (fences.length !== tokens.length * 2) return [];
  for (const [i, token] of tokens.entries()) {
    const open = fences[2 * i];
    const close = fences[2 * i + 1];
    if (open === undefined || close === undefined) return [];
    const border = plain[close];
    const start = plain[open];
    if (
      !border ||
      !start ||
      !/^[ │]*```$/u.test(border) ||
      start.slice(border.length - 3) !== "```" + (token.lang ?? "")
    )
      return [];
    const source = token.text;
    const markdown = token.raw.trimEnd();
    if (!source || !safeBlock(token) || !closedFence(markdown)) continue;
    const columns = codeColumns(
      source,
      plain.slice(open + 1, close),
      border.slice(0, -3),
      indent,
      left,
      width,
    );
    if (columns) result.push({at: open + 1, columns, source, markdown});
  }
  return result;
}

// Check the whole inline sequence against Pi's logical text. Content alone
// cannot distinguish a code span from an identical path elsewhere in prose.
function inlineCode(token: Block, source: string | undefined) {
  if (
    !source ||
    !token.raw.includes("`") ||
    (token.type !== "paragraph" && token.type !== "heading")
  )
    return;
  const spans: NonNullable<Span["inline"]> = [];
  let text =
    token.type === "heading" ? (/^#{3,6} /u.exec(source)?.[0] ?? "") : "";
  function visit(parent: Block): boolean {
    const children: unknown = Reflect.get(parent, "tokens");
    if (!Children.Check(children)) return false;
    for (const child of children) {
      if (child.type === "br") text += "\n";
      else if (child.type === "codespan" && child.text) {
        const start = text.length;
        text += child.text;
        spans.push({start, end: text.length, raw: child.raw});
      } else if (Reflect.has(child, "tokens")) {
        if (!visit(child)) return false;
        if (
          child.type === "link" &&
          child.href &&
          !getCapabilities().hyperlinks &&
          child.text !== child.href
        )
          text += ` (${child.href})`;
      } else if (child.text === undefined) {
        return false;
      } else {
        text += child.text;
      }
    }
    return true;
  }
  if (visit(token) && text === source && spans.length > 0) return spans;
}

// Use Pi's parsed destinations, not control sequences found in arbitrary
// output. A link can appear in a table cell or inside a list or quote.
function collectLinks(token: Block, links: Block[]) {
  if (token.type === "link") {
    if (token.raw !== token.href) links.push(token);
    return;
  }
  if (token.type === "table" && Table.Check(token)) {
    for (const cell of [...token.header, ...token.rows.flat()])
      for (const child of cell.tokens) collectLinks(child, links);
    return;
  }
  const children: unknown = Reflect.get(
    token,
    token.type === "list" ? "items" : "tokens",
  );
  if (Children.Check(children))
    for (const child of children) collectLinks(child, links);
}

// Preserve the structure of a fully selected list or table. If a link also
// occurs literally (for example in code), prefer visible cells to guessing.
function labelledBlock(markdown: string, links: Block[]) {
  let result = "";
  let offset = 0;
  for (const {raw, text} of links) {
    if (!text || raw.includes("\n") || raw === markdown) return;
    const start = markdown.indexOf(raw, offset);
    if (start < 0 || markdown.lastIndexOf(raw) !== start) return;
    result += markdown.slice(offset, start) + text;
    offset = start + raw.length;
  }
  return result + markdown.slice(offset);
}

// A continuation starts directly below the previous part. Only an actual
// block separator or the message's own top padding is available.
function placement({first, role}: Prose, offset: number) {
  return {offset, paddingAbove: offset > 0 || (first && role !== "progress")};
}

function proseCopy(
  token: Block,
  markdown: string | undefined,
  rows: string[],
  source: string | undefined,
  {local, markdown: whole}: MessageLayout,
  position: ReturnType<typeof placement>,
): Pick<Span, "markdown" | "inline"> {
  if (!markdown || token.type === "code") return {markdown};
  const quote = token.type === "blockquote";
  if (quote && whole !== markdown)
    local.push({
      label: "quoted Markdown",
      text: markdown,
      ...position,
    });
  const links: Block[] = [];
  if (markdown.includes("[") || markdown.includes("<"))
    collectLinks(token, links);
  const urls = new Set<string>();
  for (const {href: url, text} of links) {
    if (
      !url ||
      !text ||
      urls.has(url) ||
      /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(url)
    )
      continue;
    if (
      getCapabilities().hyperlinks &&
      !rows.some((row) => row.includes(`\u001B]8;;${url}\u001B\\`))
    )
      continue;
    urls.add(url);
    local.push({label: "URL", text: url, ...position});
  }
  const inline = inlineCode(token, source);
  const onlyCode = inline?.length === 1 && inline[0]?.raw === markdown;
  if (quote || onlyCode) return {inline};
  return {markdown: labelledBlock(markdown, links), inline};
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
) {
  const {role, first} = block;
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
  const {bg, codeBg} = surfaces(theme)[role];
  const marker = theme.style(MARKERS[role], {
    fg: "accent",
    bold: user,
    inverse: focused,
  });
  const blocks = sources(block, parsed, meta);
  meta.end = progress ? width - 2 : Math.floor((width + prose) / 2);
  const panel = (line: string) => (bg ? fill(theme, line, width, bg) : line);
  const lines: string[] = [];
  const nativeBlocks = renderedBlocks(block.markdown);
  const render = (token: Block) => {
    const key = nativeBlocks?.get(token.raw);
    const nativeBlock =
      typeof key === "object" && key !== null ? key : undefined;
    const cached = nativeBlock && streamingBlocks.get(nativeBlock);
    // The surface identity tracks both the resolved theme and the role's
    // inset. Rebuild placement and copy metadata even on the final frame.
    if (
      cached?.token === token &&
      cached.width === width &&
      cached.codeBg === codeBg
    )
      return cached.rendered;
    const rendered = renderBlock(
      renderer,
      token,
      theme,
      codeBg,
      prose,
      width - 4,
    );
    if (block.streaming && nativeBlock) {
      streamingBlocks.set(nativeBlock, {token, width, codeBg, rendered});
    }
    return rendered;
  };
  for (const token of parsed.tokens) {
    if (token.type === "space") continue;
    const {rows, source, gutters} = render(token);
    if (rows.length === 0) {
      continue;
    }
    if (lines.length > 0) {
      lines.push(panel(""));
    }
    const {code, markdown, nested} = blocks.get(token) ?? {};
    const position = placement(block, lines.length);
    if (code) meta.local.push({label: "code", text: code, ...position});
    const copy = proseCopy(token, markdown, rows, source, meta, position);
    // The marker hangs outside the reading column. Only a block that needs
    // the extra space moves its left edge, and all its rows move together.
    const size =
      token.type === "table" || token.type === "code"
        ? rows.reduce((max, row) => Math.max(max, visibleWidth(row)), prose)
        : prose;
    const left = progress ? PROGRESS_INDENT : readingInset(width, size);
    const commands = nestedCode(
      nested,
      rows,
      left,
      prose,
      renderer.theme.codeBlockIndent,
    );
    for (const command of commands) {
      meta.local.push({
        label: "code",
        text: command.source,
        offset: lines.length + command.at,
      });
    }
    meta.spans.push({
      nested: commands,
      at: lines.length,
      left: left + Number(token.type === "code"),
      gutters,
      height: rows.length,
      kind: token.type,
      source: code ?? source,
      ...copy,
    });
    const gutter = " ".repeat(left - 2);
    for (const row of rows) {
      const leading = first && lines.length === 0;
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

export function message(
  block: Prose,
  theme: Theme,
  focused: boolean,
  meta: MessageLayout,
): Component {
  const {markdown, role, padding} = block;
  return {
    invalidate() {
      markdown.invalidate();
    },
    render(width) {
      const prose = proseWidth(role, width);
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
      // A resize can change only the wide column. Refresh Pi's weak token
      // cache if it was collected while its prose-width rows stayed valid.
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
      );
      markPrompt(lines, block);
      layouts.set(native, {
        block,
        width,
        colors: theme.colors,
        lines,
        focused,
        meta,
      });
      return lines;
    },
  };
}
