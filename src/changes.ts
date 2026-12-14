import {
  getLanguageFromPath,
  highlightCode,
  type Theme,
} from "@earendil-works/pi-coding-agent";
import {
  mixColors,
  replaceControlCharacters,
  sliceByColumn,
  stripTerminalSequences,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";

type Line = {
  old: string;
  next: string;
  sign: string;
  text: string;
  source: string;
};

function clean(text: string) {
  return replaceControlCharacters(
    stripTerminalSequences(text).replaceAll("\t", "   "),
  );
}

// Pi numbers context on the old side, additions on the new side. Skipped
// context advances both equally, so the running difference survives gaps.
export function parseEdit(diff: string) {
  const lines: Line[] = [];
  let added = 0;
  let removed = 0;
  for (const row of diff.split("\n")) {
    if (row.trim() === "...") {
      lines.push({old: "", next: "", sign: " ", text: "…", source: "…"});
      continue;
    }
    const match = /^([ +-]) *(\d+) (.*)$/u.exec(row);
    if (!match) return;
    const [, sign = "", number = "", text = ""] = match;
    const old = sign === "+" ? "" : number;
    let next = "";
    if (sign === "+") {
      added++;
      next = number;
    } else if (sign === "-") {
      removed++;
    } else {
      next = String(Number(number) + added - removed);
    }
    lines.push({old, next, sign, text: clean(text), source: text});
  }
  return {lines, added, removed};
}

const SEGMENTER = new Intl.Segmenter(undefined, {granularity: "word"});

// Tokenize only replacement candidates, not whole files or minified lines.
function words({text}: Line) {
  if (text.length > 2048) return [];
  return Array.from(SEGMENTER.segment(text), (part) => part.segment);
}

function commonEdges(a: string[], b: string[]) {
  let start = 0;
  let end = 0;
  const length = Math.min(a.length, b.length);
  while (start < length && a[start] === b[start]) start++;
  while (end < length - start && a.at(-1 - end) === b.at(-1 - end)) end++;
  return {start, end, score: start + end};
}

// Compare whole words and slice the highlighted result by terminal columns.
function emphasize(
  styled: string,
  tokens: string[],
  start: number,
  end: number,
  theme: Theme,
) {
  if (start + end === tokens.length) return styled;
  const left = visibleWidth(tokens.slice(0, start).join(""));
  const right = visibleWidth(tokens.slice(0, tokens.length - end).join(""));
  return (
    sliceByColumn(styled, 0, left, true) +
    theme.style(sliceByColumn(styled, left, right - left, true), {
      underline: true,
    }) +
    sliceByColumn(styled, right, Infinity, true)
  );
}

function emphasizeRun(
  removed: Line[],
  added: Line[],
  styled: Map<Line, string>,
  theme: Theme,
) {
  if (removed.length === 0 || added.length === 0) return;
  const [short, long] =
    removed.length <= added.length ? [removed, added] : [added, removed];
  const candidates = long.map((line) => ({line, tokens: words(line)}));
  let cursor = 0;
  for (const [i, line] of short.entries()) {
    const tokens = words(line);
    // Allow extra lines on either side without an all-pairs comparison.
    const last = Math.min(cursor + 4, long.length - (short.length - i));
    let best = candidates[cursor];
    if (!best) break;
    let edges = commonEdges(tokens, best.tokens);
    for (let j = cursor + 1; j <= last; j++) {
      const candidate = candidates[j];
      if (!candidate) break;
      const match = commonEdges(tokens, candidate.tokens);
      if (match.score > edges.score) {
        edges = match;
        best = candidate;
        cursor = j;
      }
    }
    cursor++;
    if (edges.score === 0) continue;
    for (const row of [{line, tokens}, best]) {
      const code = styled.get(row.line) ?? row.line.text;
      styled.set(
        row.line,
        emphasize(code, row.tokens, edges.start, edges.end, theme),
      );
    }
  }
}

function styleEdit(lines: readonly Line[], path: string, theme: Theme) {
  const language = getLanguageFromPath(path);
  const styled = new Map<Line, string>();
  // Lex each side independently, restarting at omitted context. Shared rows
  // take their syntax from the new side.
  function highlight(side: Line[]) {
    if (side.length === 0) return;
    const code = highlightCode(
      side.map((line) => line.text).join("\n"),
      language,
    );
    for (const [i, line] of side.entries())
      styled.set(line, code[i] ?? line.text);
    side.length = 0;
  }
  const before: Line[] = [];
  const after: Line[] = [];
  for (const line of lines) {
    if (!line.old && !line.next) {
      highlight(before);
      highlight(after);
    }
    if (line.old) before.push(line);
    if (line.next) after.push(line);
  }
  highlight(before);
  highlight(after);

  for (let i = 0; i < lines.length;) {
    if (lines[i]?.sign !== "-") {
      i++;
      continue;
    }
    const start = i;
    while (lines[i]?.sign === "-") i++;
    const middle = i;
    while (lines[i]?.sign === "+") i++;
    emphasizeRun(
      lines.slice(start, middle),
      lines.slice(middle, i),
      styled,
      theme,
    );
  }
  return styled;
}

export function renderEdit(
  lines: readonly Line[],
  path: string,
  width: number,
  theme: Theme,
) {
  const digits = lines.reduce(
    (size, row) => Math.max(size, row.old.length, row.next.length),
    1,
  );
  const both = width >= 2 * digits + 18;
  const gutter = both ? digits * 2 + 4 : digits + 3;
  const {toolPendingBg, toolSuccessBg, toolErrorBg} = theme.colors;
  const add = mixColors(toolPendingBg, toolSuccessBg, 0.8, "srgb");
  const remove = mixColors(toolPendingBg, toolErrorBg, 0.8, "srgb");
  const styled = styleEdit(lines, path, theme);
  const rows: string[] = [];
  for (const line of lines) {
    const {old, next, sign, text} = line;
    const numbers = both
      ? `${old.padStart(digits)} ${next.padStart(digits)}`
      : (next || old).padStart(digits);
    const added = sign === "+";
    const changed = sign !== " ";
    const color = added ? "toolDiffAdded" : "toolDiffRemoved";
    const bg = added ? add : remove;
    const marker = changed ? theme.fg(color, sign) : " ";
    const prefix = `${theme.fg("dim", numbers)} ${marker} `;
    const content = styled.get(line) ?? text;
    for (const [i, part] of wrapTextWithAnsi(
      content,
      Math.max(1, width - gutter),
    ).entries()) {
      const row = (i === 0 ? prefix : " ".repeat(gutter)) + part;
      const padding = " ".repeat(Math.max(0, width - visibleWidth(row)));
      rows.push(changed ? theme.style(row + padding, {bg}) : row);
    }
  }
  return {rows, gutter, source: lines.map((line) => line.source).join("\n")};
}

export function renderWrite(
  content: string,
  path: string,
  width: number,
  theme: Theme,
) {
  if (!content) return {rows: [theme.fg("muted", "Empty file")], gutter: 0};
  const source = content.replaceAll("\r\n", "\n").replace(/\n$/u, "");
  const lines = highlightCode(
    source.split("\n").map(clean).join("\n"),
    getLanguageFromPath(path),
  );
  const digits = String(lines.length).length;
  const rows = lines.flatMap((line, index) => {
    const number = theme.fg("dim", String(index + 1).padStart(digits));
    return wrapTextWithAnsi(line, Math.max(1, width - digits - 2)).map(
      (part, i) => (i === 0 ? `${number}  ` : " ".repeat(digits + 2)) + part,
    );
  });
  return {rows, gutter: digits + 2, source};
}
