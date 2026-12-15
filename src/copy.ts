import {stripVTControlCharacters} from "node:util";
import {Type} from "typebox";
import {Compile} from "typebox/compile";
import type {Theme} from "@earendil-works/pi-coding-agent";
import {
  compositeTuiLine,
  type ScrollView,
  sliceByColumn,
  stripTerminalSequences,
  type TuiAltScreen,
  type TuiMouseEvent,
  visibleWidth,
} from "@earendil-works/pi-tui";
import type {Stop} from "./navigation.js";
import {surfaces} from "./surfaces.js";

export type CopyAction = {
  label:
    | "command"
    | "script"
    | "displayed text"
    | "output"
    | "excerpt"
    | "patch"
    | "content"
    | "Markdown"
    | "quoted Markdown"
    | "URL"
    | "code";
  text: string;
  // Content row relative to the inspection stop.
  offset?: number;
  paddingAbove?: boolean;
};
export type CopyArea = {
  actions: CopyAction[];
  end: number;
  above: number;
  below: number;
};

const Details = Compile(
  Type.Object({
    patch: Type.Optional(Type.String()),
    truncation: Type.Optional(Type.Object({truncated: Type.Boolean()})),
    linesTruncated: Type.Optional(Type.Boolean()),
    matchLimitReached: Type.Optional(Type.Number()),
    entryLimitReached: Type.Optional(Type.Number()),
    resultLimitReached: Type.Optional(Type.Number()),
  }),
);

function truncated(details?: ReturnType<typeof Details.Parse>) {
  return (
    details?.truncation?.truncated === true ||
    details?.linesTruncated === true ||
    details?.entryLimitReached !== undefined ||
    details?.matchLimitReached !== undefined ||
    details?.resultLimitReached !== undefined
  );
}

export function outputText(output: string) {
  return stripVTControlCharacters(stripTerminalSequences(output)).replaceAll(
    /(?![\t\n])\p{Cc}|[\uFFF9-\uFFFB]/gu,
    "",
  );
}

// Pi reprojects history on every frame. Avoid scanning earlier results again
// while another call streams, but never reuse text after an in-place update.
type OutputBlock = {text?: string};
const outputs = new WeakMap<OutputBlock, {raw: string; text: string}>();
export function blockText(block: OutputBlock) {
  const raw = block.text ?? "";
  const cached = outputs.get(block);
  if (cached?.raw === raw) return cached.text;
  const text = outputText(raw);
  outputs.set(block, {raw, text});
  return text;
}

export function toolActions(
  {name, arguments: args}: {name: string; arguments: Record<string, unknown>},
  result: {details?: unknown; content: {text?: string}[]},
): CopyAction[] {
  const details = Details.Check(result.details) ? result.details : undefined;
  if (name === "edit")
    return details?.patch ? [{label: "patch", text: details.patch}] : [];
  if (name === "write") {
    const {content} = args;
    return typeof content === "string" && content
      ? [{label: "content", text: content}]
      : [];
  }
  const actions: CopyAction[] = [];
  if (name === "bash" && typeof args.command === "string" && args.command)
    actions.push({label: "command", text: args.command});
  // Match Pi's text renderer: do not copy invisible OSC targets or binary
  // controls from recorded output. Keep source patches and writes intact.
  const text = result.content.map(blockText).join("\n");
  if (text) {
    const excerpt =
      truncated(details) ||
      (name === "read" &&
        (typeof args.limit === "number" ||
          (typeof args.offset === "number" && args.offset > 1)));
    actions.push({label: excerpt ? "excerpt" : "output", text});
  }
  return actions;
}

function button({label}: CopyAction) {
  if (label === "script") return " <> ";
  if (label === "command") return " >_ ";
  return " ⧉ ";
}

export function buttonWidth(actions: CopyAction[]) {
  return actions.reduce((size, action) => size + button(action).length + 1, 0);
}

// A long sources list can have more links than fit on the padding row.
// Reveal later URLs as Tab advances.
function fit(
  slot: CopyAction[],
  end: number,
  selected: CopyAction | undefined,
) {
  const urls = slot.filter((action) => action.label === "URL");
  const fixed =
    urls.length < 2 ? slot : slot.filter((action) => action.label !== "URL");
  const controls = fixed.map((action) => ({
    action,
    label: button(action),
  }));
  if (urls.length < 2) return controls;
  const room = Math.max(0, end - buttonWidth(fixed));
  const count = Math.floor(room / (4 + String(urls.length).length));
  const index = selected ? urls.indexOf(selected) : -1;
  const start = Math.max(0, index - count + 1);
  for (const [i, action] of urls.slice(start, start + count).entries())
    controls.push({
      action,
      label: ` ⧉${start + i + 1} `,
    });
  return controls;
}

type Hit = {
  stop: Stop;
  action: CopyAction;
  x: number;
  y: number;
  width: number;
};
type Point = Pick<TuiMouseEvent, "screenX" | "screenY">;

function contains(hit: Hit, point: Point) {
  return (
    hit.y === point.screenY &&
    point.screenX >= hit.x &&
    point.screenX < hit.x + hit.width
  );
}

// Stops are in document order. The next stop can own the padding just
// above its marker; otherwise the preceding stop owns the content row.
function target(stops: Stop[], row: number) {
  let low = 0;
  let high = stops.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    const stop = stops[mid];
    if (!stop) return;
    if (row < stop.row - (stop.copy?.above ?? 0)) high = mid;
    else if (row > stop.row + (stop.copy?.below ?? 0)) low = mid + 1;
    else return stop.copy ? stop : undefined;
  }
}

function sameAction(hit: Hit, stop: Stop | undefined) {
  const index = hit.stop.copy?.actions.indexOf(hit.action) ?? -1;
  const action = stop?.copy?.actions[index];
  return (
    stop?.card === hit.stop.card &&
    stop.kind === hit.stop.kind &&
    stop.row === hit.stop.row &&
    stop.copy?.end === hit.stop.copy?.end &&
    (stop.kind !== "message" ||
      (hit.stop.kind === "message" &&
        stop.part === hit.stop.part &&
        stop.role === hit.stop.role)) &&
    action?.label === hit.action.label &&
    action.text === hit.action.text &&
    action.offset === hit.action.offset &&
    action.paddingAbove === hit.action.paddingAbove
  );
}

export function copyControls(
  tui: TuiAltScreen,
  view: ScrollView,
  deliver: (text: string) => void,
) {
  let pointer: Point | undefined;
  let hits: Hit[] = [];
  let paintedTop = 0;
  let pressed: {hit: Hit; point: Point; top: number} | undefined;

  function hitAt(point: Point) {
    return hits.find((hit) => contains(hit, point));
  }

  function clear() {
    const changed = !!pointer;
    pointer = undefined;
    return changed;
  }

  function move(event: Point, stops: Stop[]) {
    const next = target(stops, event.screenY + view.scrollTop);
    const previous = pointer && target(stops, pointer.screenY + view.scrollTop);
    const changed =
      next !== previous || (pointer && hitAt(pointer)) !== hitAt(event);
    pointer = next ? event : undefined;
    if (changed) tui["requestViewRender"]();
    if (next) return {handled: true, render: false};
  }

  function mouse(event: TuiMouseEvent, stops: Stop[]) {
    if (event.type === "move") return move(event, stops);
    if (event.type === "wheel" && pressed) {
      if (stationary()) tui.resetTextSelection();
      pressed = undefined;
    }
    if (event.button !== "left") return;
    // Leave the press to Pi so a drag can start even on a button.
    if (event.type === "press") {
      const hit = hitAt(event);
      pressed = hit && {hit, point: event, top: paintedTop};
      // Adjacent buttons sit on one word of whitespace in Pi's document.
      // A quick second click must not turn into a double-click selection.
      if (pressed) tui.resetTextSelection();
    }
    if (event.type === "drag") pressed = undefined;
    // Pi compares document cells on release, so following output can turn
    // a stationary click into a selection (and trigger copy-on-select).
    if (event.type !== "release" || !pressed) return;
    const {point, hit, top} = pressed;
    pressed = undefined;
    if (
      event.screenX !== point.screenX ||
      event.screenY !== point.screenY ||
      !stationary()
    )
      return;
    tui.resetTextSelection();
    if (validPress(stops, hit, top)) deliver(hit.action.text);
    return {handled: true, render: true};
  }

  function slotsFor(stop: Stop, actions: CopyAction[]) {
    const slots = new Map<number, CopyAction[]>();
    // Actions follow their content rows. Skip offscreen blocks even in a
    // single reply with a long list of links or code samples.
    const start = view.scrollTop - stop.row;
    let low = 0;
    let high = actions.length;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if ((actions[mid]?.offset ?? 0) < start) low = mid + 1;
      else high = mid;
    }
    for (let i = low; i < actions.length; i++) {
      const action = actions[i];
      if (!action) continue;
      if (stop.kind === "message" && action.label === "Markdown") continue;
      const y =
        (action.offset ?? 0) - start - Number(action.paddingAbove === true);
      if (y < 0) continue;
      if (y >= view.viewportHeight) break;
      const slot = slots.get(y) ?? [];
      slot.push(action);
      slots.set(y, slot);
    }
    return slots;
  }

  function buttons(
    screen: string[],
    width: number,
    theme: Theme,
    stop: Stop,
    choice: number,
  ) {
    if (!stop.copy) return;
    const {actions, end, above, below} = stop.copy;
    function paintRow(
      y: number,
      line: string,
      slot: CopyAction[],
      right: number,
    ) {
      const controls = fit(slot, right, actions[choice]);
      const size = controls.reduce((n, {label}) => n + label.length + 1, -1);
      let x = right - size;
      if (x < 1 || right > width) return;
      if (stop.kind === "message") {
        // Only use trailing space, never a gap inside code or a wide glyph.
        if (visibleWidth(stripTerminalSequences(line).trimEnd()) > x) return;
      } else if (
        stripTerminalSequences(sliceByColumn(line, x, size, true)).trim()
      ) {
        return;
      }
      for (const {action, label} of controls) {
        const hit = {stop, action, x, y, width: label.length};
        const hot = pointer
          ? contains(hit, pointer)
          : actions[choice] === action;
        const text = theme.style(label, {
          fg: hot ? "accent" : "muted",
          bg: hot ? "selectedBg" : surfaces(theme).hover,
        });
        screen[y] = compositeTuiLine(
          screen[y] ?? "",
          text,
          x,
          label.length,
          width,
        );
        hits.push(hit);
        x += label.length + 1;
      }
      return true;
    }

    const slots = slotsFor(stop, actions);
    let message =
      stop.kind === "message" && actions[0]?.label === "Markdown"
        ? actions[0]
        : undefined;
    const row = stop.row - view.scrollTop;
    const bottom = Math.min(view.viewportHeight - 1, row + below);
    const padding =
      stop.kind === "message" && stop.role === "progress" ? 0 : above;
    for (let y = Math.max(0, row - padding); y <= bottom; y++) {
      const line = screen[y];
      if (line === undefined) continue;
      const slot = slots.get(y);
      if (slot) {
        paintRow(y, line, slot, end);
        continue;
      }
      if (!message) continue;
      if (paintRow(y, line, [message], width - 1)) message = undefined;
    }
  }

  // Inspection is a viewport decoration, not searchable or selectable text.
  function focusBar(
    screen: string[],
    width: number,
    theme: Theme,
    focus: Stop,
  ) {
    const row = focus.row - view.scrollTop;
    const bottom = Math.min(
      view.viewportHeight - 1,
      row + (focus.bodyRows ?? focus.copy?.below ?? 0),
    );
    const bar = theme.fg("accent", "▎");
    for (let y = Math.max(0, row); y <= bottom; y++) {
      const line = screen[y];
      if (line === undefined || (y === row && focus.marker === 0)) continue;
      screen[y] = compositeTuiLine(line, bar, 0, 1, width);
    }
  }

  function stationary() {
    return (
      tui["selectionPressActive"] === true && tui["selectionDragged"] === false
    );
  }

  function validPress(stops: Stop[], hit: Hit, top: number) {
    return (
      (top === view.scrollTop ||
        (view.isFollowingEnd && top < view.scrollTop)) &&
      sameAction(hit, target(stops, top + hit.y))
    );
  }

  function reconcilePress(stops: Stop[] | undefined) {
    if (!pressed) return;
    if (!stationary()) pressed = undefined;
    else if (!stops || !validPress(stops, pressed.hit, pressed.top)) {
      tui.resetTextSelection();
      pressed = undefined;
    }
  }

  return {
    clear,
    mouse,
    paint(
      screen: string[],
      width: number,
      theme: Theme,
      stops: Stop[] | undefined,
      focus: Stop | undefined,
      choice: number,
    ) {
      hits = [];
      paintedTop = view.scrollTop;
      if (stops) {
        if (focus?.kind === "message" && focus.marker !== undefined)
          focusBar(screen, width, theme, focus);
        const stop =
          (pointer && target(stops, pointer.screenY + view.scrollTop)) ?? focus;
        if (stop) buttons(screen, width, theme, stop, choice);
      } else {
        clear();
      }
      reconcilePress(stops);
    },
    hint(focus: Stop | undefined, choice: number) {
      const hover = pointer && hitAt(pointer);
      if (!hover) return;
      const keyboard = focus?.copy?.actions[choice];
      if (hover.action.label === "URL")
        return ` Click to copy URL: ${hover.action.text}`;
      const hint = ` Click to copy ${hover.action.label}`;
      return keyboard ? `${hint}  C copy ${keyboard.label}` : hint;
    },
  };
}
