import {pathToFileURL} from "node:url";
import {stripVTControlCharacters} from "node:util";
import {Type} from "typebox";
import {Compile} from "typebox/compile";
import type {Theme} from "@earendil-works/pi-coding-agent";
import {
  compositeTuiLine,
  getCapabilities,
  hyperlink,
  type ScrollView,
  sliceByColumn,
  stripTerminalSequences,
  type TuiAltScreen,
  type TuiMouseEvent,
  visibleWidth,
} from "@earendil-works/pi-tui";
import {ownerAt, panelPadding, type Stop} from "./stops.js";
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
export type ButtonArea = {
  copies: CopyAction[];
  openPath?: string;
  message?: CopyAction;
  end: number;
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
export type OutputBlock = {type: string; text?: string};
const outputs = new WeakMap<OutputBlock, {raw: string; text: string}>();
export function blockText(block: OutputBlock) {
  const raw = block.text ?? "";
  const cached = outputs.get(block);
  if (cached?.raw === raw) return cached.text;
  const text = outputText(raw);
  outputs.set(block, {raw, text});
  return text;
}

export function resultText(content: OutputBlock[]) {
  return content
    .filter((block) => block.type === "text")
    .map(blockText)
    .join("\n");
}

export function toolActions(
  {name, arguments: args}: {name: string; arguments: Record<string, unknown>},
  result: {details?: unknown; content: OutputBlock[]},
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
  const text = resultText(result.content);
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

const OPEN_BUTTON = " ↗ ";
type Action = CopyAction | {label: "open"; text: string};

export function buttonWidth(actions: CopyAction[], openPath?: string) {
  const space = openPath ? OPEN_BUTTON.length + 1 : 0;
  return actions.reduce(
    (size, action) => size + button(action).length + 1,
    space,
  );
}

export function callButtons(
  copies: CopyAction[],
  end: number,
  openPath?: string,
) {
  if (copies.length > 0 || openPath) return {copies, end, openPath};
}

// A long sources list can have more links than fit on the padding row.
// Reveal later URLs as Tab advances.
function fit(
  slot: CopyAction[],
  end: number,
  selected: CopyAction | undefined,
  openPath?: string,
) {
  const urls = slot.filter((action) => action.label === "URL");
  const fixed =
    urls.length < 2 ? slot : slot.filter((action) => action.label !== "URL");
  const controls: {action: Action; label: string}[] = [];
  if (openPath)
    controls.push({
      action: {label: "open", text: openPath},
      label: OPEN_BUTTON,
    });
  for (const action of fixed) controls.push({action, label: button(action)});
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
  action: Action;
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

function target(stops: Stop[], row: number) {
  const stop = ownerAt(stops, row);
  if (!stop?.buttons) return;
  // A tool action belongs to the header, not its expanded result.
  if (stop.kind !== "call" || row === stop.row) return stop;
}

function sameAction(hit: Hit, stop: Stop) {
  if (stop.buttons?.end !== hit.stop.buttons?.end) return false;
  if (hit.action.label === "open")
    return (
      stop.buttons?.openPath === hit.action.text &&
      stop.buttons.copies.length === hit.stop.buttons?.copies.length
    );
  const index = hit.stop.buttons?.copies.indexOf(hit.action) ?? -1;
  const action = stop.buttons?.copies[index];
  return (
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

export function buttonControls(tui: TuiAltScreen, view: ScrollView) {
  let pointer: Point | undefined;
  let hits: Hit[] = [];
  let paintedTop = 0;

  function hitAt(point: Point) {
    return hits.find((hit) => contains(hit, point));
  }

  function clear() {
    const changed = !!pointer;
    pointer = undefined;
    return changed;
  }

  function mouse(event: TuiMouseEvent, stops: Stop[]) {
    if (event.type !== "move") return;
    const next = target(stops, event.screenY + view.scrollTop);
    const previous = pointer && target(stops, pointer.screenY + view.scrollTop);
    const changed =
      next !== previous || (pointer && hitAt(pointer)) !== hitAt(event);
    pointer = next ? event : undefined;
    if (changed) tui["requestViewRender"]();
    if (next) return {handled: true, render: false};
  }

  function slotsFor(
    stop: Stop,
    {copies: actions, message, openPath}: ButtonArea,
  ) {
    const slots = new Map<number, CopyAction[]>();
    // Actions follow their content rows. Skip offscreen blocks even in a
    // single reply with a long list of links or code samples.
    const start = view.scrollTop - stop.row;
    if (openPath) slots.set(-start, []);
    let low = 0;
    let high = actions.length;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if ((actions[mid]?.offset ?? 0) < start) low = mid + 1;
      else high = mid;
    }
    for (let i = low; i < actions.length; i++) {
      const action = actions[i];
      if (!action || action === message) continue;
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
    if (!stop.buttons) return;
    const {copies: actions, end, openPath} = stop.buttons;
    function paintRow(
      y: number,
      line: string,
      slot: CopyAction[],
      right: number,
    ) {
      const controls = fit(slot, right, actions[choice], openPath);
      const size = controls.reduce((n, {label}) => n + label.length + 1, -1);
      let x = right - size;
      if (x < 1 || right > width) return;
      if (stop.kind === "message") {
        // Pi paints its scrollbar before our buttons. Only the transcript
        // needs trailing space, not the scrollbar in the final column.
        const content = view.isScrollbarVisible
          ? sliceByColumn(line, 0, width - 1)
          : line;
        if (visibleWidth(stripTerminalSequences(content).trimEnd()) > x) return;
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
        const linked =
          action.label === "open" && getCapabilities().hyperlinks
            ? hyperlink(label, pathToFileURL(action.text).href)
            : label;
        const text = theme.style(linked, {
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

    const slots = slotsFor(stop, stop.buttons);
    let message = stop.buttons.message;
    const row = stop.row - view.scrollTop;
    const bottom =
      stop.kind === "call"
        ? row
        : Math.min(view.viewportHeight - 1, stop.lastRow - view.scrollTop);
    const padding = panelPadding(stop);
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
      focus.lastRow - view.scrollTop,
    );
    const bar = theme.fg("accent", "▎");
    for (let y = Math.max(0, row); y <= bottom; y++) {
      const line = screen[y];
      if (line === undefined || (y === row && focus.marker === 0)) continue;
      screen[y] = compositeTuiLine(line, bar, 0, 1, width);
    }
  }

  return {
    clear,
    mouse,
    buttonAt(point: Point) {
      if (paintedTop !== view.scrollTop) return;
      const hit = hitAt(point);
      if (!hit) return;
      const matches = (stop: Stop) => sameAction(hit, stop);
      if (hit.action.label !== "open")
        return {action: {copy: hit.action.text}, matches};
      // Flashes composite after the buttons. Don't open a covered target.
      const line = tui.getScreenLines()[hit.y];
      if (
        line &&
        stripTerminalSequences(sliceByColumn(line, hit.x, hit.width)) ===
          OPEN_BUTTON
      )
        return {action: {path: hit.action.text}, matches};
    },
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
    },
    hint(focus: Stop | undefined, choice: number) {
      const hover = pointer && hitAt(pointer);
      if (!hover || hover.action.label === "open") return;
      const keyboard = focus?.buttons?.copies[choice];
      if (hover.action.label === "URL")
        return ` Click to copy URL: ${hover.action.text}`;
      const hint = ` Click to copy ${hover.action.label}`;
      return keyboard ? `${hint}  C copy ${keyboard.label}` : hint;
    },
  };
}
