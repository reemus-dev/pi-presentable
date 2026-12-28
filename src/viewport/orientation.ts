import {Type} from "typebox";
import {Compile} from "typebox/compile";
import type {Theme} from "@earendil-works/pi-coding-agent";
import {
  compositeTuiLine,
  isKeyRepeat,
  type ScrollView,
  sliceByColumn,
  stripTerminalSequences,
  type TuiAltScreen,
  type TuiMouseEvent,
  visibleWidth,
} from "@earendil-works/pi-tui";
import type {Folds} from "../activity/folds.js";
import {locate, ownerAt, panelPadding, type Stop} from "../frame/stops.js";
import type {SelectionFrame} from "../messages/selection.js";
import {searchAction} from "./keys.js";

const SearchToggle = Compile(
  Type.Object({toggleSearch: Type.Function([], Type.Void())}),
);
const SearchControls = Compile(
  Type.Object({
    activeSearch: Type.Object({
      overlay: Type.Object({isFocused: Type.Function([], Type.Boolean())}),
    }),
    closeSearch: Type.Optional(Type.Function([], Type.Void())),
    navigateSearch: Type.Function([Type.Number()], Type.Void()),
  }),
);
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

/**
 * Tracks Pi's search, which matches its own rendered lines.
 *
 * When search ends, only the path to the selected result opens, in addition to
 * earlier folds.
 */
export function searchSession(
  tui: TuiAltScreen,
  folds: Folds,
  view: ScrollView,
) {
  let active: unknown;
  let anchor: Stop | undefined;

  function expand(stops: Stop[]) {
    anchor = undefined;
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
      if (row !== undefined) {
        const stop = revealMatch(stops, folds, row);
        if (
          row >= view.scrollTop &&
          row < view.scrollTop + view.viewportHeight
        ) {
          anchor = stop;
        }
      }
    }

    return searching;
  }

  function restoredTop(stops: Stop[], top: number) {
    if (!anchor) return;
    const next = locate(stops, anchor);
    if (next) return top + next.row - anchor.row;
  }

  function open(data: string) {
    const host: unknown = tui;
    if (!SearchToggle.Check(host)) return;
    if (!isKeyRepeat(data)) host.toggleSearch();
    return {consume: true};
  }

  // Pi consumes its own search shortcuts before this listener runs.
  function input(data: string) {
    if (tui.mode !== "fullscreen" || !tui.hasOverlay()) return false;
    const host: unknown = tui;
    if (!SearchControls.Check(host) || !host.activeSearch.overlay.isFocused()) {
      return false;
    }
    const action = searchAction(data);
    if (!action) return false;
    if (action === "exit") {
      if (!host.closeSearch) return false;
      if (!isKeyRepeat(data)) host.closeSearch();
    } else {
      host.navigateSearch(action === "previous" ? -1 : 1);
    }
    return true;
  }

  return {expand, restoredTop, open, input};
}

/** Native rows inside Work need not have their own navigation stop. */
function enclosingWork(stops: Stop[], row: number) {
  const work = stops.findLast((stop) => stop.kind === "work" && stop.row < row);
  if (work?.guideRows === undefined) return;
  const offset = row - work.row;
  if (offset > work.guideRows) return;
  if (work.guideGaps?.some(({start, end}) => offset >= start && offset < end)) {
    return;
  }
  return work;
}

function revealMatch(stops: Stop[], folds: Folds, row: number) {
  const direct = ownerAt(stops, row);
  const owner = direct ?? enclosingWork(stops, row);
  if (!owner) return;

  // A call header is visible without its result. Its parents still need to open.
  if (owner.kind !== "message" && (owner.kind !== "call" || row > owner.row)) {
    folds.reveal(owner);
  }

  for (let parent = owner.parent; parent; parent = parent.parent) {
    if (parent.kind !== "message") folds.reveal(parent);
  }

  // Visible thinking moves with the following stop, not the preceding call:
  // closing that call removes its result above the match.
  return direct ?? stops.find((stop) => stop.row > row);
}

function dividerRow(item: Stop) {
  return item.row - panelPadding(item) - 1;
}

/**
 * Marks where new activity starts after the reader leaves and returns.
 *
 * This is only a reading bookmark, so it keeps no timestamps. Without focus
 * reports from the terminal, the marker never shows.
 */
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
    /**
     * Uses existing spacing when possible.
     *
     * Adjacent calls need one blank document row. The divider itself is painted
     * later, outside search and copy.
     */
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
          if (stop.guideRows !== undefined && stop.row + stop.guideRows >= at) {
            stop.guideRows++;
          }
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
    /**
     * Removes the inserted row from an event, because Pi dispatches against the
     * rows the view measured.
     */
    mouse(event: TuiMouseEvent) {
      if (inserted === undefined || event.y < inserted) return event;
      if (event.y > inserted) {
        return {...event, y: event.y - 1, height: event.height - 1};
      }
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
      ) {
        return;
      }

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
