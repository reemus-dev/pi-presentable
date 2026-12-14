import type {Theme, ThemeColor} from "@earendil-works/pi-coding-agent";
import {
  type Component,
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

export type Call = Activity & {
  card: Component;
  actions: CopyAction[];
  changes?: {added: number; removed: number};
  detail: (
    width: number,
    expandedHere: WeakSet<Component>,
  ) => {rows: readonly string[]; gutter: number; source?: string};
};

const TOOLS = {
  Read: {icon: "≡", fg: "mdLink"},
  List: {icon: "≡", fg: "mdLink"},
  Search: {icon: "◎", fg: "syntaxType"},
  Edit: {icon: "±", fg: "toolDiffAdded"},
  Write: {icon: "↧", fg: "syntaxVariable"},
  Bash: {icon: ">", fg: "bashMode"},
} satisfies Record<Activity["verb"], {icon: string; fg: ThemeColor}>;

function pad(text: string, width: number) {
  return text + " ".repeat(Math.max(0, width - visibleWidth(text)));
}

function compactTarget(verb: Activity["verb"], text: string, width: number) {
  const size = visibleWidth(text);
  if (size <= width) return text;
  if (width <= 1) return width === 1 ? "…" : "";
  if (verb === "Bash" || verb === "Search") {
    const head = sliceByColumn(text, 0, width - 1, true);
    const space = head.lastIndexOf(" ");
    // Prefer a word boundary unless a single long argument would hide most of the preview.
    if (text[head.length] !== " " && space >= head.length * 0.75) {
      return head.slice(0, space) + " …";
    }
    return head + "…";
  }

  // Prefer complete trailing path components. If the filename itself is
  // too long, keep its beginning and extension (including any Read range).
  const tail = sliceByColumn(text, size - width + 1, width - 1, true);
  const slash = tail.search(/[/\\](?=.)/u);
  if (slash >= 0) return "…" + tail.slice(slash);
  const last = text.length - 2;
  const separator = Math.max(
    text.lastIndexOf("/", last),
    text.lastIndexOf("\\", last),
  );
  const prefix = separator >= 0 && width >= 10 ? "…" + text[separator] : "";
  const room = width - prefix.length - 1;
  const right = Math.floor(room / 2);
  return (
    prefix +
    sliceByColumn(text.slice(separator + 1), 0, room - right, true) +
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

function status(call: Call, theme: Theme) {
  if (call.state === "failed") return theme.fg("error", "× failed");
  if (call.state !== "done") return theme.fg("warning", `◌ ${call.state}`);
  return call.changes ? stats(call.changes, theme) : "";
}

function summary(calls: Call[], open: boolean, theme: Theme) {
  const parts = [];
  const failed = calls.filter((call) => call.state === "failed").length;
  if (failed) parts.push(theme.fg("error", `× ${failed} failed`));
  if (!open) {
    const active = calls.filter(
      (call) => call.state === "running" || call.state === "queued",
    ).length;
    if (active) parts.push(theme.fg("warning", `◌ ${active} active`));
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

export type Header = {kind: "group" | "call"; card: Component};
export type ActivityLayout = {
  headers: Map<number, {card: Component; copy?: CopyArea}>;
  spans: (Span & {owner: Component})[];
};
type Hover = Header | {kind: "guide"; card: Component};

export class ActivityState {
  hover: Hover | undefined;
  readonly closedGroups = new WeakSet<Component>();
  readonly openCalls = new WeakSet<Component>();
  readonly expandedHere = new WeakSet<Component>();
  changed: Header | undefined;

  toggle(header: Header) {
    const set = header.kind === "group" ? this.closedGroups : this.openCalls;
    if (!set.delete(header.card)) set.add(header.card);
    this.changed = header;
  }
}

export function activity(
  calls: Call[],
  state: ActivityState,
  expandAll: boolean,
  theme: Theme,
  {headers, spans}: ActivityLayout,
  focus: Header | undefined,
): Component {
  const head = calls[0];
  if (!head) throw new Error("An activity group needs a call");
  const open = expandAll || !state.closedGroups.has(head.card);
  const {expanded: expandedBg, hover: hoverBg} = surfaces(theme);
  const caret = (expanded: boolean, hovered: boolean) =>
    theme.fg(hovered ? "accent" : "muted", expanded ? "▾ " : "▸ ");

  function paint(
    row: string,
    width: number,
    focused: boolean,
    hovered: boolean,
    expanded = false,
  ) {
    if (focused) {
      const bar = theme.fg("accent", "▎");
      return theme.bg("selectedBg", bar + pad(row, width).slice(1));
    }
    if (!hovered && !expanded) return row;
    return theme.style(pad(row, width), {bg: hovered ? hoverBg : expandedBg});
  }

  function appendResult(
    lines: string[],
    call: Call,
    width: number,
    fullTarget: string | undefined,
  ) {
    const guide =
      state.hover?.kind === "guide" && state.hover.card === call.card
        ? theme.style("    │ ", {fg: "accent", bg: hoverBg})
        : theme.fg("dim", "    │ ");
    function append(rows: readonly string[], gutter: number, source?: string) {
      spans.push({
        owner: call.card,
        at: lines.length,
        height: rows.length,
        left: 6 + gutter,
        source,
      });
      for (const row of rows) lines.push(guide + row);
    }
    if (fullTarget !== undefined) {
      const source = fullTarget
        .split("\n")
        .map(replaceControlCharacters)
        .join("\n");
      append(wrapTextWithAnsi(source, width), 0, source);
    }
    const {rows, gutter, source} = call.detail(width, state.expandedHere);
    if (rows.length > 0) append(rows, gutter, source);
    else {
      const waiting = call.state === "queued" || call.state === "running";
      append([theme.fg("muted", waiting ? "Waiting…" : "No output")], 0);
    }
  }

  return {
    invalidate() {},
    render(width) {
      headers.clear();
      spans.length = 0;
      spans.push({owner: head.card, at: 1, height: 1, left: 3, kind: "header"});
      const right = truncateToWidth(summary(calls, open, theme), width - 9);
      const room = width - 3 - visibleWidth(right);
      const hover = state.hover;
      const overGroup = hover?.kind === "group" && hover.card === head.card;
      const title =
        " " + caret(open, overGroup) + theme.fg("accent", groupTitle(calls));
      const count = `  ·  ${calls.length} ${calls.length === 1 ? "call" : "calls"}`;
      const label =
        visibleWidth(title + count) <= room
          ? title + theme.fg("muted", count)
          : title;
      const summaryRow = pad(truncateToWidth(label, room), room) + " " + right;
      const groupFocus = focus?.kind === "group" && focus.card === head.card;
      const lines = ["", paint(summaryRow, width, groupFocus, overGroup)];
      if (!open) return lines;
      for (const call of calls) {
        const expanded = expandAll || state.openCalls.has(call.card);
        const hovered = hover?.card === call.card && hover.kind !== "group";
        const {icon, fg} = TOOLS[call.verb];
        const end = truncateToWidth(status(call, theme), width - 10);
        const left = width - 3 - visibleWidth(end);
        const verb =
          left >= 20 ? `${icon} ${call.verb.padEnd(8)}` : `${call.verb} `;
        const prefix = "  " + caret(expanded, hovered) + theme.fg(fg, verb);
        const {card, actions} = call;
        const space = buttonWidth(actions);
        const roomForActions = left - visibleWidth(prefix) - space >= 12;
        const copy =
          actions.length > 0
            ? {actions, end: left, above: 0, below: 0}
            : undefined;
        headers.set(lines.length, {card, copy});
        spans.push({
          owner: card,
          at: lines.length,
          height: 1,
          left: left >= 20 ? 6 : 4,
          kind: "header",
        });
        const raw = stripTerminalSequences(call.target);
        const target = compactTarget(
          call.verb,
          replaceControlCharacters(raw).replaceAll(/\s+/gu, " "),
          left - visibleWidth(prefix) - (roomForActions ? space : 0),
        );
        const header =
          pad(truncateToWidth(prefix + target, left), left) + " " + end;
        const focused = focus?.kind === "call" && focus.card === call.card;
        lines.push(paint(header, width, focused, hovered, expanded));
        if (!expanded) continue;
        appendResult(lines, call, width - 8, raw === target ? undefined : raw);
      }
      return lines;
    },
    handleMouse(event: TuiMouseEvent) {
      if (expandAll || (event.type !== "move" && event.type !== "click"))
        return;
      const group = event.y === 1;
      let card = group ? head.card : headers.get(event.y)?.card;
      let kind: Hover["kind"] = group ? "group" : "call";
      if (!card && event.x < 6) {
        kind = "guide";
        for (const [y, item] of headers) {
          if (y > event.y) break;
          card = item.card;
        }
      }
      if (!card) return;
      if (event.type === "move") {
        const changed = state.hover?.card !== card || state.hover.kind !== kind;
        if (changed) state.hover = {kind, card};
        return {handled: true, render: changed};
      }
      if (event.button !== "left") return;
      state.toggle({kind: group ? "group" : "call", card});
      return {handled: true, render: true};
    },
  };
}
