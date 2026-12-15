import {
  highlightCode,
  type Theme,
  type ThemeColor,
} from "@earendil-works/pi-coding-agent";
import {
  backgroundAnsi,
  type Component,
  compositeTuiLine,
  type Container,
  replaceControlCharacters,
  type ScrollView,
  sliceByColumn,
  stripTerminalSequences,
  truncateToWidth,
  type TuiMouseEvent,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import {type Activity, groupTitle} from "./conversation.js";
import {buttonWidth, type CopyAction, type CopyArea} from "./copy.js";
import {readingInset} from "./messages.js";
import type {Stop} from "./navigation.js";
import type {Span} from "./selection.js";
import {fill, surfaces} from "./surfaces.js";

export type Body = {
  target: string;
  actions: CopyAction[];
  detail?: (
    width: number,
    expandedHere: WeakSet<Component>,
  ) => {
    rows: readonly string[];
    gutter: number;
    source?: string;
    content?: Container;
    action?: CopyAction;
  };
};

export type Call = Activity & {
  card: Component;
  owner?: Component;
  failure?: string;
  timeout?: number;
  startedAt?: number;
  tail?: string[];
  changes?: {added: number; removed: number};
  durationMs?: number;
  nested?: boolean;
  note?: string;
  nestedFailures?: number;
  milestone?: boolean;
  attachment?: boolean;
  checks?: "turn_end" | "agent_before_settle";
  children?: () => Call[];
} & (Body | {view: (open: boolean, expandedHere: WeakSet<Component>) => Body});

const TOOLS = {
  Read: {icon: "≡", fg: "mdLink"},
  List: {icon: "≡", fg: "mdLink"},
  Search: {icon: "◎", fg: "syntaxType"},
  Edit: {icon: "±", fg: "toolDiffAdded"},
  Write: {icon: "↧", fg: "syntaxVariable"},
  Bash: {icon: ">", fg: "bashMode"},
  Tool: {icon: "◇", fg: "mdLink"},
  Notice: {icon: "", fg: "accent"},
  Codemode: {icon: "λ", fg: "syntaxType"},
  Section: {icon: "", fg: "muted"},
} satisfies Record<Activity["verb"], {icon: string; fg: ThemeColor}>;

function pad(text: string, width: number) {
  return text + " ".repeat(Math.max(0, width - visibleWidth(text)));
}

function labelColumn(calls: Call[], width: number) {
  const limit = Math.min(16, Math.floor(width / 4));
  return calls.reduce((column, call) => {
    const size = visibleWidth(call.label ?? call.verb) + 2;
    return size <= limit ? Math.max(column, size) : column;
  }, 8);
}

function plain(text: string) {
  return replaceControlCharacters(stripTerminalSequences(text))
    .replaceAll(/\s+/gu, " ")
    .trim();
}

function compactTarget(
  verb: Activity["verb"],
  text: string,
  room: number,
  buttons: number,
) {
  const width = room - buttons >= 8 ? room - buttons : room;
  const size = visibleWidth(text);
  if (size <= width) return text;
  if (width <= 1) return width === 1 ? "…" : "";
  if (!["Read", "Edit", "Write", "List"].includes(verb)) {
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
  if (call.state === "failed") return timed(theme.fg("error", "× failed"));
  if (call.state === "cancelled" || call.state === "not run")
    return theme.fg("muted", call.state);
  if (call.state !== "done") {
    const elapsed =
      call.state === "running" && call.startedAt !== undefined
        ? ` ${Math.max(0, Math.floor((Date.now() - call.startedAt) / 1000))}s`
        : "";
    return timed(theme.fg("warning", `◌ ${call.state}${elapsed}`));
  }
  if (call.changes) return stats(call.changes, theme);
  if (call.note) return theme.fg("muted", call.note);
  const ms = call.durationMs;
  if (ms === undefined || (!call.nested && (width < 60 || ms < 500)))
    return timeout;
  return timed(theme.fg("dim", duration(ms)));
}

function fileSummary(
  files: Map<string, Call | undefined>,
  theme: Theme,
  room: number,
) {
  const labels = [...files].slice(0, 3).map(([path, call]) => {
    const name = path.split(/[/\\]/u).at(-1) ?? path;
    return call?.changes ? name + " " + stats(call.changes, theme) : name;
  });
  const names =
    labels.join(", ") + (files.size > 3 ? ` +${files.size - 3} more` : "");
  if (visibleWidth(names) <= room) return names;
  if (files.size > 1) return `${files.size} files`;
  return compactTarget("Edit", plain(labels[0] ?? ""), room, 0);
}

function workDetails(calls: Call[], theme: Theme, room: number) {
  const parts: string[] = [];
  const files = new Map<string, Call | undefined>();
  let ms = 0;
  let timed = true;
  for (const call of calls) {
    if (call.verb === "Notice") continue;
    if (call.durationMs === undefined) timed = false;
    else ms += call.durationMs;
    if (call.state !== "done" || call.nested || !("target" in call)) continue;
    if (call.verb === "Edit" || call.verb === "Write") {
      const path = plain(call.target);
      if (path && path !== "…")
        files.set(path, files.has(path) ? undefined : call);
    }
  }
  if (files.size > 0 && room >= 6) {
    parts.push(fileSummary(files, theme, room));
  }
  // Concurrent durations are effort, not elapsed time. Omit partial sums.
  const time = `${duration(ms)} tool time`;
  if (
    timed &&
    ms >= 1000 &&
    visibleWidth(parts.join("")) + 2 + time.length <= room
  )
    parts.push(theme.fg("dim", time));
  return parts;
}

function summary(calls: Call[], showTotals: boolean, theme: Theme) {
  const parts = [];
  const failed = calls.filter(
    (call) => call.state === "failed" && !call.checks,
  ).length;
  if (failed) parts.push(theme.fg("error", `× ${failed} failed`));
  if (calls.some((call) => call.checks && call.state === "failed"))
    parts.push(theme.fg("error", "× checks failed"));
  if (showTotals) {
    const nested = calls.reduce((n, call) => n + (call.nestedFailures ?? 0), 0);
    if (nested) parts.push(theme.fg("error", `× ${nested} nested failed`));
    // Only recorded checks establish an outcome. A tool's result title can
    // be arbitrary content, including a page named “1 passed”.
    if (calls.some((call) => call.checks && call.state === "done"))
      parts.push(theme.fg("muted", "✓ checks"));
    const active = calls.filter(
      (call) => call.state === "running" || call.state === "queued",
    ).length;
    if (active) parts.push(theme.fg("warning", `◌ ${active} active`));
    const cancelled = calls.filter((call) => call.state === "cancelled").length;
    if (cancelled) parts.push(theme.fg("muted", `${cancelled} cancelled`));
    const skipped = calls.filter((call) => call.state === "not run").length;
    if (skipped) parts.push(theme.fg("muted", `${skipped} not run`));
  }
  return parts;
}

function workRows(
  theme: Theme,
  width: number,
  calls: Call[],
  countLabel: string,
  open: boolean,
  focused: boolean,
) {
  const caret = theme.fg("muted", open ? "▾ " : "▸ ");
  const totals = summary(calls, true, theme);
  const limit = Math.max(0, width - 16);
  const roomForDetails =
    limit -
    countLabel.length -
    3 -
    visibleWidth(totals.join("  ")) -
    (totals.length > 0 ? 2 : 0);
  const details = workDetails(calls, theme, roomForDetails);
  const right = truncateToWidth([...totals, ...details].join("  "), limit, "…");
  const room = width - 3 - visibleWidth(right);
  const bar = focused ? theme.fg("accent", "▎") : " ";
  const title = bar + caret + theme.bold(theme.fg("accent", "Work"));
  const space = Math.max(0, room - visibleWidth(title));
  const count =
    space >= countLabel.length + 6 ? theme.fg("muted", countLabel + " ") : "";
  const gap = space - visibleWidth(count);
  const rule =
    gap >= 5
      ? theme.fg("dim", "  " + "─".repeat(gap - 4) + "  ")
      : " ".repeat(gap);
  const bg = focused ? theme.colors.selectedBg : surfaces(theme).work;
  const row = fill(theme, title + rule + count + " " + right, width, bg);
  const padding = fill(theme, "", width, bg);
  return [padding, row, padding];
}

function groupTotals(
  calls: Call[],
  theme: Theme,
  width: number,
  open: boolean,
  count?: string,
) {
  const totals = summary(calls, !open, theme);
  if (!open) {
    if (count) totals.unshift(theme.fg("muted", count));
    const edits = calls.filter(
      (tool) => tool.state === "done" && !!tool.changes,
    );
    if (edits.length === 1 && edits[0]?.changes)
      totals.push(stats(edits[0].changes, theme));
  }
  return truncateToWidth(totals.join("  "), Math.max(0, width - 20), "…");
}

export type Header = {kind: "work" | "group" | "call"; card: Component};
export type ActivityLayout = {
  headerRow?: number;
  stepCopy?: CopyArea;
  headers: Map<
    number,
    {
      card: Component;
      copy?: CopyArea;
      parent?: Component;
      parentKind?: Header["kind"];
      marker: number;
      bodyRows: number;
      expandable: boolean;
    }
  >;
  spans: (Span & {owner: Component})[];
};
type Hover = Header | {kind: "guide" | "attachment"; card: Component};

function headerKind(kind: Hover["kind"]) {
  return kind === "guide" || kind === "attachment" ? "call" : kind;
}

type FoldedRow = {
  inputs: readonly unknown[];
  row: {header: string; left: number; glyph: string; full?: string};
};

export class ActivityState {
  readonly foldedRows = new WeakMap<Component, FoldedRow>();
  hover: Hover | undefined;
  conversation = true;
  prompt = false;
  readonly seenWork = new WeakSet<Component>();
  readonly openWork = new WeakSet<Component>();
  readonly closedGroups = new WeakSet<Component>();
  readonly openCalls = new WeakSet<Component>();
  readonly expandedHere = new WeakSet<Component>();
  bodyFocus: {card: Component; target: Component} | undefined;
  changed: Header | undefined;

  private folds(kind: Header["kind"]) {
    if (kind === "work") return this.openWork;
    return kind === "group" ? this.closedGroups : this.openCalls;
  }

  isOpen({kind, card}: Header) {
    return this.folds(kind).has(card) !== (kind === "group");
  }

  toggle(header: Header) {
    if (header.kind === "work") this.seenWork.add(header.card);
    const set = this.folds(header.kind);
    if (!set.delete(header.card)) set.add(header.card);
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

function marker(call: Call, icon: string) {
  if (call.checks) return "  ";
  return icon ? icon + " " : "";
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

function targetRows(source: string, call: Call, width: number, next?: string) {
  if (
    ["Read", "Edit", "Write", "List"].includes(call.verb) &&
    !source.includes("\n")
  ) {
    const rows = pathRows(source, width);
    if (stripTerminalSequences(next ?? "").trim()) rows.push("");
    return rows;
  }
  const rows =
    call.verb === "Bash"
      ? highlightCode(source, "bash").flatMap((line) =>
          wrapTextWithAnsi(line, width),
        )
      : wrapTextWithAnsi(source, width);
  if (stripTerminalSequences(next ?? "").trim() && !source.endsWith("\n"))
    rows.push("");
  return rows;
}

function preview(call: Call, expanded: boolean, raw: string, target: string) {
  if (!expanded) return target;
  if (call.verb === "Bash" && raw === target)
    return highlightCode(target, "bash").join("");
  if (
    ("view" in call && raw !== target) ||
    (call.nested && call.verb === "Tool")
  )
    return "";
  return target;
}

function highlightGuide(
  screen: string[],
  theme: Theme,
  stop: Stop,
  top: number,
  height: number,
  width: number,
) {
  const column = stop.marker;
  if (column === undefined || stop.bodyRows === undefined) return;
  const at = stop.row + 1 - top;
  const end = Math.min(height, at + stop.bodyRows);
  const bar = theme.fg("accent", "│");
  for (let y = Math.max(0, at); y < end; y++) {
    const line = screen[y];
    if (line && stripTerminalSequences(sliceByColumn(line, column, 1)) === "│")
      screen[y] = compositeTuiLine(line, bar, column, 1, width);
  }
}

export function paintHover(
  screen: string[],
  theme: Theme,
  state: ActivityState,
  stops: readonly Stop[],
  viewport: ScrollView,
  width: number,
) {
  const hover = state.hover;
  if (!hover) return;
  const {scrollTop: top, viewportHeight: height} = viewport;
  const {card} = hover;
  const kind = headerKind(hover.kind);
  const index = stops.findIndex(
    (stop) => stop.card === card && stop.kind === kind,
  );
  const stop = stops[index];
  if (!stop) return;
  if (hover.kind === "guide") {
    highlightGuide(screen, theme, stop, top, height, width);
    return;
  }
  if (hover.kind === "attachment") {
    const y = stop.row - top;
    const line = screen[y];
    if (!line || y >= height || stop.marker === undefined) return;
    const arrow = stripTerminalSequences(sliceByColumn(line, stop.marker, 1));
    const caret = theme.style(arrow, {
      fg: "accent",
      bg: surfaces(theme).user.bg,
    });
    screen[y] = compositeTuiLine(line, caret, stop.marker, 1, width);
    return;
  }
  const next = stops[index + 1];
  let start = stop.row - top;
  let end = start + 1;
  const band = kind === "work";
  if (band) {
    start--;
    end++;
  }
  if (
    kind === "group" &&
    next?.parent === stop.card &&
    next.parentKind === "group"
  )
    end = next.row - top;
  const {hover: bg, expanded, work} = surfaces(theme);
  const expandedAnsi = backgroundAnsi(
    band ? work : expanded,
    theme.getColorMode(),
  );
  const left = (stop.marker ?? 1) - 1;
  // Pi paints the scrollbar before this pass. Auto overlays the last cell,
  // whereas Always reserves it even during layout.
  const room = width - Number(viewport.isScrollbarVisible) - left;
  for (let y = Math.max(0, start); y < Math.min(end, height); y++) {
    const line = screen[y];
    if (!line) continue;
    const row = sliceByColumn(line, left, room, true);
    if (stripTerminalSequences(row).trimStart().startsWith("▎")) continue;
    const tinted = fill(theme, row.replaceAll(expandedAnsi, ""), room, bg);
    screen[y] = compositeTuiLine(line, tinted, left, room, width);
  }
}

function callRow(
  theme: Theme,
  state: ActivityState,
  call: Call,
  body: Body,
  width: number,
  indent: number,
  labelWidth: number,
  expanded: boolean,
) {
  const {card, verb, label = verb} = call;
  const {icon, fg} = TOOLS[verb];
  const space =
    buttonWidth(body.actions) || (expanded && "view" in call ? 5 : 0);
  const right = status(call, theme, width, expanded);
  const hasBody = hasDetail(call);
  // Cache only the painted string and geometry. Always obtain the current
  // renderer's preview and actions, even when a card keeps its identity.
  const inputs = [
    width,
    indent,
    labelWidth,
    call.failure,
    call.checks,
    call.nested,
    hasBody,
    theme.colors,
    verb,
    label,
    body.target,
    space,
    right,
  ];
  const cacheable = !expanded;
  const cached = cacheable ? state.foldedRows.get(card) : undefined;
  if (cached && inputs.every((value, i) => value === cached.inputs[i]))
    return cached.row;
  const end = truncateToWidth(right, Math.max(0, width - indent - 9));
  const left = Math.max(0, width - 3 - visibleWidth(end));
  const glyph = left - indent >= 18 ? marker(call, icon) : "";
  // Mixing indexed colors would replace the user's terminal palette with RGB.
  const verbLabel = theme.fg(
    fg,
    glyph + pad(label + " ", left - indent >= 18 ? labelWidth : 0),
  );
  const raw = stripTerminalSequences(body.target);
  const room = left - indent - 2 - visibleWidth(verbLabel);
  const failure = failurePreview(call, expanded);
  const reserve = failure
    ? Math.max(0, Math.min(20, room - space - 16, visibleWidth(failure) + 2))
    : 0;
  const target = compactTarget(
    verb,
    replaceControlCharacters(raw).replaceAll(/\s+/gu, " "),
    room,
    space + reserve,
  );
  const full = raw === target ? undefined : raw;
  const caret = expanded ? "▾ " : "▸ ";
  const prefix =
    " " + (hasBody || full ? theme.fg("muted", caret) : "  ") + verbLabel;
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
    full: call.nested && call.verb === "Tool" ? undefined : full,
  };
  if (cacheable) state.foldedRows.set(card, {inputs, row});
  return row;
}

function hasDetail(call: Call) {
  return "view" in call || !!call.detail || !!call.children;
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
): {input?: string; render?: Body["detail"]} {
  if (call.nested || "view" in call || call.children) return {};
  if (call.state !== "queued" && call.state !== "running") return {};
  if (prompt) return {input: full};
  const {tail, startedAt} = call;
  if (
    call.verb !== "Bash" ||
    call.state !== "running" ||
    startedAt === undefined ||
    Date.now() - startedAt < 2000 ||
    !tail ||
    tail.length === 0
  )
    return {};
  return {
    render: (width) => ({
      rows: tail.map((line) =>
        theme.fg("muted", truncateToWidth(line, Math.min(88, width), "…")),
      ),
      gutter: 0,
    }),
  };
}

function activityMouse(
  state: ActivityState,
  expandAll: boolean,
  results: ResultArea[],
  hit: (event: TuiMouseEvent) => Hover | undefined,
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
    if (result?.focus)
      state.bodyFocus = {
        card: body.card,
        target: result.focusTarget ?? result.target.component,
      };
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
      if (state.hover?.kind !== kind || state.hover.card !== card)
        state.hover = target;
      return {handled: true, render: false};
    }
    if (event.button !== "left") return;
    state.toggle({kind: headerKind(kind), card});
    return {handled: true, render: true};
  };
}

function attachmentPreview(
  call: Call,
  label: string,
  state: ActivityState,
  expandAll: boolean,
  theme: Theme,
  layout: ActivityLayout,
  focus?: Header,
): Component {
  const {card} = call;
  const results: ResultArea[] = [];
  const focused = focus?.kind === "call" && focus.card === card;
  return {
    invalidate() {},
    render(width) {
      const expanded = expandAll || state.openCalls.has(card);
      const body =
        "view" in call ? call.view(expanded, state.expandedHere) : call;
      const detail = expanded
        ? body.detail?.(width, state.expandedHere)
        : undefined;
      const left = readingInset(width);
      const bg = surfaces(theme).user.bg;
      const arrow = theme.style(expanded ? "▾" : "▸", {
        fg: "muted",
        inverse: focused,
      });
      const text =
        " ".repeat(left - 2) + arrow + " " + theme.fg("muted", label);
      const lines = [fill(theme, truncateToWidth(text, width), width, bg)];
      layout.spans = [{owner: card, at: 0, height: 1, left, kind: "header"}];
      results.length = 0;
      if (detail) {
        // Preserve the renderer's own coordinates and inline image sequences.
        lines.push(...detail.rows);
        layout.spans.push({
          owner: card,
          at: 1,
          height: detail.rows.length,
          left: 0,
        });
        if (detail.content)
          results.push({
            card,
            at: 1,
            end: lines.length,
            left: 0,
            width,
            content: detail.content,
          });
      }
      layout.headers.set(0, {
        card,
        marker: left - 2,
        expandable: true,
        bodyRows: lines.length - 1,
        copy: detail?.action
          ? {actions: [detail.action], end: width - 2, above: 0, below: 0}
          : undefined,
      });
      lines.push(fill(theme, "", width, bg));
      return lines;
    },
    handleMouse: activityMouse(state, expandAll, results, ({x, y}) => {
      const row = layout.headers.get(y);
      if (row && x >= row.marker && x < row.marker + 2 + visibleWidth(label))
        return {card, kind: "attachment"};
    }),
  };
}

export function activity(
  calls: Call[],
  state: ActivityState,
  expandAll: boolean,
  theme: Theme,
  layout: ActivityLayout,
  focus: Header | undefined,
  work?: Component,
  step?: string,
): Component {
  const {headers, spans} = layout;
  const heading = step && plain(step);
  const head = calls[0];
  if (!head) throw new Error("An activity group needs a call");
  if (head.attachment && head.label)
    return attachmentPreview(
      head,
      head.label,
      state,
      expandAll,
      theme,
      layout,
      focus,
    );
  const tools = calls.filter((call) => call.verb !== "Notice");
  let group: Header | undefined;
  if (work) group = {kind: "work", card: work};
  else if (heading || tools.length > 1)
    group = {kind: "group", card: head.card};
  const open = expandAll || !group || state.isOpen(group);
  const results: ResultArea[] = [];
  let width = 0;
  let groupEnd = 0;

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
      const bar = theme.fg("accent", "▎");
      return margin + theme.bg("selectedBg", bar + pad(text, room).slice(1));
    }
    if (!tinted) return margin + text;
    return (
      margin + theme.style(pad(text, room), {bg: surfaces(theme).expanded})
    );
  }

  function appendGroup(lines: string[], header: Header) {
    const {card, kind} = header;
    layout.headerRow = lines.length;
    const focused = focus?.kind === kind && focus.card === card;
    const count = `${tools.length} ${tools.length === 1 ? "call" : "calls"}`;
    const span = {
      owner: card,
      at: lines.length,
      left: 3,
      kind: "header",
    };
    if (work) {
      lines.push(...workRows(theme, width, calls, count, open, focused));
      layout.headerRow = 1;
      spans.push({...span, at: layout.headerRow, height: 1, rule: true});
      return;
    }
    const arrow = theme.fg("muted", open ? "▾ " : "▸ ");
    const right = groupTotals(
      calls,
      theme,
      width,
      open,
      heading ? count : undefined,
    );
    const end = width - 3 - visibleWidth(right);
    let room = Math.max(1, end - 3);
    if (heading) {
      const actions: CopyAction[] = [{label: "displayed text", text: heading}];
      layout.stepCopy = {actions, end, above: 0, below: 0};
      room = Math.max(1, room - buttonWidth(actions));
    }
    const suffix =
      !heading && room >= count.length + 10
        ? theme.fg("muted", `  ·  ${count}`)
        : "";
    const title = heading || groupTitle(tools);
    const rows =
      heading && open
        ? wrapTextWithAnsi(title, room)
        : [truncateToWidth(title, room - visibleWidth(suffix), "…") + suffix];
    for (const [i, row] of rows.entries()) {
      const label = theme.fg("accent", row);
      const text =
        i === 0 ? pad(" " + arrow + label, end) + " " + right : "   " + label;
      lines.push(paint(text, 0, focused));
    }
    if (layout.stepCopy) layout.stepCopy.below = rows.length - 1;
    spans.push({
      ...span,
      height: rows.length,
      source: open ? heading : undefined,
      textWidth: heading && open ? room : undefined,
    });
  }

  function appendResult(
    lines: string[],
    call: Call,
    render: Body["detail"],
    indent: number,
    expanded: boolean,
    fullTarget?: string,
  ) {
    const left = indent + 2;
    const room = Math.max(1, width - left - 2);
    const detail = render?.(room, state.expandedHere);
    const target = fullTarget
      ?.split("\n")
      .map(replaceControlCharacters)
      .join("\n");
    const input = target ? targetRows(target, call, room, detail?.rows[0]) : [];
    const guide = expanded
      ? " ".repeat(indent) + theme.style("│", {fg: surfaces(theme).guide}) + " "
      : " ".repeat(left);
    function append(rows: readonly string[], padding: number, source?: string) {
      spans.push({
        owner: call.card,
        at: lines.length,
        height: rows.length,
        left: left + padding,
        source,
      });
      for (const row of rows) lines.push(guide + row);
    }
    if (input.length > 0) append(input, 0, target);
    const start = lines.length;
    if (detail && detail.rows.length > 0)
      append(detail.rows, detail.gutter, detail.source);
    else if (render && !fullTarget) {
      const waiting = call.state === "queued" || call.state === "running";
      append([theme.fg("muted", waiting ? "Waiting…" : "No output")], 0);
    }
    if (lines.length > start && detail?.content)
      results.push({
        card: call.card,
        at: start,
        end: lines.length,
        left,
        width: room,
        content: detail.content,
      });
    return detail?.action;
  }

  function appendCall(
    lines: string[],
    call: Call,
    labelWidth: number,
    indent: number,
    parent?: Header,
  ) {
    const {card} = call;
    const requested = expandAll || state.openCalls.has(card);
    const body =
      "view" in call ? call.view(requested, state.expandedHere) : call;
    const {header, left, glyph, full} = callRow(
      theme,
      state,
      call,
      body,
      width,
      indent,
      labelWidth,
      requested,
    );
    const expandable = !!full || hasDetail(call);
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
    const {input, render} = expanded
      ? {input: full, render: body.detail}
      : foldedPreview(call, full, state.prompt, theme);
    if (render || input) {
      const extra = appendResult(lines, call, render, indent, expanded, input);
      if (extra) actions.push(extra);
    }
    const copy =
      actions.length > 0 ? {actions, end: left, above: 0, below: 0} : undefined;
    const metadata = {
      card,
      expandable,
      copy,
      marker: indent,
      bodyRows: lines.length - row - 1,
      parent: parent?.card,
      parentKind: parent?.kind,
    };
    headers.set(row, metadata);
    if (expanded && call.children) {
      const children = call.children();
      const column = labelColumn(children, width);
      for (const child of children)
        appendCall(lines, child, column, indent + 2, {
          kind: "call",
          card,
        });
    }
  }

  function hit({x, y}: TuiMouseEvent): Hover | undefined {
    if (x < 0 || x >= width) return;
    if (work) return group;
    if (layout.headerRow !== undefined && y >= layout.headerRow && y < groupEnd)
      return group;
    const row = headers.get(y);
    if (row?.expandable) return {card: row.card, kind: "call"};
    for (const [at, {card, marker: column, bodyRows}] of headers) {
      if (at >= y) break;
      if (
        y <= at + bodyRows &&
        x >= column - 1 &&
        x <= column &&
        state.openCalls.has(card)
      )
        return {kind: "guide", card};
    }
  }

  return {
    invalidate() {},
    render(columns) {
      width = columns;
      headers.clear();
      spans.length = 0;
      results.length = 0;
      layout.headerRow = undefined;
      layout.stepCopy = undefined;
      const lines: string[] = work ? [] : [""];
      if (group) {
        appendGroup(lines, group);
        groupEnd = lines.length;
        if (work) return lines;
      }
      if (open) {
        const column = labelColumn(calls, width);
        for (const call of calls)
          appendCall(lines, call, column, group ? 3 : 1, group);
      }
      return lines;
    },
    handleMouse: activityMouse(state, expandAll, results, hit),
  };
}
