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

function sameHit(a: Hit, b: Hit) {
  return (
    a.stop.card === b.stop.card &&
    a.action.label === b.action.label &&
    a.action.text === b.action.text &&
    a.x === b.x &&
    a.y === b.y
  );
}

export function copyControls(
  tui: TuiAltScreen,
  view: ScrollView,
  deliver: (text: string) => void,
) {
  let pointer: Point | undefined;
  let hits: Hit[] = [];
  let pressed: Hit | undefined;
  let pressTop = 0;

  function target(stops: Stop[], point: Point) {
    const row = point.screenY + view.scrollTop;
    return stops.find(
      (stop) =>
        stop.copy &&
        row >= stop.row - stop.copy.above &&
        row <= stop.row + stop.copy.below,
    );
  }

  function hitAt(point: Point) {
    return hits.find((hit) => contains(hit, point));
  }

  function clear() {
    const changed = !!pointer;
    pointer = undefined;
    return changed;
  }

  function mouse(event: TuiMouseEvent, stops: Stop[]) {
    if (event.type === "move") {
      const next = target(stops, event);
      const previous = pointer && target(stops, pointer);
      const changed =
        next !== previous || (pointer && hitAt(pointer)) !== hitAt(event);
      pointer = next ? event : undefined;
      if (next) return {handled: true, render: changed};
      if (changed) return {handled: false, render: true};
    }
    if (event.button !== "left") return;
    // An unhandled press lets Pi start a drag even on a button. Pi only
    // dispatches click if the release stayed on the original cell.
    if (event.type === "press") {
      pressed = hitAt(event);
      pressTop = view.scrollTop;
      // Adjacent buttons sit on one word of whitespace in Pi's document.
      // A quick second click must not turn into a double-click selection.
      if (pressed) tui.resetTextSelection();
    }
    if (event.type === "drag") pressed = undefined;
    if (event.type === "click" && pressed) {
      const hit = hitAt(event);
      if (hit && sameHit(pressed, hit)) deliver(hit.action.text);
      pressed = undefined;
      return {handled: true, render: true};
    }
  }

  function slotsFor(stop: Stop, actions: CopyAction[]) {
    const slots = new Map<number, CopyAction[]>();
    for (const action of actions) {
      if (stop.kind === "message" && action.label === "Markdown") continue;
      const y =
        stop.row -
        view.scrollTop +
        (action.offset ?? 0) -
        (stop.kind === "message" ? 1 : 0);
      if (y < 0 || y >= view.viewportHeight) continue;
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
    for (let y = Math.max(0, row - above); y <= bottom; y++) {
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

  function reconcilePress() {
    // A moving viewport can turn a stationary press into a multi-row
    // selection before Pi dispatches click. Cancel only before a real drag.
    const held = pressed;
    if (!held) return;
    if (
      tui["selectionPressActive"] !== true ||
      tui["selectionDragged"] !== false
    ) {
      pressed = undefined;
      return;
    }
    if (
      pressTop !== view.scrollTop ||
      !hits.some((hit) => sameHit(held, hit))
    ) {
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
      if (stops) {
        const stop = (pointer && target(stops, pointer)) ?? focus;
        if (stop) buttons(screen, width, theme, stop, choice);
      } else {
        clear();
      }
      reconcilePress();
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
