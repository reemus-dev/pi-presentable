import type {Theme, ThemeColor} from "@earendil-works/pi-coding-agent";
import {
  type Component,
  mixColors,
  replaceControlCharacters,
  stripTerminalSequences,
  truncateToWidth,
  type TuiMouseEvent,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import {type Activity, groupTitle} from "./conversation.js";

export type Call = Activity & {
  card: Component;
  changes?: {added: number; removed: number};
  detail: (
    width: number,
    expandedHere: WeakSet<Component>,
  ) => readonly string[];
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

type Hover = {kind: "group" | "call" | "guide"; card: Component};

export class ActivityState {
  hover: Hover | undefined;
  readonly closedGroups = new WeakSet<Component>();
  readonly openCalls = new WeakSet<Component>();
  readonly expandedHere = new WeakSet<Component>();
}

export function activity(
  calls: Call[],
  state: ActivityState,
  expandAll: boolean,
  theme: Theme,
): Component {
  const head = calls[0];
  if (!head) throw new Error("An activity group needs a call");
  const headers = new Map<number, Component>();
  const open = expandAll || !state.closedGroups.has(head.card);
  const caret = (expanded: boolean, hovered: boolean) =>
    theme.fg(hovered ? "accent" : "muted", expanded ? "▾ " : "▸ ");

  function appendResult(
    lines: string[],
    call: Call,
    width: number,
    fullTarget: string | undefined,
  ) {
    const guide =
      state.hover?.kind === "guide" && state.hover.card === call.card
        ? theme.style("    │ ", {fg: "accent", bg: "selectedBg"})
        : theme.fg("dim", "    │ ");
    if (fullTarget !== undefined) {
      for (const part of fullTarget.split("\n")) {
        for (const row of wrapTextWithAnsi(
          replaceControlCharacters(part),
          width,
        )) {
          lines.push(guide + row);
        }
      }
    }
    const result = call.detail(width, state.expandedHere);
    if (result.length === 0) {
      const waiting = call.state === "queued" || call.state === "running";
      lines.push(guide + theme.fg("muted", waiting ? "Waiting…" : "No output"));
    }
    for (const row of result) lines.push(guide + row);
  }

  return {
    invalidate() {},
    render(width) {
      headers.clear();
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
      const highlight = (row: string) =>
        theme.bg("selectedBg", pad(row, width));
      const lines = ["", overGroup ? highlight(summaryRow) : summaryRow];
      if (!open) return lines;
      for (const call of calls) {
        const expanded = expandAll || state.openCalls.has(call.card);
        headers.set(lines.length, call.card);
        const hovered = hover?.card === call.card && hover.kind !== "group";
        const {icon, fg} = TOOLS[call.verb];
        const end = truncateToWidth(status(call, theme), width - 10);
        const left = width - 3 - visibleWidth(end);
        const verb =
          left >= 20 ? `${icon} ${call.verb.padEnd(8)}` : `${call.verb} `;
        const prefix = "  " + caret(expanded, hovered) + theme.fg(fg, verb);
        const raw = stripTerminalSequences(call.target);
        const target = replaceControlCharacters(raw).replaceAll(/\s+/gu, " ");
        const full = prefix + target;
        const header = pad(truncateToWidth(full, left), left) + " " + end;
        if (hovered) {
          lines.push(highlight(header));
        } else if (expanded) {
          const bg = mixColors(
            theme.colors.toolPendingBg,
            theme.colors[fg],
            0.08,
            "srgb",
          );
          lines.push(theme.style(pad(header, width), {bg}));
        } else {
          lines.push(header);
        }
        if (!expanded) continue;
        const clipped = visibleWidth(full) > left || raw !== target;
        appendResult(lines, call, width - 8, clipped ? raw : undefined);
      }
      return lines;
    },
    handleMouse(event: TuiMouseEvent) {
      if (expandAll || (event.type !== "move" && event.type !== "click"))
        return;
      const group = event.y === 1;
      let card = group ? head.card : headers.get(event.y);
      let kind: Hover["kind"] = group ? "group" : "call";
      if (!card && event.x < 6) {
        kind = "guide";
        for (const [y, item] of headers) {
          if (y > event.y) break;
          card = item;
        }
      }
      if (!card) return;
      if (event.type === "move") {
        const changed = state.hover?.card !== card || state.hover.kind !== kind;
        if (changed) state.hover = {kind, card};
        return {handled: true, render: changed};
      }
      if (event.button !== "left") return;
      const set = group ? state.closedGroups : state.openCalls;
      if (!set.delete(card)) set.add(card);
      return {handled: true, render: true};
    },
  };
}
