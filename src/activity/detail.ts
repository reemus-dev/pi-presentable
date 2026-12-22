import {
  getMarkdownTheme,
  highlightCode,
  type Theme,
} from "@earendil-works/pi-coding-agent";
import {
  Markdown,
  stripTerminalSequences,
  Text,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import type {
  NoticePresentation,
  StructuredDetail,
  ToolDetail,
  ToolPresentation,
} from "../api.js";
import {bodyText, outputText} from "../messages/copy.js";
import {markdownAction, markdownSpans} from "../messages/messages.js";
import type {Span} from "../messages/selection.js";
import type {Body, Detail} from "./activity.js";
import {renderEdit, renderWrite} from "./changes.js";
import {reportDetailFailure} from "./registry.js";

type Render = NonNullable<Body["detail"]>;

export function counts(detail?: ToolDetail) {
  if (detail?.kind !== "diff") return;
  let added = 0;
  let removed = 0;
  for (const line of detail.lines) {
    if (line.kind === "added") added++;
    if (line.kind === "removed") removed++;
  }
  return {added, removed};
}

function fields(
  detail: Extract<StructuredDetail, {kind: "fields"}>,
  width: number,
  theme: Theme,
  inherit: boolean,
) {
  const gap = "  ";
  const labels = detail.rows.map((row) =>
    outputText(row.label).replaceAll(/\s+/gu, " "),
  );
  const column = labels.reduce(
    (max, item) => Math.max(max, visibleWidth(item)),
    0,
  );
  const size = Math.min(column, Math.floor(width / 3));
  const indent = " ".repeat(size + gap.length);
  const rows: string[] = [];
  const spans: Span[] = [];
  function append(value: string, prefix?: string, padding = indent) {
    const room = Math.max(1, width - padding.length);
    const source = outputText(value);
    const lines = wrapTextWithAnsi(source.replaceAll("\t", "   "), room);
    spans.push({
      at: rows.length,
      height: lines.length,
      left: 0,
      source: stripTerminalSequences(prefix ?? "") + source,
      gutters: lines.map((_, i) => (i === 0 && prefix ? 0 : padding.length)),
    });
    for (const [i, line] of lines.entries()) {
      const text = theme.fg(prefix ? "toolOutput" : "dim", line);
      const left = i === 0 && prefix ? prefix : padding;
      rows.push(truncateToWidth(left + text, width));
    }
  }
  for (const [i, row] of detail.rows.entries()) {
    const prior = detail.rows[i - 1];
    if (prior && (row.title || row.detail || prior.title || prior.detail)) {
      rows.push("");
    }
    if (row.title) append(row.title);
    const label = truncateToWidth(labels[i] ?? "", size);
    const prefix =
      theme.fg("muted", label) +
      " ".repeat(Math.max(0, size - visibleWidth(label))) +
      gap;
    append(row.value, prefix);
    if (row.detail) append(row.detail);
  }
  if (detail.footer) append(detail.footer, undefined, "  ");
  const action = inherit ? bodyText(rows) : undefined;
  return {rows, gutter: 0, spans, action};
}

function format(
  detail: StructuredDetail,
  width: number,
  theme: Theme,
  inherit: boolean,
  showLinkUrls: boolean,
): Detail {
  if (detail.kind === "fields") return fields(detail, width, theme, inherit);
  if (detail.kind === "diff") {
    // Display lines aren't a patch. Only the presenter knows the copy source.
    return renderEdit(detail.lines, detail.path, width, theme);
  }
  const source = outputText(detail.text);
  if (detail.kind === "markdown") {
    const style = {...getMarkdownTheme(), showLinkUrls};
    const markdown = new Markdown(source, 0, 0, style);
    const rows = markdown.render(width);
    return {
      rows,
      spans: markdownSpans(markdown, rows, width),
      gutter: 0,
      action: inherit
        ? (markdownAction(markdown, rows, width, style) ?? bodyText(rows))
        : undefined,
    };
  }
  const action =
    inherit && source ? {label: "displayed text", text: source} : undefined;
  if (detail.kind === "text") {
    const text = new Text(
      detail.tone ? theme.fg(detail.tone, source) : source,
      0,
      0,
    );
    return {rows: text.render(width), gutter: 0, source, action};
  }
  if (detail.path !== undefined) {
    return {
      ...renderWrite(source, detail.path, width, theme, detail.language),
      action,
    };
  }
  const trimmed = source.trimEnd();
  const code = trimmed.replaceAll("\t", "   ");
  const lines = detail.language
    ? highlightCode(code, detail.language)
    : code.split("\n");
  return {
    rows: lines.flatMap((line) => wrapTextWithAnsi(line, width)),
    gutter: 0,
    source: trimmed,
    action,
  };
}

const formatted = new WeakMap<
  StructuredDetail,
  {width: number; inherit: boolean; showLinkUrls: boolean; body?: Detail}
>();

/** Formatting, including highlighting and Markdown parsing, waits for expansion. */
export function structuredDetail(
  detail: StructuredDetail,
  theme: Theme,
  inherit: boolean,
): Render {
  return (width, _owned, showUrls) => {
    const showLinkUrls = detail.kind === "markdown" && showUrls?.() === true;
    // Resolution supplies a fresh snapshot on a theme change. Siblings can
    // share a detail but choose different copy policies.
    const cached = formatted.get(detail);
    if (
      cached?.width === width &&
      cached.inherit === inherit &&
      cached.showLinkUrls === showLinkUrls
    ) {
      return cached.body;
    }
    let body;
    try {
      body = format(detail, width, theme, inherit, showLinkUrls);
    } catch {
      reportDetailFailure(detail);
    }
    formatted.set(detail, {width, body, inherit, showLinkUrls});
    return body;
  };
}

/** Inherit only what is still visible after replacing a native heading or body. */
export function decorateBody(
  body: Body,
  description: ToolPresentation | NoticePresentation,
  render?: Body["detail"],
): Body {
  const {copy, target, detail} = description;
  const native = !detail || detail.kind === "native";
  // Native title actions exist only on expansion. Do not offer an old title
  // once either target override has replaced it.
  const shown = description.expandedTarget ?? target;
  const inherit = native && (shown === undefined || shown === body.target);
  const content = native ? body.detail : render;
  return {
    target: target ?? body.target,
    actions: copy?.slice() ?? (inherit ? body.actions : []),
    detail:
      native && copy && content
        ? (width, expanded) => {
            const rendered = content(width, expanded);
            return rendered && {...rendered, action: undefined};
          }
        : content,
  };
}
