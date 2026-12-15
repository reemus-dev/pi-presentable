import {
  highlightCode,
  type Theme,
  type ThemeColor,
} from "@earendil-works/pi-coding-agent";
import {
  type Component,
  type Container,
  replaceControlCharacters,
  sliceByColumn,
  stripTerminalSequences,
  truncateToWidth,
  type TuiMouseEvent,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import {type Activity, groupTitle} from "./conversation.js";
import {buttonWidth, type CopyAction, type CopyArea} from "./copy.js";
import type {Span} from "./selection.js";
import {surfaces} from "./surfaces.js";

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
  changes?: {added: number; removed: number};
  durationMs?: number;
  nested?: boolean;
  note?: string;
  nestedFailures?: number;
  outcome?: string;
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

function status(call: Call, theme: Theme, width: number) {
  if (call.state === "failed") return theme.fg("error", "× failed");
  if (call.state === "cancelled") return theme.fg("muted", "cancelled");
  if (call.state !== "done") return theme.fg("warning", `◌ ${call.state}`);
  if (call.changes) return stats(call.changes, theme);
  if (call.note) return theme.fg("muted", call.note);
  const ms = call.durationMs;
  if (ms === undefined || (!call.nested && (width < 60 || ms < 500))) return "";
  return theme.fg(
    "dim",
    ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`,
  );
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
    const activeOutcomes = calls.flatMap((call) =>
      call.state === "done" && call.outcome ? [call.outcome] : [],
    );
    const active = calls.filter(
      (call) => call.state === "running" || call.state === "queued",
    ).length;
    if (active) parts.push(theme.fg("warning", `◌ ${active} active`));
    const cancelled = calls.filter((call) => call.state === "cancelled").length;
    if (cancelled) parts.push(theme.fg("muted", `${cancelled} cancelled`));
    for (const outcome of new Set(activeOutcomes))
      parts.push(theme.fg("muted", outcome));
    const total = {added: 0, removed: 0};
    for (const call of calls) {
      if (call.changes) {
        total.added += call.changes.added;
        total.removed += call.changes.removed;
      }
    }
    if (total.added + total.removed > 0) parts.push(stats(total, theme));
  }
  return parts.join("  ");
}

function workHeading(theme: Theme, caret: string, calls: string, room: number) {
  const title = " " + caret + theme.bold(theme.fg("accent", "Work"));
  const space = Math.max(0, room - visibleWidth(title));
  const count = space >= calls.length + 6 ? theme.fg("muted", calls + " ") : "";
  const gap = space - visibleWidth(count);
  const rule =
    gap >= 5
      ? theme.fg("dim", "  " + "─".repeat(gap - 4) + "  ")
      : " ".repeat(gap);
  return title + rule + count;
}

export type Header = {kind: "work" | "group" | "call"; card: Component};
export type ActivityLayout = {
  headers: Map<
    number,
    {
      card: Component;
      copy?: CopyArea;
      parent?: Component;
      parentKind?: Header["kind"];
      marker: number;
      bodyRows: number;
    }
  >;
  spans: (Span & {owner: Component})[];
};
type Hover = Header | {kind: "guide"; card: Component};

type FoldedRow = {
  inputs: readonly unknown[];
  row: {header: string; left: number; glyph: string; full?: string};
};

export class ActivityState {
  readonly foldedRows = new WeakMap<Component, FoldedRow>();
  hover: Hover | undefined;
  conversation = false;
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
    const set = this.folds(header.kind);
    if (!set.delete(header.card)) set.add(header.card);
    this.changed = header;
  }
}

type Guide = {
  card: Component;
  at: number;
  end: number;
  left: number;
  width: number;
  content?: Container;
};

function marker(call: Call, icon: string) {
  if (call.checks) return "  ";
  return icon ? icon + " " : "";
}

function targetRows(source: string, call: Call, width: number, next?: string) {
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

export function activity(
  calls: Call[],
  state: ActivityState,
  expandAll: boolean,
  theme: Theme,
  {headers, spans}: ActivityLayout,
  focus: Header | undefined,
  work?: Component,
): Component {
  const head = calls[0];
  if (!head) throw new Error("An activity group needs a call");
  const tools = calls.filter((call) => call.verb !== "Notice");
  let group: Header | undefined;
  if (work) group = {kind: "work", card: work};
  else if (tools.length > 1) group = {kind: "group", card: head.card};
  const open = expandAll || !group || state.isOpen(group);
  const guides: Guide[] = [];
  const {expanded: expandedBg, hover: hoverBg} = surfaces(theme);
  const caret = (expanded: boolean, hovered: boolean) =>
    theme.fg(hovered ? "accent" : "muted", expanded ? "▾ " : "▸ ");

  function paint(
    row: string,
    width: number,
    focused: boolean,
    hovered: boolean,
    tinted = false,
  ) {
    if (focused) {
      const bar = theme.fg("accent", "▎");
      return theme.bg("selectedBg", bar + pad(row, width).slice(1));
    }
    if (!hovered && !tinted) return row;
    return theme.style(pad(row, width), {bg: hovered ? hoverBg : expandedBg});
  }

  function appendResult(
    lines: string[],
    call: Call,
    body: Body,
    width: number,
    left: number,
    fullTarget?: string,
  ) {
    const prefix = " ".repeat(left - 2) + "│ ";
    const guide =
      state.hover?.kind === "guide" && state.hover.card === call.card
        ? theme.style(prefix, {fg: "accent", bg: hoverBg})
        : theme.fg("dim", prefix);
    function append(rows: readonly string[], gutter: number, source?: string) {
      spans.push({
        owner: call.card,
        at: lines.length,
        height: rows.length,
        left: left + gutter,
        source,
      });
      for (const row of rows) lines.push(guide + row);
    }
    const at = lines.length;
    const detail = body.detail?.(width, state.expandedHere);
    if (fullTarget) {
      const source = fullTarget
        .split("\n")
        .map(replaceControlCharacters)
        .join("\n");
      append(targetRows(source, call, width, detail?.rows[0]), 0, source);
    }
    const start = lines.length;
    if (detail && detail.rows.length > 0)
      append(detail.rows, detail.gutter, detail.source);
    else if (body.detail && !fullTarget) {
      const waiting = call.state === "queued" || call.state === "running";
      append([theme.fg("muted", waiting ? "Waiting…" : "No output")], 0);
    }
    if (start > at) guides.push({card: call.card, at, end: start, left, width});
    if (lines.length > start)
      guides.push({
        card: call.card,
        at: start,
        end: lines.length,
        left,
        width,
        content: detail?.content,
      });
    return detail?.action;
  }

  function groupRow(width: number, card: Component) {
    const span = {owner: card, at: 1, height: 1, left: 3, kind: "header"};
    spans.push({...span, rule: !!work});
    const totals = summary(calls, !!work || !open, theme);
    const right = truncateToWidth(totals, width - (work ? 10 : 9));
    const room = width - 3 - visibleWidth(right);
    const kind = work ? "work" : "group";
    const hovered = state.hover?.kind === kind && state.hover.card === card;
    const callsLabel = `${tools.length} ${tools.length === 1 ? "call" : "calls"}`;
    const focused = focus?.kind === kind && focus.card === card;
    const arrow = caret(open, hovered);
    if (work) {
      const heading = workHeading(theme, arrow, callsLabel, room);
      return paint(heading + " " + right, width, focused, hovered, true);
    }
    const count = `  ·  ${callsLabel}`;
    const suffix =
      room >= visibleWidth(count) + 9 ? theme.fg("muted", count) : "";
    const title = " " + arrow + theme.fg("accent", groupTitle(tools, open));
    const row = truncateToWidth(title, room - visibleWidth(suffix)) + suffix;
    return paint(pad(row, room) + " " + right, width, focused, hovered);
  }

  function callRow(
    call: Call,
    body: Body,
    width: number,
    indent: number,
    expanded: boolean,
    labelWidth: number,
    hovered: boolean,
  ) {
    const {card, verb, label = verb} = call;
    const {icon, fg} = TOOLS[verb];
    const space =
      buttonWidth(body.actions) || (expanded && "view" in call ? 5 : 0);
    const right = status(call, theme, width);
    // Cache only the painted string and geometry. Always obtain the current
    // renderer's preview and actions, even when a card keeps its identity.
    const inputs = [
      width,
      indent,
      labelWidth,
      theme.colors,
      verb,
      label,
      body.target,
      space,
      right,
    ];
    const cacheable = !expanded && !hovered;
    const cached = cacheable ? state.foldedRows.get(card) : undefined;
    if (cached && inputs.every((value, i) => value === cached.inputs[i]))
      return cached.row;
    const end = truncateToWidth(right, Math.max(0, width - indent - 9));
    const left = width - 3 - visibleWidth(end);
    const glyph = left - indent >= 18 ? marker(call, icon) : "";
    const prefix =
      " ".repeat(indent) +
      caret(expanded, hovered) +
      theme.fg(
        fg,
        glyph + pad(label + " ", left - indent >= 18 ? labelWidth : 0),
      );
    const raw = stripTerminalSequences(body.target);
    const room = left - visibleWidth(prefix);
    const target = compactTarget(
      verb,
      replaceControlCharacters(raw).replaceAll(/\s+/gu, " "),
      room,
      space,
    );
    const subtitle = preview(call, expanded, raw, target);
    const header =
      pad(truncateToWidth(prefix + subtitle, left), left) + " " + end;
    const row = {
      header,
      left,
      glyph,
      full: call.nested || raw === target ? undefined : raw,
    };
    if (cacheable) state.foldedRows.set(card, {inputs, row});
    return row;
  }

  function appendCall(
    lines: string[],
    call: Call,
    width: number,
    indent: number,
    labelWidth: number,
    parent?: Header,
  ) {
    const {card} = call;
    const expanded = expandAll || state.openCalls.has(card);
    const body =
      "view" in call ? call.view(expanded, state.expandedHere) : call;
    const hovered = state.hover?.card === card && state.hover.kind !== "group";
    const {header, left, glyph, full} = callRow(
      call,
      body,
      width,
      indent,
      expanded,
      labelWidth,
      hovered,
    );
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
        width,
        focus?.kind === "call" && focus.card === card,
        hovered,
        expanded,
      ),
    );
    const actions = [...body.actions];
    if (expanded) {
      const margin = indent + 4;
      const extra = appendResult(
        lines,
        call,
        body,
        Math.max(1, width - margin - 2),
        margin,
        full,
      );
      if (extra) actions.push(extra);
    }
    const copy =
      actions.length > 0 ? {actions, end: left, above: 0, below: 0} : undefined;
    headers.set(row, {
      card,
      copy,
      marker: indent,
      bodyRows: lines.length - row - 1,
      parent: parent?.card,
      parentKind: parent?.kind,
    });
    if (expanded && call.children) {
      const children = call.children();
      const column = labelColumn(children, width);
      for (const child of children)
        appendCall(lines, child, width, indent + 2, column, {
          kind: "call",
          card,
        });
    }
  }

  function forward(event: TuiMouseEvent, body: Guide) {
    if (!body.content || event.x >= body.left + body.width) return;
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

  return {
    invalidate() {},
    render(width) {
      headers.clear();
      spans.length = 0;
      guides.length = 0;
      const lines = [""];
      if (group) {
        lines.push(groupRow(width, group.card));
        if (work || !open) return lines;
      }
      const column = labelColumn(calls, width);
      for (const call of calls)
        appendCall(lines, call, width, group ? 2 : 1, column, group);
      return lines;
    },
    handleMouse(event) {
      const body = guides.find(({at, end}) => event.y >= at && event.y < end);
      if (body && event.x >= body.left) return forward(event, body);
      if (expandAll || (event.type !== "move" && event.type !== "click"))
        return;
      const title = event.y === 1 ? group : undefined;
      const card = title
        ? title.card
        : (body?.card ?? headers.get(event.y)?.card);
      if (!card) return;
      const kind = title?.kind ?? "call";
      if (event.type === "move") {
        const hover = body ? "guide" : kind;
        const changed =
          state.hover?.card !== card || state.hover.kind !== hover;
        if (changed) state.hover = {kind: hover, card};
        return {handled: true, render: changed};
      }
      if (event.button !== "left") return;
      state.toggle({kind, card});
      return {handled: true, render: true};
    },
  };
}
