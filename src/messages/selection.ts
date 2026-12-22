import {
  type Component,
  sliceByColumn,
  stripTerminalSequences,
  visibleWidth,
} from "@earendil-works/pi-tui";
import {plain, withoutLinks} from "./copy.js";

/**
 * Where a logical block sits in the rendered rows.
 *
 * Renderers know which cells are gutters and where a block starts. The rows
 * themselves stay in Pi's document.
 */
export type Span = {
  at: number;
  height: number;
  left: number;
  kind?: string;
  source?: string;
  markdown?: string;
  gutters?: number[];
  underline?: boolean;
  headingLabel?: {left: number; text: string};
  inline?: {start: number; end: number; raw: string}[];
  nested?: {
    at: number;
    columns: number[];
    source: string;
    markdown: string;
  }[];
};

export type SelectionFrame = {
  top: number;
  width: number;
  rows: readonly string[];
  divider?: number;
  spans: (Span & {owner: Component})[];
};

/**
 * Whether the selected rows now hold something else.
 *
 * Pi pins a drag to numeric document cells, and a resize or fold can put
 * another occurrence of the same text there, so this compares owners as well as
 * visible rows. Style changes and output below the selection don't count.
 */
export function moved(
  previous: SelectionFrame,
  next: SelectionFrame,
  first: number,
  last: number,
) {
  if (last < previous.top && last < next.top) return false;
  if (previous.width !== next.width || previous.top !== next.top) return true;

  const start = Math.max(0, first - next.top);
  const end = last - next.top;
  for (let i = start; i <= end; i++) {
    const a = previous.rows[i];
    const b = next.rows[i];
    if (
      a === undefined ||
      b === undefined ||
      (a !== b && stripTerminalSequences(a) !== stripTerminalSequences(b))
    ) {
      return true;
    }
  }

  const overlaps = (span: Span) =>
    span.at <= end && span.at + span.height > start;
  const old = previous.spans.filter(overlaps);
  const current = next.spans.filter(overlaps);

  return (
    old.length !== current.length ||
    old.some((span, index) => {
      const other = current[index];
      return (
        !other ||
        span.owner !== other.owner ||
        span.at !== other.at ||
        span.left !== other.left ||
        span.kind !== other.kind ||
        span.markdown !== other.markdown
      );
    })
  );
}

// ─── Matching source ───

/** Allow ordinary color differences but not redactions or concealed text. */
export function sameContent(rows: string[], stock: string[]) {
  return (
    rows.length === stock.length &&
    rows.every((row, i) => {
      const expected = stock[i];
      if (row === expected) return true;
      return (
        expected !== undefined &&
        plain(withoutLinks(row)) === stripTerminalSequences(expected)
      );
    })
  );
}

type Columns = {start: number; end: number};
type Row = {
  left: number;
  text: string;
  before?: string;
  tabs?: number[];
  offset?: number;
  sourceAt?: number;
};

function expandTabs(line: string) {
  const tabs: number[] = [];
  const text = line.replaceAll("\t", (_, index: number) => {
    tabs.push(index + tabs.length * 2);
    return "   ";
  });
  return {text, tabs};
}

function restoreTabs(text: string, tabs: number[], from: number) {
  if (text.length < 3) return text;

  let result = text;
  for (let i = tabs.length - 1; i >= 0; i--) {
    const tab = tabs[i];
    if (tab === undefined) continue;
    const at = tab - from;
    if (at < 0) break;
    if (at + 3 <= text.length) {
      result = result.slice(0, at) + "\t" + result.slice(at + 3);
    }
  }

  return result;
}

/**
 * Matches rows to their source.
 *
 * Only consecutive matches count, because searching ahead could find a repeated
 * line. A wrap may drop spaces, split a word or add a list's hanging indent.
 */
function matchRows(rows: Row[], {source, kind}: Pick<Span, "source" | "kind">) {
  if (source === undefined) return;

  const lines = source.split(/\r\n?|\n/u);
  let index = 0;
  let offset = 0;
  let line = expandTabs(lines[0] ?? "");
  let lineStart = 0;
  const mapped: Row[] = [];
  let verified = 0;

  for (const row of rows) {
    if (index >= lines.length) break;

    let {text, left} = row;
    let before = "\n";
    if (offset > 0) {
      const gap = /^ */u.exec(line.text.slice(offset))?.[0] ?? "";
      before = restoreTabs(gap, line.tabs, offset);
      offset += gap.length;
      left += text.length - text.trimStart().length;
      text = text.trimStart();
    }

    if ((!text && line.text.trim()) || !line.text.startsWith(text, offset)) {
      break;
    }

    mapped.push({
      text,
      left,
      before,
      tabs: line.tabs,
      offset,
      sourceAt: lineStart + offset,
    });
    offset += text.length;

    if (!line.text.slice(offset).trim()) {
      verified = mapped.length;
      lineStart += line.text.length + 1;
      index++;
      offset = 0;
      line = expandTabs(lines[index] ?? "");
    }
  }

  if (index === lines.length && verified === rows.length) return mapped;

  // Tool results can end early or append a warning. Keep the complete logical
  // lines before the first mismatch, without trying to match again further
  // down.
  if (kind === undefined) {
    return mapped.slice(0, verified).concat(rows.slice(verified));
  }
}

function fragment(row: Row, columns: Columns) {
  const start = Math.max(0, columns.start - row.left);
  const size = columns.end - row.left - start;
  if (size <= 0) return "";

  const text = sliceByColumn(row.text, start, size, true);
  if (!row.tabs || row.tabs.length === 0) return text;
  // Tab offsets index the input string, not terminal cells.
  return restoreTabs(
    text,
    row.tabs,
    (row.offset ?? 0) + sliceByColumn(row.text, 0, start, true).length,
  );
}

function content(row: Row, table: boolean) {
  if (!table) return row.text.trim();
  if (/^[┌├└]/u.test(row.text)) return "";
  return row.text.replaceAll(/^[ │]+|[ │]+$/gu, "");
}

function covered(
  rows: Row[],
  table: boolean,
  code: boolean,
  columns: (i: number) => Columns | undefined,
) {
  let found = false;

  for (const [i, row] of rows.entries()) {
    const text = code ? row.text : content(row, table);
    if (!code && !text) continue;

    const selection = columns(i);
    if (!selection) return false;
    if (!text) continue;

    const start =
      row.left + visibleWidth(row.text.slice(0, row.text.indexOf(text)));
    if (selection.start > start || selection.end < start + visibleWidth(text)) {
      return false;
    }
    found = true;
  }

  return found;
}

// ─── Copied text ───

export function quoteContents(markdown: string) {
  return markdown.replaceAll(/^ {0,3}>[ \t]?/gmu, "");
}

type Piece = {
  text: string;
  before?: string;
  standalone?: string;
  sourceAt?: number;
};

function joinPieces(parts: Piece[]) {
  return parts
    .map(({text, before}, index) =>
      index === 0 ? text : (before ?? "\n") + text,
    )
    .join("");
}

function blockPieces(
  span: Span,
  lines: readonly string[],
  columns: (i: number) => Columns | undefined,
): Piece[] {
  const visible: Row[] = lines.map((line, i) => {
    const left = span.left + (span.gutters?.[i] ?? 0);
    return {left, text: stripTerminalSequences(line).slice(left).trimEnd()};
  });

  const table =
    span.kind === "table" && visible[0]?.text.startsWith("┌") === true;
  const matched = matchRows(visible, span);
  const rows = matched ?? visible;

  if (span.kind === "code") return codePieces(rows, matched && span, columns);
  if (span.markdown && covered(rows, table, false, columns)) {
    const text = span.markdown;
    return span.kind === "blockquote"
      ? [{text, standalone: quoteContents(text)}]
      : [{text}];
  }

  const parts = fragments(span, rows, visible, table, columns);
  if (table || !matched || !span.inline || !span.source) return parts;
  return inlinePieces(span.source, span.inline, parts);
}

/**
 * Restores complete code spans when the selected characters match the logical
 * line.
 *
 * The position comes from the actual drag, because the same text can occur
 * twice.
 */
function inlinePieces(
  source: string,
  inline: NonNullable<Span["inline"]>,
  parts: Piece[],
) {
  const start = parts[0]?.sourceAt;
  if (start === undefined) return parts;

  let text = joinPieces(parts);
  const end = start + text.length;
  if (source.slice(start, end) !== text) return parts;

  for (const code of inline.toReversed()) {
    if (code.start < start || code.end > end) continue;
    const before = text.slice(0, code.start - start);
    const after = text.slice(code.end - start);
    text = before + code.raw + after;
  }

  return [{text}];
}

function fragments(
  span: Span,
  rows: Row[],
  visible: Row[],
  table: boolean,
  columns: (i: number) => Columns | undefined,
) {
  const parts: Piece[] = [];
  let next = 0;
  let skip = 0;

  for (const [i, row] of rows.entries()) {
    if (i < skip) continue;

    const nested = span.nested?.[next];
    if (nested && i === nested.at - 1) {
      next++;
      const body = nestedPieces(nested, visible, columns);
      if (body) {
        skip = nested.at + nested.columns.length + 1;
        parts.push(...body);
        continue;
      }
    }

    const range = columns(i);
    if (!range || (table && !content(row, true))) continue;
    let text = fragment(row, range);
    if (span.kind === "header") text = text.trim().replaceAll(/ {2,}/gu, " ");

    const part: Piece = {text, before: row.before};
    if (span.inline && row.sourceAt !== undefined) {
      const prefix = Math.max(0, range.start - row.left);
      part.sourceAt =
        row.sourceAt + sliceByColumn(row.text, 0, prefix, true).length;
    }

    // Restore syntax at the original cell offsets before removing table borders.
    if (table) {
      if (span.inline && span.source) {
        text = joinPieces(inlinePieces(span.source, span.inline, [part]));
      }
      part.text = text
        .split("│")
        .map((cell) => cell.trim())
        .join("\t")
        .trim();
    }

    parts.push(part);
  }

  return parts;
}

function nestedPieces(
  code: NonNullable<Span["nested"]>[number],
  rows: Row[],
  columns: (i: number) => Columns | undefined,
) {
  const {at, source} = code;
  if (!code.columns.some((_, i) => columns(at + i))) return;

  const visible = code.columns.map((left, i) => {
    const row = rows[at + i];
    return {left, text: row ? row.text.slice(left - row.left) : ""};
  });

  const body = matchRows(visible, {source, kind: "code"});
  if (body) return codePieces(body, code, (i) => columns(at + i));
}

function codePieces(
  rows: Row[],
  verified: Pick<Span, "markdown" | "source"> | undefined,
  columns: (i: number) => Columns | undefined,
): Piece[] {
  if (
    verified?.markdown &&
    verified.source &&
    covered(rows, false, true, columns)
  ) {
    return [
      {
        text: verified.markdown,
        standalone: verified.source.replace(/\n+$/u, ""),
      },
    ];
  }

  return rows.flatMap((row, i) => {
    const range = columns(i);
    return range ? [{text: fragment(row, range), before: row.before}] : [];
  });
}

export function selectedText(
  frame: SelectionFrame,
  first: number,
  last: number,
  columns: (line: string, row: number) => Columns,
) {
  const {rows, top} = frame;
  if (first < top || last >= top + rows.length) return;

  const parts: Piece[] = [];
  let row = first - top;

  function plainUntil(end: number) {
    while (row < end) {
      if (row === frame.divider) {
        row++;
        continue;
      }

      const line = rows[row] ?? "";
      const {start, end: right} = columns(line, top + row);
      const text = sliceByColumn(line, start, Math.max(0, right - start), true);
      parts.push({text: stripTerminalSequences(text).trimEnd()});
      row++;
    }
  }

  for (const span of frame.spans) {
    const end = span.at + span.height;
    if (end <= row) continue;
    if (top + span.at > last) break;

    plainUntil(span.at);
    const contentEnd = span.underline ? end - 1 : end;
    const block = blockPieces(span, rows.slice(span.at, contentEnd), (i) => {
      const y = span.at + i;
      if (top + y < first || top + y > last) return;
      return columns(rows[y] ?? "", top + y);
    });
    for (const piece of block) parts.push(piece);
    row = end;
  }

  plainUntil(last - top + 1);

  const start = parts.findIndex(({text}) => text.trim());
  const finish = parts.findLastIndex(({text}) => text.trim());

  // Pi distinguishes an empty selection from no selection. Returning undefined
  // here would make Ctrl+X copy the last assistant message instead.
  if (start < 0) return "";
  if (start === finish) return parts[start]?.standalone ?? parts[start]?.text;
  return joinPieces(parts.slice(start, finish + 1));
}
