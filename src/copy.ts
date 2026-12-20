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
import type {Control} from "./controls.js";
import {keyHint} from "./hints.js";
import {ICONS, type Icons} from "./icons.js";
import {isTurn, ownerAt, type Stop} from "./stops.js";
import {surfaces} from "./surfaces.js";

// ─── Copy actions ───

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
    | "quote contents"
    | "URL"
    | "code";
  text: string;
  /** Content row relative to the inspection stop. */
  offset?: number;
  /** Exclusive right edge of the rendered Markdown block. */
  end?: number;
  paddingAbove?: boolean;
};

export type ButtonArea = {
  copies: CopyAction[];
  openPath?: string;
  message?: CopyAction;
  headerEnd?: number;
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

export type OutputBlock = {type: string; text?: string};

/**
 * Cleaned text of each result block.
 *
 * Pi renders history on every frame, so this avoids scanning earlier results
 * again while another call streams. A block updated in place has new raw text
 * and is read again.
 */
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

  if (name === "edit") {
    return details?.patch ? [{label: "patch", text: details.patch}] : [];
  }
  if (name === "write") {
    const {content} = args;
    return typeof content === "string" && content
      ? [{label: "content", text: content}]
      : [];
  }

  const actions: CopyAction[] = [];
  if (name === "bash" && typeof args.command === "string" && args.command) {
    actions.push({label: "command", text: args.command});
  }

  // Match Pi's text renderer, which leaves out invisible OSC targets and binary
  // controls. Patches and written content stay exact.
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

// ─── Buttons ───

function button({label}: Action, icons: Icons) {
  const key =
    label === "script" || label === "command" || label === "open"
      ? label
      : "copy";
  return ` ${icons[key]} `;
}

type Action = CopyAction | {label: "open"; text: string};

export function buttonWidth(actions: CopyAction[], openPath?: string) {
  // Reserve the larger style so switching icons never reflows a cached header.
  const width = actions.reduce(
    (size, action) =>
      size +
      Math.max(
        visibleWidth(button(action, ICONS.unicode)),
        visibleWidth(button(action, ICONS.nerd)),
      ),
    openPath ? 3 : 0,
  );
  return width ? width + 1 : 0;
}

export function callButtons(
  copies: CopyAction[],
  end: number,
  openPath?: string,
) {
  if (copies.length > 0 || openPath) return {copies, headerEnd: end, openPath};
}

function urlButton(icons: Icons, number: number) {
  return ` ${icons.copy} ${number} `;
}

/**
 * Lays out the buttons of one row.
 *
 * A long list of sources can have more links than fit, so later URLs appear as
 * Tab advances.
 */
function fit(
  icons: Icons,
  slot: CopyAction[],
  end: number,
  selected: CopyAction | undefined,
  openPath?: string,
) {
  const urls = slot.filter((action) => action.label === "URL");
  const fixed =
    urls.length < 2 ? slot : slot.filter((action) => action.label !== "URL");

  const controls: {action: Action; label: string}[] = [];
  if (openPath) {
    const action: Action = {label: "open", text: openPath};
    controls.push({action, label: button(action, icons)});
  }
  for (const action of fixed) {
    controls.push({action, label: button(action, icons)});
  }
  if (urls.length < 2) return controls;

  const room = controls.reduce(
    (n, {label}) => n - visibleWidth(label) - 1,
    end,
  );
  const count = Math.max(
    0,
    Math.floor(room / (visibleWidth(urlButton(icons, urls.length)) + 1)),
  );
  const index = selected ? urls.indexOf(selected) : -1;
  const start = Math.max(0, index - count + 1);

  for (const [i, action] of urls.slice(start, start + count).entries()) {
    controls.push({
      action,
      label: urlButton(icons, start + i + 1),
    });
  }

  return controls;
}

// ─── Controls ───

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

export function buttonControls(
  tui: TuiAltScreen,
  view: ScrollView,
  state: {icons: Icons},
) {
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

    // Actions follow their content rows. Offscreen blocks are skipped, because
    // one reply can hold a long list of links or code samples.
    const start = view.scrollTop - stop.row;
    if (openPath) slots.set(-start, []);

    for (const action of actions) {
      if (action === message) continue;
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
    const {copies: actions, headerEnd, openPath} = stop.buttons;

    function paintRow(
      y: number,
      line: string,
      slot: CopyAction[],
      right: number,
    ) {
      const controls = fit(state.icons, slot, right, actions[choice], openPath);
      const gap = stop.kind === "call" ? 0 : 1;
      const size = controls.reduce(
        (n, {label}) => n + visibleWidth(label) + gap,
        -gap,
      );

      let x = right - size;
      if (x < 1 || right > width) return;

      if (stop.kind === "message") {
        // Pi paints its scrollbar before our buttons, so leave out the final
        // column when checking for text.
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
        const hit = {stop, action, x, y, width: visibleWidth(label)};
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
          hit.width,
          width,
        );
        hits.push(hit);
        x += hit.width + gap;
      }

      return true;
    }

    const slots = slotsFor(stop, stop.buttons);
    let message = stop.buttons.message;

    const row = stop.row - view.scrollTop;
    const top = row - (stop.above ?? 0);
    const last = stop.lastRow - view.scrollTop;
    const bottom =
      stop.kind === "call" ? row : Math.min(view.viewportHeight - 1, last);
    const preferBottom =
      isTurn(stop) && last === bottom && last - top + 1 > view.viewportHeight;

    const first = Math.max(0, top);
    for (let offset = 0; offset <= bottom - first; offset++) {
      const y = preferBottom ? bottom - offset : first + offset;
      const line = screen[y];
      if (line === undefined) continue;

      const slot = slots.get(y);
      if (slot) {
        const end = headerEnd ?? slot[0]?.end;
        if (end !== undefined) paintRow(y, line, slot, end);
        continue;
      }

      if (!message) continue;
      if (paintRow(y, line, [message], width - 1)) message = undefined;
    }
  }

  /**
   * Inspection is a viewport decoration, so it stays out of search and
   * selection.
   */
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
    const bar = theme.fg("accent", state.icons.focus);

    for (let y = Math.max(0, row); y <= bottom; y++) {
      const line = screen[y];
      if (line === undefined || (y === row && focus.marker === 0)) continue;
      screen[y] = compositeTuiLine(line, bar, 0, 1, width);
    }
  }

  return {
    clear,
    mouse,
    buttonAt(point: Point): Control | undefined {
      if (paintedTop !== view.scrollTop) return;

      const hit = hitAt(point);
      if (!hit) return;
      if (hit.action.label !== "open") return {copy: hit.action.text};

      // Pi paints its notifications after the buttons, so check that this button
      // isn't covered.
      const line = tui.getScreenLines()[hit.y];
      if (
        line &&
        stripTerminalSequences(sliceByColumn(line, hit.x, hit.width)) ===
          button(hit.action, state.icons)
      ) {
        return {path: hit.action.text};
      }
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
        if (focus?.kind === "message" && focus.marker !== undefined) {
          focusBar(screen, width, theme, focus);
        }

        const stop =
          (pointer && target(stops, pointer.screenY + view.scrollTop)) ?? focus;
        if (stop) buttons(screen, width, theme, stop, choice);
      } else {
        clear();
      }
    },
    hint(theme: Theme, focus: Stop | undefined, choice: number) {
      const hover = pointer && hitAt(pointer);
      if (!hover || hover.action.label === "open") return;

      const keyboard = focus?.buttons?.copies[choice];
      if (hover.action.label === "URL") {
        return ` Click to copy URL: ${hover.action.text}`;
      }

      const hint = ` Click to copy ${hover.action.label}`;
      return keyboard
        ? `${hint}  ${keyHint(theme)("C", `Copy ${keyboard.label}`)}`
        : hint;
    },
  };
}
