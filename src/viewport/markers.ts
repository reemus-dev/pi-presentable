import {Type} from "typebox";
import {Compile} from "typebox/compile";
import type {Theme} from "@earendil-works/pi-coding-agent";
import {
  compositeTuiLine,
  type ScrollView,
  sliceByColumn,
  stripTerminalSequences,
  truncateToWidth,
  type TuiAltScreen,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import {isTurn, type Stop, type Turn} from "../frame/stops.js";
import {outputText} from "../messages/copy.js";
import type {Icons} from "../theme/icons.js";
import {fill, surfaces} from "../theme/surfaces.js";

const Pointer = Type.Object({
  x: Type.Integer(),
  y: Type.Integer(),
  button: Type.Integer(),
  release: Type.Boolean(),
});
const Mouse = Compile(Pointer);
type MouseEvent = ReturnType<typeof Mouse.Parse>;

const Host = Compile(
  Type.Object({
    parseSgrMouseEvent: Type.Function([Type.String()], Type.Unknown()),
    handleScrollbarMouseEvent: Type.Function([Pointer], Type.Boolean()),
    updateScrollbarHover: Type.Function(
      [Type.Integer(), Type.Integer()],
      Type.Unknown(),
    ),
  }),
);

type Point = {x: number; y: number};
type Hover = {row: number; offset: number; pointer: Point};
type Panel = {left: number; top: number; items: Turn[]};
type Press = {event: MouseEvent; track: boolean; turn?: Turn};

// ─── Preview panel ───

/**
 * Finds the rows where a preview can open.
 *
 * Pi draws Kitty images down from their anchor, so each preview stays within
 * one run of text rows beside its marker.
 */
function previewSpace(screen: string[], height: number) {
  const blocked = new Set<number>();
  for (let y = 0; y < height; y++) {
    const line = screen[y] ?? "";
    const kitty = line.indexOf("\u001B_G");
    if (kitty >= 0) {
      const controls = line.slice(kitty + 3, line.indexOf(";", kitty));
      const count = Number(
        /(?:^|,)r=(\d+)(?:,|$)/u.exec(controls)?.[1] ?? height,
      );
      for (let i = y; i < Math.min(height, y + count); i++) blocked.add(i);
    }
  }

  const space = new Map<number, {start: number; end: number}>();
  let start = 0;
  for (let end = 0; end <= height; end++) {
    if (end < height && !blocked.has(end)) continue;
    if (end - start >= 3) {
      const bounds = {start, end};
      for (let y = start; y < end; y++) space.set(y, bounds);
    }
    start = end + 1;
  }

  return space;
}

function cell(line: string | undefined, column: number) {
  return stripTerminalSequences(sliceByColumn(line ?? "", column, 1, true));
}

/**
 * Reads the preview from the rendered rows, so it shows the transformed message
 * and not the raw session entry.
 */
function excerpt(
  turn: Turn,
  rows: readonly string[],
  prefix: number,
  icons: Icons,
) {
  const first = turn.row - prefix;
  const line = outputText(rows[first] ?? "").trim();
  const marker = icons[turn.role];
  const text = line.startsWith(marker)
    ? line.slice(marker.length).trim()
    : line;

  const next =
    turn.marker !== undefined && turn.row < turn.lastRow
      ? outputText(rows[first + 1] ?? "").trim()
      : "";

  return (
    [text, next].join(" ").trim() ||
    (turn.role === "user" ? "Request" : "Reply")
  );
}

function drawPanel(
  screen: string[],
  theme: Theme,
  column: number,
  bounds: {start: number; end: number},
  hover: Hover,
  turns: Turn[],
  icons: Icons,
  preview: (turn: Turn) => string,
) {
  const height = bounds.end - bounds.start;
  const count = Math.min(turns.length, 8, height - 2);
  if (count < 1) return;

  const offset = Math.min(hover.offset, turns.length - count);
  const items = turns.slice(offset, offset + count);
  const width = Math.min(56, column - 1);
  const excerpts = items.map(preview);

  if (turns.length === 1 && height >= 4 && items[0]) {
    const [first, ...rest] = wrapTextWithAnsi(excerpts[0] ?? "", width - 6);
    if (first && rest.length > 0) {
      items.push(items[0]);
      excerpts.splice(0, 1, first, rest.join(" "));
    }
  }

  const top = Math.max(
    bounds.start,
    Math.min(
      hover.row - Math.floor(items.length / 2) - 1,
      bounds.end - items.length - 2,
    ),
  );
  const left = column - width;

  const colors = surfaces(theme);
  const border = (start: string, end: string, label: string) =>
    theme.fg(
      "dim",
      start + label + "─".repeat(width - 2 - visibleWidth(label)) + end,
    );
  const range =
    count < turns.length
      ? ` ${offset + 1}–${offset + count}/${turns.length} `
      : "";
  const lines = [border("╭", "╮", truncateToWidth(range, width - 2))];

  for (const [index, turn] of items.entries()) {
    const active =
      hover.pointer.x >= left &&
      hover.pointer.x < column &&
      items[hover.pointer.y - top - 1] === turn;
    const glyph =
      index && turns.length === 1
        ? " "
        : theme.fg("accent", icons.track[turn.role]);

    const text = truncateToWidth(excerpts[index] ?? "", width - 6, "…");
    const edge = theme.fg("dim", "│");
    const body = fill(
      theme,
      ` ${glyph} ${text}`,
      width - 2,
      active ? colors.hover : colors.reply.bg,
    );
    lines.push(edge + body + edge);
  }

  lines.push(border("╰", "╯", ""));
  const painted = lines.map((line, i) =>
    compositeTuiLine(screen[top + i] ?? "", line, left, width, column + 1),
  );

  // Pi leaves image rows untouched, so a panel over one would have invisible
  // click targets.
  if (painted.some((line, i) => line === screen[top + i])) return;
  for (const [i, line] of painted.entries()) screen[top + i] = line;
  return {left, top, items};
}

// ─── Scrollbar markers ───

export function conversationMarkers(
  tui: TuiAltScreen,
  view: ScrollView,
  theme: Theme,
  jump: (turn: Turn) => void,
  clearHover: () => void,
  state: {icons: Icons},
) {
  const groups = new Map<number, Turn[]>();
  const hits = new Map<number, string>();
  let rows: readonly string[] = [];
  let prefix = 0;
  let column = 0;

  let hover: Hover | undefined;
  let panel: Panel | undefined;
  let pressed: Press | undefined;

  function dismiss() {
    pressed = undefined;
    if (!hover) return;

    const {pointer} = hover;
    hover = undefined;
    panel = undefined;

    // Pi keeps the track active while the pointer crosses into the panel, so
    // report where the pointer really is.
    const host: unknown = tui;
    if (Host.Check(host)) {
      if (pointer.x !== column) host.updateScrollbarHover(pointer.x, pointer.y);
      tui["requestViewRender"]();
    }
  }

  function layout(stops: Stop[], height: number, content: readonly string[]) {
    rows = content;
    prefix = height - rows.length;
    groups.clear();
    if (height <= view.viewportHeight) return;

    for (const stop of stops) {
      if (!isTurn(stop)) continue;
      const row = Math.floor((stop.row * view.viewportHeight) / height);
      const group = groups.get(row);
      if (group) group.push(stop);
      else groups.set(row, [stop]);
    }
  }

  function paint(screen: string[], width: number, enabled: boolean) {
    hits.clear();
    column = width - 1;
    panel = undefined;

    if (
      !enabled ||
      width < 18 ||
      !view.isScrollbarVisible ||
      !Host.Check(tui)
    ) {
      dismiss();
      return;
    }

    const {icons} = state;
    const space = previewSpace(screen, view.viewportHeight);
    for (const [y, turns] of groups) {
      const line = screen[y];
      const first = turns[0];
      if (!first || !line || !space.has(y) || cell(line, column) !== "│") {
        continue;
      }

      const {track} = icons;
      const symbol = turns.length === 1 ? track[first.role] : track.shared;
      const glyph = view.isScrollbarActive ? symbol : track.idle;
      const marker = theme.fg(y === hover?.row ? "accent" : "dim", glyph);
      screen[y] = compositeTuiLine(line, marker, column, 1, width);
      hits.set(y, glyph);
    }

    if (!hover) return;

    const bounds = space.get(hover.row);
    const turns = groups.get(hover.row);
    if (bounds && turns && hits.has(hover.row)) {
      panel = drawPanel(
        screen,
        theme,
        column,
        bounds,
        hover,
        turns,
        icons,
        (turn) => excerpt(turn, rows, prefix, icons),
      );
    }
    if (!panel) dismiss();
  }

  function captured() {
    return (
      tui["scrollbarDrag"] !== undefined ||
      tui["selectionPressActive"] === true ||
      tui["mousePressTarget"] !== undefined ||
      tui["mouseCapture"] !== undefined
    );
  }

  function target({x, y}: Point) {
    // Pi paints notifications over our rightmost cells after composition, so
    // check that the marker still shows.
    if (x === column && hits.has(y)) {
      if (cell(tui.getScreenLines()[y], column) !== hits.get(y)) return;
      const group = groups.get(y);
      return {track: true, turn: group?.length === 1 ? group[0] : undefined};
    }

    if (
      panel &&
      x >= panel.left &&
      x < column &&
      y >= panel.top &&
      y <= panel.top + panel.items.length + 1
    ) {
      return {track: false, turn: panel.items[y - panel.top - 1]};
    }
  }

  function pointAt(pointer: Point, track: boolean) {
    if (track && hover?.row !== pointer.y) {
      panel = undefined;
      hover = {row: pointer.y, offset: 0, pointer};
    }

    if (!hover) return;
    hover.pointer = pointer;
    clearHover();

    const host: unknown = tui;
    if (Host.Check(host)) host.updateScrollbarHover(column, hover.row);
    tui["requestViewRender"]();
  }

  /**
   * Ends a press on a painted marker.
   *
   * Pi scrolls on press, so a marker's press is held back and returned to Pi
   * before the first drag event.
   */
  function finish(
    start: Press,
    event: MouseEvent,
    host: ReturnType<typeof Host.Parse>,
  ) {
    const {x, y, release} = event;
    pressed = undefined;

    if (release) {
      const turn = target(event)?.turn;
      if (
        turn &&
        x === start.event.x &&
        y === start.event.y &&
        turn.card === start.turn?.card &&
        turn.part === start.turn.part
      ) {
        dismiss();
        jump(turn);
      }
      return true;
    }

    dismiss();
    // A resize may have put ordinary text under the original press, so it goes
    // only to the scrollbar, not through the layout or Pi's selection handler.
    return !start.track || !host.handleScrollbarMouseEvent(start.event);
  }

  function input(data: string, enabled: boolean): boolean {
    const host: unknown = tui;
    if (
      !enabled ||
      !data.startsWith("\u001B[<") ||
      !Host.Check(host) ||
      captured()
    ) {
      dismiss();
      return false;
    }

    const event = host.parseSgrMouseEvent(data);
    if (!Mouse.Check(event)) return false;

    // SGR packs Shift, Alt and Ctrl in bits 2–4. Only this comparison ignores
    // them, so a drag handed to Pi keeps its original event.
    const button = event.button & ~28;

    if (pressed && (event.release || button === 32)) {
      return finish(pressed, event, host);
    }
    return handleMouse(event, button);
  }

  function handleMouse(event: MouseEvent, button: number) {
    const {x, y, release} = event;

    // The first move onto an auto-hidden track also reveals it. The paint pass
    // then checks whether Pi drew track or thumb at that row.
    if (
      !view.isScrollbarVisible &&
      view.scrollbar === "auto" &&
      button === 35 &&
      x === column &&
      groups.has(y)
    ) {
      pointAt(event, true);
      return true;
    }

    const hit = target(event);
    if (!hit || !view.isScrollbarVisible) {
      dismiss();
      return false;
    }

    if (release) return false;
    if (button === 35 || button === 0) {
      pointAt(event, hit.track);
      if (button === 0) {
        tui.resetTextSelection();
        pressed = {event, ...hit};
      }
      return true;
    }

    if (!hit.track && scrollPanel(event, button)) return true;
    dismiss();
    return false;
  }

  function scrollPanel(event: MouseEvent, button: number) {
    if (!hover || !panel || (button !== 64 && button !== 65)) return false;
    const max = (groups.get(hover.row)?.length ?? 0) - panel.items.length;
    if (max <= 0) return false;

    hover.offset = Math.min(
      max,
      Math.max(0, hover.offset + (button === 64 ? -1 : 1)),
    );
    pointAt(event, false);
    return true;
  }

  return {layout, input, paint, dismiss};
}
