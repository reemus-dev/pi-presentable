import {type Component, visibleWidth} from "@earendil-works/pi-tui";

type Plain = (row: string) => string | undefined;

/**
 * Finds the end of a paragraph. rpiv wraps each one in a single foreground
 * span, repeats the color on every row and closes it only on the last.
 */
function paragraphEnd(rows: readonly string[], start: number) {
  for (let i = start; i < rows.length; i++) {
    const row = rows[i] ?? "";
    if (row.endsWith("\u001B[39m") || row.endsWith("\u001B[22;39m")) {
      return i + 1;
    }
  }
  return start;
}

function questionFirst(
  rows: readonly string[],
  headers: string[],
  plain: Plain,
) {
  const lines = rows.map(plain);
  if (lines.includes(undefined)) return rows;

  const multiple = headers.length > 1;
  const column = Math.max(...headers.map(visibleWidth));
  const indent = " ".repeat(multiple ? column + 4 : 2);
  const ordered: string[][] = [];
  let next = 0;

  for (const header of headers) {
    const prefix = multiple
      ? `  ${header}${" ".repeat(column - visibleWidth(header) + 2)}`
      : "✓ ";
    const offset = lines
      .slice(next)
      .findIndex((line) => line?.startsWith(prefix));
    if (offset < 0 || (next === 0 && offset !== 0)) return rows;

    const start = next + offset;
    const question = paragraphEnd(rows, start);
    const first = lines[question];
    if (
      question === start ||
      !first?.startsWith(indent) ||
      /^[│✎]/u.test(first.trimStart())
    ) {
      return rows;
    }

    const end = paragraphEnd(rows, question);
    if (end === question) return rows;
    if (next > 0) ordered.push(rows.slice(next, start), [""]);
    ordered.push(rows.slice(question, end), rows.slice(start, question));
    next = end;
  }

  ordered.push(rows.slice(next));
  return ordered.flat();
}

function outcome(result: Component, header: string, plain: Plain) {
  const first = plain(result.render(80)[0] ?? "");
  if (first?.startsWith("✗ ")) return first.length <= 20 ? first : "✗";
  if (first?.startsWith("✓") || first?.startsWith(`  ${header} `)) return "✓";
}

/**
 * Composes rpiv's passive WidthLines pair.
 *
 * It reads only what the pair displays, so redactions and chosen previews stay.
 */
export function questionReceipt(parts: Component[], plain: Plain) {
  const [call, result] = parts;
  if (
    !call ||
    parts.length > 2 ||
    call.constructor?.name !== "WidthLines" ||
    (result && result.constructor !== call.constructor) ||
    parts.some((part) => "handleMouse" in part || "handleInput" in part)
  ) {
    return;
  }

  const title = call.render(256);
  const text = title.length === 1 ? plain(title[0] ?? "") : undefined;
  if (!text?.startsWith("Ask ") || text.endsWith("…")) return;

  const target = text.slice(4);
  const headers = target.split(" · ");
  if (headers.some((header) => !header.trim())) return;
  const note = result && outcome(result, headers[0] ?? "", plain);
  if (result && !note) return;

  return {
    target,
    note,
    rows: (width: number) =>
      questionFirst(result?.render(width) ?? [], headers, plain),
  };
}
