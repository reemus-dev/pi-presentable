import type {Theme} from "@earendil-works/pi-coding-agent";
import {
  type Component,
  type Focusable,
  getKeybindings,
  Input,
  matchesKey,
  truncateToWidth,
  type TUI,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import {keyHint} from "./hints.js";
import {ICONS} from "./icons.js";
import {
  type Key,
  LIMITS,
  type Preferences,
  type Scope,
  SETTING_KEYS,
  type settings,
} from "./settings.js";

const LABELS = {
  "icons.style": "Icon style",
  "reading.width": "Reading width",
  "tools.groups.defaultState": "Tool groups",
  "images.compact.rows": "Compact height",
  "images.expanded.rows": "Expanded height",
} satisfies Record<Key, string>;
const SECTIONS: Partial<Record<Key, string>> = {
  "icons.style": "Appearance",
  "tools.groups.defaultState": "Activity",
  "images.compact.rows": "Image previews",
};

function display(key: Key, value: Preferences[Key]) {
  switch (value) {
    case "unicode":
      return "Unicode";
    case "nerd":
      return "Nerd Font";
    case "expanded":
      return "Expanded";
    case "collapsed":
      return "Collapsed";
    case "full":
      return "Full";
    case 0:
      return "Off";
    default:
      return key === "reading.width"
        ? `${value} columns`
        : `${value} ${value === 1 ? "row" : "rows"}`;
  }
}

function description(key: Key, values: Preferences, columns: number) {
  switch (key) {
    case "icons.style":
      return "Check for missing or uneven icons.";
    case "reading.width": {
      const limit = values[key];
      const available = Math.max(0, columns - 4);
      return typeof limit === "number" && limit > available
        ? `Only ${available} columns fit here. Enter a number or “full”.`
        : "Requests and replies wrap here. Code and tables can be wider. Enter a number or “full”.";
    }
    case "tools.groups.defaultState":
      return values[key] === "expanded"
        ? "Show individual calls in each group. Open a call to inspect its result."
        : "Show a summary for each group. Open it to see individual calls.";
    case "images.compact.rows":
      return values[key] === 0
        ? "Show only the image count until you expand the request or result."
        : "Thumbnail height limit. Enter 0 for count only.";
    case "images.expanded.rows":
      return "Height limit per expanded image.";
  }
}

function illustration(
  key: Key,
  values: Preferences,
  theme: Theme,
  room: number,
) {
  if (key === "icons.style" && room >= 2) {
    return (["unicode", "nerd"] as const).map((style) => {
      const i = ICONS[style];
      const sample = `${display(key, style).padEnd(11)}${i.progress} ${i.track.user} ${i.track.reply}  ${i.collapsed} ${i.expanded}  ${i.headingLabels[0]}  ${i.copy} ${i.open} ${i.zoomIn} ${i.latest}`;
      return theme.fg(values[key] === style ? "accent" : "muted", sample);
    });
  }
  if (key !== "images.compact.rows" && key !== "images.expanded.rows") {
    return [];
  }
  const height = values[key];
  const tile = theme.bg("selectedBg", " ".repeat(16));
  return Array.from({length: Math.min(room, height)}, (_, row) =>
    row === 0 && height > room
      ? tile + theme.fg("dim", `  ${room} of ${height} rows`)
      : tile,
  );
}

function footer(
  theme: Theme,
  width: number,
  selected: Key,
  scope: Scope,
  editing: boolean,
) {
  const hint = keyHint(theme);
  function align(action: string, fixed: string) {
    const room = Math.max(0, width - visibleWidth(fixed));
    const text = truncateToWidth(action, Math.max(0, room - 1), "");
    return text + " ".repeat(room - visibleWidth(text)) + fixed;
  }

  const wide = width >= 75;
  const escape = theme.fg("accent", "Esc");
  if (editing) {
    return align(
      hint(width < 37 ? "↵" : "Enter", "confirm"),
      wide ? hint("Esc", "cancel") : escape,
    );
  }
  const toggle =
    selected === "icons.style" || selected === "tools.groups.defaultState";
  const short = toggle ? hint("←→", "switch") : hint("↵", "edit");
  if (width < 37) return align(short, theme.fg("accent", "Tab  R  Esc"));

  const gap = width >= 79 ? "   " : "  ";
  const reset = hint("R", scope === "global" ? "reset" : "inherit");
  const tab = hint("Tab", width >= 44 ? "switch scope" : "scope");
  const fixed = [tab, reset, wide ? hint("Esc", "close ") : escape].join(gap);
  const step = hint("←→", "step");
  if (!wide) {
    const action = toggle || width < 50 ? short : step + gap + short;
    return align(action, fixed);
  }
  const controls = toggle ? short : step + gap + hint("Enter", "set value");
  return align(hint("↑↓", "move") + gap + controls, fixed);
}

export function settingsPanel(
  tui: TUI,
  theme: Theme,
  current: ReturnType<typeof settings>,
  apply: () => void,
  close: () => void,
): Component & Focusable {
  let focused = false;
  let scope: Scope = "global";
  let selected: Key = "icons.style";
  let input: Input | undefined;
  let error = "";
  const targets = new Map<number, (x: number) => void>();

  function select(key: Key) {
    selected = key;
    error = "";
    input = undefined;
  }

  function move(delta: number) {
    const count = SETTING_KEYS.length;
    const index = (SETTING_KEYS.indexOf(selected) + delta + count) % count;
    select(SETTING_KEYS[index] ?? selected);
  }

  function save(value?: string) {
    try {
      current.save(scope, selected, value);
    } catch (cause) {
      error =
        cause instanceof RangeError
          ? cause.message
          : "Could not save. Check the settings file and its permissions.";
      return;
    }
    select(selected);
    apply();
  }

  function adjust(delta: number) {
    const values = current[scope];
    if (selected === "icons.style") {
      save(values[selected] === "unicode" ? "nerd" : "unicode");
      return;
    }
    if (selected === "tools.groups.defaultState") {
      save(values[selected] === "expanded" ? "collapsed" : "expanded");
      return;
    }

    const value = values[selected];
    const {min, max} = LIMITS[selected];
    const available = Math.min(max, Math.max(min, tui.terminal.columns - 4));
    if (value === "full") {
      if (delta < 0) save(String(available));
      return;
    }
    if (selected === "reading.width" && delta > 0 && value >= available) {
      save("full");
      return;
    }
    const next = value + delta;
    if (next >= min && next <= max) save(String(next));
  }

  function edit() {
    const value = current[scope][selected];
    if (typeof value !== "number" && value !== "full") {
      adjust(1);
      return;
    }
    input = new Input({
      prompt: "",
      placeholder: String(value),
      placeholderStyle: (text) => theme.fg("dim", text),
    });
    input.focused = focused;
    input.onEscape = () => select(selected);
    input.onSubmit = (text) => {
      if (text.trim()) {
        save(text.trim().toLowerCase());
      } else {
        select(selected);
      }
    };
  }

  function switchScope() {
    scope = scope === "global" ? "project" : "global";
    select(selected);
  }

  function context(columns: number, width: number, height: number) {
    const values = current[scope];
    const env = current.environment[selected];
    const project = current.overrides[selected];
    let source = "";
    if (env !== undefined) {
      source = `Environment sets ${display(selected, env)}.`;
    } else if (project !== undefined) {
      source =
        scope === "global"
          ? `This project uses ${display(selected, project)}.`
          : `Global: ${display(selected, current.global[selected])}.`;
    }
    const explain = description(selected, values, columns);
    // Let readers compare both fonts even when the dock has only three rows.
    const samples = selected === "icons.style" && height >= 3;
    const text =
      error ||
      (samples
        ? source || explain
        : [source, explain].filter(Boolean).join(" "));
    const limit = samples && !error ? height - 2 : height;
    const wrapped = wrapTextWithAnsi(text, width);
    if (wrapped.length > limit) {
      wrapped.splice(
        limit - 1,
        wrapped.length,
        truncateToWidth(wrapped.slice(limit - 1).join(" "), width, "…"),
      );
    }
    const lines = wrapped.map((line) =>
      theme.fg(error ? "error" : "muted", line),
    );
    const room = height - lines.length;
    if (!error && room > 0) {
      const gap = room > 3 && height > 4 && room !== values[selected];
      if (gap) lines.push("");
      lines.push(...illustration(selected, values, theme, room - Number(gap)));
    }
    while (lines.length < height) lines.push("");
    return lines;
  }

  const muted = (text: string) => theme.fg("muted", text);
  const border = (text: string) => theme.fg("border", text);
  const divider = (text: string) => theme.fg("borderMuted", text);

  const accent = (text: string) => theme.fg("accent", theme.bold(text));

  function header(columns: number) {
    const tabs =
      (scope === "global" ? accent("Global") : muted("Global")) +
      divider(" │ ") +
      (scope === "project" ? accent("Project") : muted("Project"));
    const start = Math.max(0, width - visibleWidth(tabs));
    targets.set(0, (x) => {
      const offset = x - start;
      if (offset < 0 || offset >= 16 || (offset >= 6 && offset < 9)) return;
      const target = offset < 6 ? "global" : "project";
      if (target !== scope) switchScope();
    });
    const title = start >= 15 ? accent("Presentable") + " " : "";
    const gap = Math.max(0, start - visibleWidth(title) - 1);
    const end = columns - left - width;
    return (
      border("─".repeat(Math.max(0, left - 1)) + (left ? " " : "")) +
      title +
      border("─".repeat(gap) + (start ? " " : "")) +
      tabs +
      border(" " + "─".repeat(Math.max(0, end - 1)))
    );
  }

  function setting(key: Key, width: number, row: number) {
    const active = key === selected;
    const label = (active ? theme.fg("accent", "› ") : "  ") + LABELS[key];
    const valueLeft = Math.max(
      3,
      Math.min(29, Math.max(18, width - 23), width - 11),
    );
    const value = display(key, current[scope][key]);
    const inherited =
      scope === "project" && current.overrides[key] === undefined;
    const tag =
      inherited && width - valueLeft >= value.length + 10
        ? muted("inherited")
        : "";
    const padded = tag
      ? value.padEnd(Math.min(14, width - valueLeft - 9))
      : value;
    let field = (active ? padded : muted(padded)) + tag;
    if (active && input) {
      field = input.render(Math.max(1, width - valueLeft))[0] ?? "";
    }
    targets.set(row, (x) => {
      if (x >= width || (input && active)) return;
      select(key);
      if (x >= valueLeft) edit();
    });
    const title = truncateToWidth(label, valueLeft - 1);
    const line = title + " ".repeat(valueLeft - visibleWidth(title)) + field;
    if (!active) return line;
    const padding = " ".repeat(Math.max(0, width - visibleWidth(line)));
    return theme.bg("selectedBg", line + padding);
  }

  let left = 0;
  let width = 0;
  return {
    get focused() {
      return focused;
    },
    set focused(value) {
      focused = value;
      if (input) input.focused = value;
    },
    invalidate() {},
    handleInput(data) {
      error = "";
      if (input) {
        input.handleInput(data);
        return;
      }
      const kb = getKeybindings();
      if (kb.matches(data, "tui.select.cancel")) close();
      else if (kb.matches(data, "tui.select.up")) move(-1);
      else if (kb.matches(data, "tui.select.down")) move(1);
      else if (matchesKey(data, "left")) adjust(-1);
      else if (matchesKey(data, "right")) adjust(1);
      else if (kb.matches(data, "tui.select.confirm") || data === " ") edit();
      else if (matchesKey(data, "tab")) switchScope();
      else if (matchesKey(data, "r") || matchesKey(data, "shift+r")) save();
    },
    handleMouse(event) {
      const x = event.x - left;
      if (event.type === "wheel" && event.wheelDelta !== undefined && !input) {
        move(Math.sign(event.wheelDelta));
      } else if (
        event.type === "click" &&
        event.button === "left" &&
        x >= 0 &&
        x < width
      ) {
        targets.get(event.y)?.(x);
      }
      const focus =
        event.button === "left" &&
        (event.type === "press" || event.type === "click");
      return {handled: true, focus};
    },
    render(columns) {
      targets.clear();
      width = Math.max(1, Math.min(columns - 4, 86));
      left = Math.max(0, Math.floor((columns - width) / 2));
      const height = tui.terminal.rows;
      const split = width >= 76 && height >= 28;
      const grouped = split || height >= 32;
      const listWidth = split ? Math.max(38, Math.floor(width / 2) - 1) : width;
      const line = divider("─".repeat(columns));
      const rows = [header(columns)];
      const first = Math.min(
        2,
        Math.max(0, SETTING_KEYS.indexOf(selected) - 1),
      );
      const visible =
        height < 14 ? SETTING_KEYS.slice(first, first + 3) : SETTING_KEYS;
      const listStart = rows.length + 1;
      for (const key of visible) {
        const section = SECTIONS[key];
        if (section && grouped) {
          rows.push("", theme.bold(theme.fg("muted", section)));
        }
        rows.push(setting(key, listWidth, rows.length));
      }
      if (split) {
        const separator = divider(" │  ");
        const right = listWidth + visibleWidth(separator);
        const details = context(
          columns,
          width - right,
          rows.length - listStart,
        );
        for (const [index, detail] of details.entries()) {
          const row = listStart + index;
          const label = truncateToWidth(rows[row] ?? "", listWidth);
          rows[row] =
            label +
            " ".repeat(listWidth - visibleWidth(label)) +
            separator +
            detail;
        }
        rows.push("");
      } else {
        if (grouped) rows.push(line);
        let area = height < 14 ? 2 : 3;
        if (height >= 24) area = 4;
        if (grouped) area = Math.min(11, height - 28);
        rows.push(...context(columns, width, area));
        if (grouped) rows.push("");
      }
      if (grouped) rows.push(line);
      rows.push(footer(theme, width, selected, scope, !!input));
      const output = rows.map((row, index) =>
        index === 0 || row === line
          ? truncateToWidth(row, columns)
          : " ".repeat(left) + truncateToWidth(row, width),
      );
      if (grouped) output.push(border("─".repeat(columns)));
      return output;
    },
  };
}
