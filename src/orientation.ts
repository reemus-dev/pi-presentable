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
import type {Folds} from "./folds.js";
import type {SelectionFrame} from "./selection.js";
import {locate, ownerAt, panelPadding, type Stop} from "./stops.js";

// Search uses Pi's rendered lines and Pi's own matching, never raw payloads.
// On exit, keep only the selected result's path open in addition to prior folds.
const Search = Compile(
  Type.Object({
    query: Type.String(),
    selectedIndex: Type.Integer(),
    matches: Type.Array(Type.Unknown()),
  }),
);
const Match = Compile(
  Type.Object({segments: Type.Array(Type.Object({row: Type.Integer()}))}),
);
export function searchSession(tui: TuiAltScreen, folds: Folds) {
  let active: unknown;
  return (stops: Stop[]) => {
    const search: unknown = tui["activeSearch"];
    const searching =
      search !== null &&
      typeof search === "object" &&
      "query" in search &&
      typeof search.query === "string" &&
      !!search.query.trim();
    const previous = active;
    active = searching ? search : undefined;
    if (search === undefined && Search.Check(previous)) {
      const match = previous.matches[previous.selectedIndex];
      const row = Match.Check(match) ? match.segments[0]?.row : undefined;
      if (row !== undefined) revealMatch(stops, folds, row);
    }
    return searching;
  };
}

function revealMatch(stops: Stop[], folds: Folds, row: number) {
  const owner = ownerAt(stops, row);
  if (!owner) return;
  // A call header is visible without its result. Its parents still need to open.
  if (owner.kind !== "message" && (owner.kind !== "call" || row > owner.row))
    folds.reveal(owner);
  for (let parent = owner.parent; parent; parent = parent.parent) {
    if (parent.kind !== "message") folds.reveal(parent);
  }
}

export function keepReadingOpen(
  stops: Stop[],
  anchor: Stop | undefined,
  folds: Folds,
) {
  if (!anchor) return;
  const request = requestAt(stops, anchor.row);
  if (!request || request === anchor) return;
  folds.reveal({kind: "work", card: request.card});
}

function requestAt(stops: Stop[], row: number) {
  const turn = stops.findLast(
    (item) =>
      item.row <= row &&
      item.kind === "message" &&
      (item.role === "user" || item.role === "reply"),
  );
  if (turn?.kind === "message" && turn.role === "user") return turn;
}

function dividerRow(item: Stop) {
  return item.row - panelPadding(item) - 1;
}

// A focus report is only a reading bookmark. Keep no timestamps or second
// timeline. A terminal without focus reporting simply never shows the marker.
export function bookmark(
  view: ScrollView,
  stops: () => Stop[],
  redraw: () => void,
) {
  let left: Stop | undefined;
  let marker: Stop | undefined;
  let seen = false;
  let inserted: number | undefined;
  return {
    focus(incoming: boolean) {
      const current = stops();
      if (!incoming) {
        left = current.at(-1);
        return;
      }
      if (!left) return;
      const prior = locate(current, left);
      left = undefined;
      if (!prior) return;
      const first = current[current.indexOf(prior) + 1];
      if (first) {
        marker = first;
        seen = false;
        redraw();
      }
    },
    clear() {
      marker = undefined;
      left = undefined;
    },
    // Use existing spacing when possible. Adjacent calls need one blank
    // document row, with the divider itself painted outside search and copy.
    place(frame: Pick<SelectionFrame, "rows" | "spans"> & {stops: Stop[]}) {
      inserted = undefined;
      if (!marker) return;
      const item = locate(frame.stops, marker);
      if (!item) return;
      const row = dividerRow(item);
      if (frame.rows[row] === "") return;
      const at = row + 1;
      inserted = at;
      frame.rows = frame.rows.toSpliced(at, 0, "");
      for (const stop of frame.stops) {
        if (stop.row < at) {
          for (const gap of stop.guideGaps ?? []) {
            if (stop.row + gap.start >= at) {
              gap.start++;
              gap.end++;
            }
          }
          continue;
        }
        stop.row++;
        stop.lastRow++;
      }
      for (const span of frame.spans) {
        if (span.at >= at) span.at++;
      }
    },
    get insertedRow() {
      return inserted;
    },
    // Pi dispatches against the view's original measured child rows.
    mouse(event: TuiMouseEvent) {
      if (inserted === undefined || event.y < inserted) return event;
      if (event.y > inserted)
        return {...event, y: event.y - 1, height: event.height - 1};
    },
    paint(screen: string[], theme: Theme, width: number) {
      const item = marker && locate(stops(), marker);
      if (!item) return;
      const row = dividerRow(item) - view.scrollTop;
      if (row < 0 && seen) {
        marker = undefined;
        if (inserted !== undefined) redraw();
        return;
      }
      const line = screen[row];
      if (
        row < 0 ||
        row >= view.viewportHeight ||
        line === undefined ||
        stripTerminalSequences(sliceByColumn(line, 0, width - 1, true)).trim()
      )
        return;
      const text = width >= 32 ? " New since you left " : " New ";
      const room = width - 6;
      const length = Math.floor((room - visibleWidth(text)) / 2);
      if (length < 1) return;
      const rule = "─".repeat(length);
      const divider =
        theme.fg("dim", rule) + theme.fg("muted", text) + theme.fg("dim", rule);
      screen[row] = compositeTuiLine(
        line,
        divider,
        3,
        visibleWidth(divider),
        width,
      );
      seen = true;
    },
  };
}

// [UNTIL] Pi reports terminal focus to extensions. Pi's first input listener
// consumes both reports before onTerminalInput. Forward every input unchanged.
export function observeFocus(
  renderer: TuiAltScreen,
  focus: (incoming: boolean) => void,
) {
  const key = "handleViewportInput";
  const original: unknown = renderer[key];
  if (typeof original !== "function" || Object.hasOwn(renderer, key)) return;
  const observe = (data: string) => {
    const result: unknown = Reflect.apply(original, renderer, [data]);
    if (data === "\u001B[I" || data === "\u001B[O") focus(data === "\u001B[I");
    return result;
  };
  if (!Reflect.set(renderer, key, observe)) return;
  return () => {
    if (renderer[key] === observe) Reflect.deleteProperty(renderer, key);
  };
}
