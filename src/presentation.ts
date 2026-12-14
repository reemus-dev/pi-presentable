import type {Theme} from "@earendil-works/pi-coding-agent";
import {
  type Component,
  parseColor,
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

function tool(
  icon: string,
  dark: string,
  tint: string,
  light: string,
  pale: string,
) {
  return {
    icon,
    dark: {fg: parseColor(dark), bg: parseColor(tint)},
    light: {fg: parseColor(light), bg: parseColor(pale)},
  };
}

const TOOLS = {
  Read: tool("≡", "#8dcaff", "#19232d", "#175c99", "#e4effa"),
  List: tool("≡", "#8dcaff", "#19232d", "#175c99", "#e4effa"),
  Search: tool("◎", "#be9feb", "#251f2d", "#674097", "#f2eafd"),
  Edit: tool("±", "#97e79b", "#19271d", "#226b34", "#e4f4e9"),
  Write: tool("↧", "#6ceef1", "#162628", "#03666f", "#dff4f5"),
  Bash: tool(">", "#82ddd4", "#172725", "#12685d", "#e0f3ef"),
};
const TITLES = {dark: parseColor("#ffa483"), light: parseColor("#a3431e")};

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

export class Folds {
  readonly closedGroups = new WeakSet<Component>();
  readonly openCalls = new WeakSet<Component>();
  readonly expandedHere = new WeakSet<Component>();
}

export function activity(
  calls: Call[],
  folds: Folds,
  expandAll: boolean,
  theme: Theme,
): Component {
  const head = calls[0];
  if (!head) throw new Error("An activity group needs a call");
  const headers = new Map<number, Component>();
  const open = expandAll || !folds.closedGroups.has(head.card);
  const caret = (expanded: boolean) =>
    theme.fg("muted", expanded ? "▾ " : "▸ ");
  return {
    invalidate() {},
    render(width) {
      headers.clear();
      const right = truncateToWidth(summary(calls, open, theme), width - 9);
      const room = width - 3 - visibleWidth(right);
      const title =
        " " +
        caret(open) +
        theme.style(groupTitle(calls), {fg: TITLES[theme.appearance]});
      const count = `  ·  ${calls.length} ${calls.length === 1 ? "call" : "calls"}`;
      const label =
        visibleWidth(title + count) <= room
          ? title + theme.fg("muted", count)
          : title;
      const lines = ["", pad(truncateToWidth(label, room), room) + " " + right];
      if (!open) return lines;
      const guide = theme.fg("dim", "    │ ");
      for (const call of calls) {
        const expanded = expandAll || folds.openCalls.has(call.card);
        headers.set(lines.length, call.card);
        const style = TOOLS[call.verb];
        const {fg, bg} = style[theme.appearance];
        const end = truncateToWidth(status(call, theme), width - 10);
        const left = width - 3 - visibleWidth(end);
        const verb =
          left >= 20 ? `${style.icon} ${call.verb.padEnd(8)}` : `${call.verb} `;
        const prefix = "  " + caret(expanded) + theme.style(verb, {fg});
        const raw = stripTerminalSequences(call.target);
        const target = replaceControlCharacters(raw).replaceAll(/\s+/gu, " ");
        const full = prefix + target;
        const header = pad(truncateToWidth(full, left), left) + " " + end;
        if (!expanded) {
          lines.push(header);
          continue;
        }
        lines.push(theme.style(pad(header, width), {bg}));
        if (visibleWidth(full) > left || raw !== target) {
          for (const part of raw.split("\n")) {
            for (const row of wrapTextWithAnsi(
              replaceControlCharacters(part),
              width - 8,
            )) {
              lines.push(guide + row);
            }
          }
        }
        const result = call.detail(width - 8, folds.expandedHere);
        if (result.length === 0) {
          const waiting = call.state === "queued" || call.state === "running";
          lines.push(
            guide + theme.fg("muted", waiting ? "Waiting…" : "No output"),
          );
        }
        for (const row of result) {
          lines.push(guide + row);
        }
      }
      return lines;
    },
    handleMouse(event: TuiMouseEvent) {
      if (event.type !== "click" || event.button !== "left" || expandAll)
        return;
      const group = event.y === 1;
      let card = group ? head.card : headers.get(event.y);
      if (!card && event.x < 6) {
        for (const [y, item] of headers) {
          if (y > event.y) break;
          card = item;
        }
      }
      if (!card) return;
      const set = group ? folds.closedGroups : folds.openCalls;
      if (!set.delete(card)) set.add(card);
      return {handled: true, render: true};
    },
  };
}
