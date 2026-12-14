import type {Theme} from "@earendil-works/pi-coding-agent";
import {
  type Component,
  type Markdown,
  parseColor,
  replaceControlCharacters,
  sliceByColumn,
  stripTerminalSequences,
  truncateToWidth,
  type TuiMouseEvent,
  visibleWidth,
} from "@earendil-works/pi-tui";
import {type Activity, groupTitle, type Role} from "./conversation.js";

export type Call = Activity & {
  card: Component;
  detail: (
    width: number,
    expandedHere: WeakSet<Component>,
  ) => readonly string[];
};
export type Prose = {
  markdown: Markdown;
  role: Role;
  padding: number;
  first: boolean;
  last: boolean;
};

function pad(text: string, width: number) {
  return text + " ".repeat(Math.max(0, width - visibleWidth(text)));
}

const fills = {
  dark: {
    user: parseColor("#191614"),
    reply: parseColor("#141515"),
    header: parseColor("#202324"),
  },
  light: {
    user: parseColor("#fff5e9"),
    reply: parseColor("#f2f7fa"),
    header: parseColor("#e4eff4"),
  },
};

const markers = {user: "❯", progress: "○", pending: "○", reply: "●"};

export function message(block: Prose, theme: Theme): Component {
  const {markdown, role, first, last, padding} = block;
  return {
    invalidate() {
      markdown.invalidate();
    },
    render(width) {
      const progress = role === "progress";
      const margin = progress ? 0 : Math.max(0, Math.floor((width - 92) / 2));
      const available = width - margin * 2 - 4;
      const inner = progress ? available : Math.min(88, available);
      const rows = markdown.render(inner + 2 * padding);
      if (rows.length === 0) {
        return [];
      }
      const user = role === "user";
      // The user Markdown includes its own top and bottom padding.
      const body = user ? rows.slice(1, -1) : rows;
      const lines: string[] = [];
      const bg = user ? theme.getBgAnsi("userMessageBg") : "";
      const tint = fills[theme.appearance][user ? "user" : "reply"];
      const panel = (line: string) => theme.style(pad(line, width), {bg: tint});
      if (first) {
        if (!user) {
          lines.push("");
        }
        if (!progress) {
          lines.push(panel(""));
        }
      }
      for (const [index, row] of body.entries()) {
        const marker =
          first && index === 0 ? theme.fg("accent", markers[role]) : " ";
        const text = bg
          ? row.replaceAll(bg, "").replaceAll("\u001B[49m", "")
          : row;
        const content = sliceByColumn(text, padding, inner, true);
        const line = " ".repeat(margin + 1) + marker + " " + content;
        lines.push(progress ? line : panel(line));
      }
      if (last && !progress) {
        lines.push(panel(""));
      }
      if (user || role === "reply") {
        markPrompt(lines, first, last);
      }
      return lines;
    },
  };
}

// Pi uses OSC 133 zones for prompt navigation. Progress isn't a stop.
function markPrompt(lines: string[], first: boolean, last: boolean) {
  if (first) {
    lines[0] = "\u001B]133;A\u0007" + lines[0];
  }
  if (last) {
    lines[lines.length - 1] =
      "\u001B]133;B\u0007\u001B]133;C\u0007" + lines.at(-1);
  }
}

function columns(label: string, status: string, width: number) {
  const right = truncateToWidth(status, Math.max(0, width - 8));
  const left = Math.max(1, width - visibleWidth(right) - 2);
  return pad(truncateToWidth(label, left), left) + " " + right;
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
  if (!head) {
    throw new Error("An activity group needs a call");
  }
  const headers = new Map<number, Component>();
  const title = groupTitle(calls);
  const failed = calls.filter((call) => call.state === "failed").length;
  const active = calls.filter(
    (call) => call.state === "running" || call.state === "queued",
  ).length;
  const status = (call: Call) => {
    if (call.state === "failed") {
      return theme.fg("error", "× failed");
    }
    return call.state === "done" ? "" : theme.fg("warning", `◌ ${call.state}`);
  };
  return {
    invalidate() {},
    render(width) {
      const open = expandAll || !folds.closedGroups.has(head.card);
      headers.clear();
      const summary = [];
      if (failed) {
        summary.push(theme.fg("error", `× ${failed} failed`));
      }
      if (!open && active) {
        summary.push(theme.fg("warning", `${active} active`));
      }
      const count = `${calls.length} ${calls.length === 1 ? "call" : "calls"}`;
      const label =
        theme.fg("accent", ` ${open ? "▾" : "▸"} ${title}`) +
        theme.fg("muted", `  ·  ${count}`);
      const lines = ["", columns(label, summary.join("  "), width)];
      if (!open) {
        return lines;
      }
      for (const call of calls) {
        const expanded = expandAll || folds.openCalls.has(call.card);
        headers.set(lines.length, call.card);
        const target = replaceControlCharacters(
          stripTerminalSequences(call.target),
        ).replaceAll(/\s+/gu, " ");
        const verb = theme.fg("accent", call.verb.padEnd(8));
        const header = columns(
          `  ${expanded ? "▾" : "▸"} ${verb}${target}`,
          status(call),
          width,
        );
        if (!expanded) {
          lines.push(header);
          continue;
        }
        lines.push(
          theme.style(pad(header, width), {bg: fills[theme.appearance].header}),
        );
        const guide = theme.fg("dim", "    │ ");
        for (const line of call.detail(width - 6, folds.expandedHere)) {
          lines.push(guide + line);
        }
      }
      return lines;
    },
    handleMouse(event: TuiMouseEvent) {
      if (event.type !== "click" || event.button !== "left" || expandAll) {
        return;
      }
      const group = event.y === 1;
      const card = group ? head.card : headers.get(event.y);
      if (!card) {
        return;
      }
      const set = group ? folds.closedGroups : folds.openCalls;
      if (!set.delete(card)) {
        set.add(card);
      }
      return {handled: true, render: true};
    },
  };
}
