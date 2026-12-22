import {highlightCode, type Theme} from "@earendil-works/pi-coding-agent";
import {
  backgroundAnsi,
  type Component,
  compositeTuiLine,
  Container,
  getCapabilities,
  replaceControlCharacters,
  type ScrollView,
  sliceByColumn,
  stripTerminalSequences,
  truncateToWidth,
  type TuiMouseEvent,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import {
  type Body,
  type Call,
  changedFileCount,
  type Detail,
  groupTitle,
} from "../activity/activity.js";
import {Folds, type Header} from "../activity/folds.js";
import {validImages} from "../activity/native.js";
import type {ImageArea, ImagePreviews} from "../images/images.js";
import {type ButtonArea, buttonWidth, callButtons} from "../messages/copy.js";
import type {Span} from "../messages/selection.js";
import {DEFAULTS, type Preferences} from "../settings/settings.js";
import {ICONS} from "../theme/icons.js";
import {fill, surfaces} from "../theme/surfaces.js";
import type {Stop} from "./stops.js";

const icon = ICONS.unicode;
// ─── Text and status ───

function pad(text: string, width: number) {
  return text + " ".repeat(Math.max(0, width - visibleWidth(text)));
}

function labelColumn(calls: Call[], width: number) {
  const limit = Math.min(16, Math.floor(width / 4));
  return calls.reduce((column, call) => {
    const size = visibleWidth(call.label) + 2;
    return size <= limit ? Math.max(column, size) : column;
  }, 8);
}

function plain(text: string) {
  return replaceControlCharacters(stripTerminalSequences(text))
    .replaceAll(/\s+/gu, " ")
    .trim();
}

function compactTarget(
  path: boolean,
  text: string,
  room: number,
  buttons: number,
) {
  const width = room - buttons >= 8 ? room - buttons : room;
  const size = visibleWidth(text);
  if (size <= width) return text;
  if (width <= 1) return width === 1 ? "…" : "";

  if (!path) {
    const head = sliceByColumn(text, 0, width - 1, true);
    const space = head.lastIndexOf(" ");
    if (text[head.length] !== " " && space >= head.length * 0.75) {
      return head.slice(0, space) + " …";
    }
    return head + "…";
  }

  const tail = sliceByColumn(text, size - width + 1, width - 1, true);
  const slash = tail.search(/[/\\](?=.)/u);
  if (slash >= 0) return "…" + tail.slice(slash);

  const last = text.length - 2;
  const separator = Math.max(
    text.lastIndexOf("/", last),
    text.lastIndexOf("\\", last),
  );
  const prefix = separator >= 0 && width >= 10 ? "…" + text[separator] : "";
  const available = width - prefix.length - 1;
  const right = Math.floor(available / 2);

  return (
    prefix +
    sliceByColumn(text.slice(separator + 1), 0, available - right, true) +
    "…" +
    sliceByColumn(text, size - right, right, true)
  );
}

function stats({added, removed}: NonNullable<Call["changes"]>, theme: Theme) {
  return (
    theme.fg("toolDiffAdded", `+${added}`) +
    theme.fg("toolDiffRemoved", ` −${removed}`)
  );
}

function duration(ms: number) {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.floor(ms / 60_000)}m ${Math.floor(ms / 1000) % 60}s`;
}

function status(call: Call, theme: Theme, width: number, expanded: boolean) {
  const timeout =
    !expanded || call.timeout === undefined
      ? ""
      : theme.fg("muted", `timeout ${call.timeout}s`);
  const timed = (text: string) => [text, timeout].filter(Boolean).join("  ");

  if (call.state === "failed") {
    return timed(theme.fg("error", `${icon.failed} failed`));
  }
  if (call.state === "cancelled" || call.state === "not run") {
    return theme.fg("muted", call.state);
  }

  if (call.state !== "done") {
    const elapsed =
      call.state === "running" && call.startedAt !== undefined
        ? ` ${Math.max(0, Math.floor((Date.now() - call.startedAt) / 1000))}s`
        : "";
    return timed(theme.fg("warning", `${icon.active} ${call.state}${elapsed}`));
  }

  if (call.changes) return stats(call.changes, theme);
  if (call.note) return theme.fg("muted", plain(call.note));

  const ms = call.durationMs;
  if (ms === undefined || (!call.nested && (width < 60 || ms < 500))) {
    return timeout;
  }
  return timed(theme.fg("dim", duration(ms)));
}

function pending(call: Call) {
  return call.state === "queued" || call.state === "running";
}

function summary(
  calls: Call[],
  scope: "work" | "open" | "closed",
  theme: Theme,
) {
  const parts = [];
  const failed = calls.filter(
    (call) => call.state === "failed" && !call.checks,
  ).length;
  if (failed) parts.push(theme.fg("error", `${icon.failed} ${failed} failed`));
  if (calls.some((call) => call.checks && call.state === "failed")) {
    parts.push(theme.fg("error", `${icon.failed} checks failed`));
  }

  if (scope !== "open") {
    const nested = calls.reduce((n, call) => n + (call.nestedFailures ?? 0), 0);
    if (nested) {
      parts.push(theme.fg("error", `${icon.failed} ${nested} nested failed`));
    }
    if (scope === "work") return parts;

    if (calls.some((call) => call.checks && call.state === "done")) {
      parts.push(theme.fg("muted", `${icon.success} checks`));
    }

    const active = calls.filter(pending).length;
    if (active) {
      parts.push(theme.fg("warning", `${icon.active} ${active} active`));
    }

    const cancelled = calls.filter((call) => call.state === "cancelled").length;
    if (cancelled) parts.push(theme.fg("muted", `${cancelled} cancelled`));

    const skipped = calls.filter((call) => call.state === "not run").length;
    if (skipped) parts.push(theme.fg("muted", `${skipped} not run`));
  }

  return parts;
}

function groupTotals(
  calls: Call[],
  theme: Theme,
  width: number,
  open: boolean,
) {
  const totals = summary(calls, open ? "open" : "closed", theme);
  if (!open) {
    const edits = calls.filter(
      (tool) => tool.state === "done" && !!tool.changes,
    );
    if (edits.length === 1 && edits[0]?.changes) {
      totals.push(stats(edits[0].changes, theme));
    }
  }

  return truncateToWidth(totals.join("  "), Math.max(0, width - 20), "…");
}

// ─── State ───

export type ActivityLayout = {
  heading?: {row: number; marker: number; open: boolean};
  headers: Map<
    number,
    {
      card: Component;
      buttons?: ButtonArea;
      images?: ImageArea;
      parentIndex?: number;
      marker: number;
      bodyRows: number;
      guideRows?: number;
      expandable: boolean;
    }
  >;
  spans: (Span & {owner: Component})[];
};

type FoldedRow = {
  inputs: readonly unknown[];
  row: {
    header: string;
    left: number;
    glyph: string;
    full?: string;
    expandable: boolean;
  };
};

export type CachedActivity = {
  preferences: Preferences;
  calls: readonly Call[];
  base: number;
  flat?: boolean;
  open: boolean;
  width: number;
  colors: Theme["colors"];
  component: Component;
  meta: ActivityLayout;
};

export class ActivityState {
  readonly previews: ImagePreviews;
  // Cached mouse handlers close over this view. Pi keeps cards after unmount.
  readonly activitiesByCard = new WeakMap<Component, CachedActivity>();
  readonly foldedRows = new WeakMap<Component, FoldedRow>();
  hover: Header | {kind: "guide"; target: Header} | undefined;
  prompt = false;
  readonly folds = new Folds(
    () => this.preferences["tools.groups.defaultState"] === "expanded",
  );
  readonly expandedHere = new Set<Component>();
  bodyFocus: {card: Component; target: Component} | undefined;
  changed: Header | undefined;

  get icons() {
    return ICONS[this.preferences["icons.style"]];
  }

  constructor(
    previews: ImagePreviews,
    public preferences: Preferences = DEFAULTS,
    readonly showLinkUrls?: () => boolean,
  ) {
    this.previews = previews;
  }

  toggle(header: Header) {
    this.folds.toggle(header);
    this.changed = header;
  }
}

type ResultArea = {
  card: Component;
  at: number;
  end: number;
  left: number;
  width: number;
  content: Container;
};

// ─── Call rows ───

function marker(call: Call, symbol: string) {
  if (!symbol && (call.checks || call.kind === "tool")) return "  ";
  return symbol ? symbol + " " : "";
}

function pathRows(source: string, width: number) {
  const rows: string[] = [];
  let row = "";

  for (const part of source.split(/(?<=[/\\])/u)) {
    if (row && visibleWidth(row + part) > width) {
      rows.push(row);
      row = "";
    }
    row += part;
    if (visibleWidth(row) > width) {
      const chunks = wrapTextWithAnsi(row, width);
      row = chunks.pop() ?? "";
      rows.push(...chunks);
    }
  }

  if (row) rows.push(row);
  return rows;
}

function targetRows(
  text: string,
  target: Call["target"],
  width: number,
  next?: string,
) {
  const source = text.replaceAll("\t", "   ");
  if (
    typeof target === "object" &&
    target.kind === "path" &&
    !source.includes("\n")
  ) {
    const rows = pathRows(source, width);
    if (stripTerminalSequences(next ?? "").trim()) rows.push("");
    return rows;
  }

  const rows =
    typeof target === "object" && target.kind === "code"
      ? highlightCode(source, target.language).flatMap((line) =>
          wrapTextWithAnsi(line, width),
        )
      : wrapTextWithAnsi(source, width);

  if (stripTerminalSequences(next ?? "").trim() && !source.endsWith("\n")) {
    rows.push("");
  }
  return rows;
}

function preview(call: Call, expanded: boolean, raw: string, target: string) {
  if (!expanded) return target;
  const value = call.expandedTarget ?? call.target;
  if (typeof value === "object" && value.kind === "code" && raw === target) {
    return highlightCode(target, value.language).join("");
  }

  if ("view" in call && raw !== target) return "";

  return target;
}

function shownTarget(call: Call, body: Body, open: boolean) {
  return open ? (call.expandedTarget ?? body.target) : body.target;
}

function callRow(
  theme: Theme,
  state: ActivityState,
  call: Call,
  body: Body,
  width: number,
  indent: number,
  labelWidth: number,
  requested: boolean,
) {
  const {card, label, icon: symbol, color} = call;
  // A header-only row can reveal a clipped target, but has no body to
  // replace the heading or explain a failure, even during search.
  const hasBody = hasDetail(call);
  const expanded = requested && hasBody;
  const space =
    buttonWidth(body.actions, call.openPath) ||
    (expanded && "view" in call ? 5 : 0);
  const right = status(call, theme, width, expanded);
  const shown = shownTarget(call, body, expanded);
  const value = typeof shown === "string" ? shown : shown.text;
  const path = typeof shown === "object" && shown.kind === "path";

  // Only the painted string and geometry are cached. The preview and actions
  // can change even when a card keeps its identity, so the current renderer
  // supplies them every time.
  const inputs = [
    state.icons,
    width,
    indent,
    labelWidth,
    call.failure,
    call.checks,
    call.nested,
    hasBody,
    theme.colors,
    symbol,
    color,
    path,
    label,
    value,
    space,
    right,
  ];

  const cacheable = !requested;
  const cached = cacheable ? state.foldedRows.get(card) : undefined;
  if (cached && inputs.every((input, i) => input === cached.inputs[i])) {
    return cached.row;
  }

  const end = truncateToWidth(right, Math.max(0, width - indent - 9));
  const left = Math.max(0, width - 3 - visibleWidth(end));
  const glyph = left - indent >= 18 ? marker(call, symbol) : "";
  // Mixing indexed colors would replace the user's terminal palette with RGB.
  const verbLabel = theme.fg(
    color,
    glyph + pad(label + " ", left - indent >= 18 ? labelWidth : 0),
  );

  const raw = stripTerminalSequences(value).replaceAll("\r\n", "\n");
  const room = left - indent - 2 - visibleWidth(verbLabel);

  const failure = failurePreview(call, expanded);
  const reserve = failure
    ? Math.max(0, Math.min(20, room - space - 16, visibleWidth(failure) + 2))
    : 0;

  const target = compactTarget(
    path,
    replaceControlCharacters(raw).replaceAll(/\s+/gu, " "),
    room,
    space + reserve,
  );

  const full = raw === target ? undefined : raw;
  const expandable = hasBody || !!full;

  const caret =
    (requested ? state.icons.expanded : state.icons.collapsed) + " ";
  const prefix =
    " " + (expandable ? theme.fg("muted", caret) : "  ") + verbLabel;
  const subtitle = preview(call, expanded, raw, target);
  const available = room - visibleWidth(subtitle) - space - 2;
  const reason =
    failure && available >= 6
      ? theme.fg("muted", "  " + truncateToWidth(failure, available, "…"))
      : "";

  const roomForLabel = left - indent + 1;
  const header =
    pad(
      truncateToWidth(prefix + subtitle + reason, roomForLabel),
      roomForLabel,
    ) +
    " " +
    end;

  const row = {
    header,
    left,
    glyph,
    full,
    expandable,
  };
  if (cacheable) state.foldedRows.set(card, {inputs, row});
  return row;
}

function opensWithImages(call: Call) {
  return (
    (call.kind === "section" && !!call.images) ||
    ((call.kind === "section" || call.nested === true) &&
      call.imagesInChildren === true)
  );
}

function hasDetail(call: Call) {
  return (
    ("view" in call ? !call.headerOnly : !!call.detail) ||
    !!call.children ||
    !!call.images
  );
}

function failurePreview(call: Call, expanded: boolean) {
  if (expanded || call.state !== "failed" || !call.failure) return "";
  return plain(call.failure);
}

function foldedPreview(
  call: Call,
  full: string | undefined,
  prompt: boolean,
  theme: Theme,
  width: number,
): {input?: string; detail?: Detail} {
  if (call.nested || call.target === undefined || call.children) return {};
  if (!pending(call)) return {};
  if (prompt) return {input: full};

  const {tail, startedAt} = call;
  if (
    call.state !== "running" ||
    startedAt === undefined ||
    Date.now() - startedAt < 2000 ||
    !tail ||
    tail.length === 0
  ) {
    return {};
  }

  return {
    detail: {
      rows: tail.map((line) =>
        theme.fg("muted", truncateToWidth(line, Math.min(88, width), "…")),
      ),
      gutter: 0,
    },
  };
}

/** Verify the entire visible body before replacing any of Pi's card. */
function prepare(
  call: Call,
  open: boolean,
  room: number,
  {expandedHere: owned, showLinkUrls}: ActivityState,
) {
  const body = "view" in call ? call.view(open, owned) : call;
  if (!body) {
    owned.delete(call.card);
    return;
  }
  const render = open ? body.detail : call.compact;
  const detail = render?.(room, owned, showLinkUrls);
  if (!render || detail) return {body, detail};
  // The whole card, including its expansion control, returns to Pi.
  owned.delete(call.card);
  if (call.kind === "section" || call.nested) {
    // A synthetic child has no native card to fall back to.
    return {body, detail: {rows: ["Detail unavailable"], gutter: 0}};
  }
}

// ─── Pointer ───

export function paintHover(
  screen: string[],
  theme: Theme,
  state: ActivityState,
  stops: readonly Stop[],
  viewport: ScrollView,
  width: number,
) {
  const hover = state.hover;
  if (!hover || hover.kind === "guide") return;

  const {scrollTop: top, viewportHeight: height} = viewport;
  const {card, kind} = hover;
  const index = stops.findIndex(
    (stop) => stop.card === card && stop.kind === kind,
  );
  const stop = stops[index];
  if (!stop) return;

  const start = stop.row - top;
  const {hover: bg, expanded} = surfaces(theme);
  const expandedAnsi = backgroundAnsi(expanded, theme.getColorMode());
  const left = (stop.marker ?? 1) - 1;

  // Pi paints the scrollbar before this pass. In auto mode it overlays the last
  // cell, while in always mode it reserves that cell even during layout.
  const room = width - Number(viewport.isScrollbarVisible) - left;

  if (start >= 0 && start < height) {
    const y = start;
    const line = screen[y];
    if (!line) return;

    const row = sliceByColumn(line, left, room, true);
    if (stripTerminalSequences(row).trimStart().startsWith(icon.focus)) return;

    const tinted = fill(theme, row.replaceAll(expandedAnsi, ""), room, bg);
    screen[y] = compositeTuiLine(line, tinted, left, room, width);
  }
}

function activityMouse(
  state: ActivityState,
  expandAll: boolean,
  results: ResultArea[],
  hit: (event: TuiMouseEvent) => Header | undefined,
): NonNullable<Component["handleMouse"]> {
  function forward(event: TuiMouseEvent, body: ResultArea) {
    if (event.x >= body.left + body.width) return;

    const result = body.content.handleMouse({
      ...event,
      x: event.x - body.left,
      y: event.y - body.at,
      width: body.width,
      height: body.end - body.at,
    });

    if (result?.focus) {
      state.bodyFocus = {
        card: body.card,
        target: result.focusTarget ?? result.target.component,
      };
    }
    return result;
  }

  return (event) => {
    const body = results.find(
      ({at, end, left}) => event.y >= at && event.y < end && event.x >= left,
    );
    if (body) {
      if (event.type === "move") state.hover = undefined;
      return forward(event, body);
    }

    if (expandAll || (event.type !== "move" && event.type !== "click")) return;
    const target = hit(event);
    if (!target) return;
    const {card, kind} = target;

    if (event.type === "move") {
      if (state.hover?.kind !== kind || state.hover.card !== card) {
        state.hover = target;
      }
      return {handled: true, render: false};
    }

    if (event.button !== "left") return;
    state.toggle(target);
    return {handled: true, render: true};
  };
}

// ─── Activity ───

export function activity(
  calls: Call[],
  state: ActivityState,
  expandAll: boolean,
  theme: Theme,
  layout: ActivityLayout,
  focus: Header | undefined,
  work?: Component,
  base = 1,
  flat = false,
): Component {
  const {headers, spans} = layout;
  const head = calls[0];
  if (!head) throw new Error("An activity group needs a call");

  const tools = calls.filter((call) => call.kind === "tool");
  let group: Header | undefined;
  if (work) {
    group = {kind: "work", card: work};
  } else if (tools.length > 1) {
    state.folds.preserveOpenResults(head.card, calls);
    if (!flat) group = {kind: "group", card: head.card};
  }

  const open = expandAll || !group || state.folds.isOpen(group);

  const results: ResultArea[] = [];
  let width = 0;

  function paint(
    row: string,
    offset: number,
    focused: boolean,
    tinted = false,
  ) {
    const margin = " ".repeat(offset);
    const room = width - offset;
    const text = truncateToWidth(row, room);

    if (focused) {
      const bar = theme.fg("accent", icon.focus);
      return margin + theme.bg("selectedBg", bar + pad(text, room).slice(1));
    }
    if (!tinted) return margin + text;
    return (
      margin + theme.style(pad(text, room), {bg: surfaces(theme).expanded})
    );
  }

  function appendGroup(lines: string[], header: Header) {
    const {card, kind} = header;
    const focused = focus?.kind === kind && focus.card === card;
    const count = `${tools.length} ${tools.length === 1 ? "call" : "calls"}`;

    const right = work
      ? truncateToWidth(
          summary(calls, "work", theme).join("  "),
          width - 10,
          "…",
        )
      : groupTotals(calls, theme, width, open);
    const room = width - base - 5 - visibleWidth(right);

    const name = work ? theme.bold("Work") : groupTitle(tools);
    let title = truncateToWidth(name, room, "…");
    const files = work ? changedFileCount(calls) : 0;
    const labels = [count];
    if (files) labels.push(`${files} ${files === 1 ? "file" : "files"}`);

    title = theme.fg("accent", title);
    for (const label of labels) {
      const suffix = " · " + label;
      if (visibleWidth(title) + suffix.length > room) break;
      title += theme.fg("muted", suffix);
    }

    const arrow = theme.fg(
      "muted",
      (open ? state.icons.expanded : state.icons.collapsed) + " ",
    );
    layout.heading = {row: lines.length, marker: base, open};
    spans.push({
      owner: card,
      at: lines.length,
      left: base + 2,
      height: 1,
      kind: "header",
    });

    lines.push(
      paint(" " + arrow + pad(title, room) + " " + right, base - 1, focused),
    );
  }

  function appendResult(
    lines: string[],
    call: Call,
    detail: Detail | undefined,
    indent: number,
    fullTarget?: string,
    shown?: Call["target"],
  ) {
    const left = indent + 2;
    const room = Math.max(1, width - left - 2);

    const margin = " ".repeat(left);
    function append({rows, gutter, source, spans: blocks}: Detail) {
      for (const block of blocks ?? [
        {at: 0, height: rows.length, left: gutter, source},
      ]) {
        spans.push({
          ...block,
          owner: call.card,
          at: lines.length + block.at,
          left: left + block.left,
        });
      }
      for (const row of rows) lines.push(margin + row);
    }

    if (fullTarget) {
      const source = fullTarget.replaceAll(
        /[^\t\n]+/gu,
        replaceControlCharacters,
      );
      const rows = targetRows(source, shown, room, detail?.rows[0]);
      append({rows, gutter: 0, source});
    }
    const start = lines.length;
    if (detail && detail.rows.length > 0) {
      append(detail);
    } else if (detail && !fullTarget && !call.images) {
      const placeholder = pending(call) ? "Waiting…" : "No output";
      append({rows: [theme.fg("muted", placeholder)], gutter: 0});
    }

    if (lines.length > start && detail?.content) {
      results.push({
        card: call.card,
        at: start,
        end: lines.length,
        left,
        width: room,
        content: detail.content,
      });
    }

    return detail?.action;
  }

  function appendImages(
    lines: string[],
    call: Call,
    row: number,
    indent: number,
    expanded: boolean,
    compact?: Detail,
  ) {
    if (!call.images || (call.imagesInChildren && expanded)) return;
    const settings = validImages(call.images);
    if (!settings) return;

    const left = indent + 2;
    const area = state.previews.layout(
      call.images.blocks,
      left,
      width - left - 2,
      lines.length - row,
      expanded,
      theme,
      state.preferences,
      settings,
    );

    if (
      expanded &&
      area.strips.length === 0 &&
      call.images.nativeFallback &&
      (!settings.showImages || !getCapabilities().images)
    ) {
      return;
    }

    for (const line of area.rows) lines.push(" ".repeat(left) + line);
    if (!expanded && compact) {
      appendResult(lines, call, compact, indent);
    }

    return area;
  }

  function appendCall(
    lines: string[],
    call: Call,
    labelWidth: number,
    indent: number,
    parentIndex?: number,
  ) {
    const {card} = call;

    // Open the image section with its parent so enlarging takes one click.
    if (opensWithImages(call)) state.folds.openByDefault(card);

    const requested = expandAll || state.folds.isOpen({kind: "call", card});
    const room = Math.max(1, width - indent - 4);
    const prepared = prepare(call, requested, room, state);

    if (!prepared) {
      // Expansion changed the renderer's structure. Show the whole native card
      // instead, with its original mouse coordinates.
      const at = lines.length;
      for (const line of card.render(width)) lines.push(line);
      spans.push({owner: card, at, left: 0, height: lines.length - at});

      if (card instanceof Container) {
        results.push({
          card,
          at,
          end: lines.length,
          left: 0,
          width,
          content: card,
        });
      }

      return;
    }

    const {body, detail} = prepared;
    const {header, left, glyph, full, expandable} = callRow(
      theme,
      state,
      call,
      body,
      width,
      indent,
      labelWidth,
      requested,
    );

    const expanded = requested && expandable;
    const row = lines.length;
    spans.push({
      owner: card,
      at: row,
      height: 1,
      left: indent + 2 + glyph.length,
      kind: "header",
    });

    lines.push(
      paint(
        header,
        indent - 1,
        focus?.kind === "call" && focus.card === card,
        expanded,
      ),
    );

    const actions = [...body.actions];
    const visible = expanded
      ? {input: full, detail}
      : foldedPreview(call, full, state.prompt, theme, room);
    if (visible.detail || visible.input) {
      const extra = appendResult(
        lines,
        call,
        visible.detail,
        indent,
        visible.input,
        shownTarget(call, body, expanded && hasDetail(call)),
      );
      if (extra) actions.push(extra);
    }

    const images = appendImages(lines, call, row, indent, expanded, detail);
    const metadata = {
      card,
      images,
      expandable,
      buttons: callButtons(actions, left, call.openPath),
      marker: indent,
      bodyRows: lines.length - row - 1,
      guideRows: expanded ? lines.length - row - 1 : undefined,
      parentIndex,
    };

    const index = headers.size;
    headers.set(row, metadata);

    if (expanded && call.children) {
      const children = call.children;
      const column = labelColumn(children, width);
      for (const child of children) {
        appendCall(lines, child, column, indent + 2, index);
      }
    }
  }

  function hit({x, y}: TuiMouseEvent): Header | undefined {
    if (x < base || x >= width) return;
    if (y === layout.heading?.row) return group;

    const row = headers.get(y);
    if (row?.expandable && x >= row.marker) {
      return {card: row.card, kind: "call"};
    }
  }

  return {
    invalidate() {},
    render(columns) {
      width = columns;
      headers.clear();
      spans.length = 0;
      results.length = 0;
      layout.heading = undefined;

      const lines: string[] = [""];
      if (group) {
        appendGroup(lines, group);
        if (work) {
          if (!open) lines.push("");
          return lines;
        }
      }

      if (!open && !state.prompt) return lines;

      const visible = open ? calls : tools.filter(pending);
      const column = labelColumn(visible, width);
      for (const call of visible) {
        appendCall(lines, call, column, group ? base + 2 : base);
      }

      return lines;
    },
    handleMouse: activityMouse(state, expandAll, results, hit),
  };
}
