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

function replacement(lines: readonly Line[], index: number, added: boolean) {
  const pair = added ? index - 1 : index;
  if (
    lines[pair]?.sign === "-" &&
    lines[pair + 1]?.sign === "+" &&
    lines[pair - 1]?.sign !== "-" &&
    lines[pair + 2]?.sign !== "+"
  ) {
    return lines[added ? pair : pair + 1]?.text;
  }
}

// Compare whole words and slice the highlighted result by terminal columns.
function emphasize(styled: string, text: string, other: string, theme: Theme) {
  const a = Array.from(SEGMENTER.segment(text), (part) => part.segment);
  const b = Array.from(SEGMENTER.segment(other), (part) => part.segment);
  let start = 0;
  let end = 0;
  const length = Math.min(a.length, b.length);
  while (start < length && a[start] === b[start]) start++;
  while (end < length - start && a.at(-1 - end) === b.at(-1 - end)) end++;
  if (start + end === 0 || start + end === a.length) return styled;
  const left = visibleWidth(a.slice(0, start).join(""));
  const right = visibleWidth(a.slice(0, a.length - end).join(""));
  return (
    sliceByColumn(styled, 0, left, true) +
    theme.underline(sliceByColumn(styled, left, right - left, true)) +
    sliceByColumn(styled, right, visibleWidth(text) - right, true)
  );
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
  const language = getLanguageFromPath(path);
  const rows: string[] = [];
  for (const [index, line] of lines.entries()) {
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
    let content = highlightCode(text, language)[0] ?? text;
    const other = replacement(lines, index, added);
    if (other !== undefined) {
      content = emphasize(content, text, other, theme);
    }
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
