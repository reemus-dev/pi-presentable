import type {Theme} from "@earendil-works/pi-coding-agent";
import {
  compositeTuiLine,
  type ScrollView,
  sliceByColumn,
  stripTerminalSequences,
  type TuiMouseEvent,
} from "@earendil-works/pi-tui";
import type {ActivityState} from "../frame/presentation.js";
import type {Stop} from "../frame/stops.js";
import {surfaces} from "../theme/surfaces.js";

/**
 * Extends each guide to its last visible descendant, working up from the
 * leaves.
 *
 * A stop's own bounds stay as they are for search, copy and navigation.
 */
export function measureGuides(stops: Stop[]) {
  for (let i = stops.length - 1; i >= 0; i--) {
    const child = stops[i];
    const parent = child?.parent;
    // A folded group can still show pending calls during a native prompt.
    if (!child || parent?.guideRows === undefined) continue;

    const bottom = Math.max(child.lastRow, child.row + (child.guideRows ?? 0));
    parent.guideRows = Math.max(parent.guideRows, bottom - parent.row);
  }
}

/**
 * Paints the fold guides over the viewport, outside Pi's searchable and
 * selectable text.
 *
 * Only the exact cells painted here answer clicks, even over a child header.
 */
export function foldGuides(view: ScrollView, state: ActivityState) {
  const hits = new Map<number, Exclude<Stop, {kind: "message"}>>();
  let columns = 0;
  let top = 0;

  return {
    paint(screen: string[], width: number, theme: Theme, stops: Stop[]) {
      hits.clear();
      columns = width;
      top = view.scrollTop;

      const fg = surfaces(theme).guide;
      const solid = theme.style(state.icons.guide, {fg});
      const dashed = theme.style(state.icons.nestedGuide, {fg});
      const bright = theme.fg("accent", state.icons.guide);
      const hover =
        state.hover?.kind === "guide" ? state.hover.target : undefined;

      for (const stop of stops) {
        const {marker, guideRows} = stop;
        if (
          guideRows === undefined ||
          guideRows === 0 ||
          marker === undefined ||
          stop.kind === "message" ||
          stop.kind === "images"
        ) {
          continue;
        }

        const first = stop.row - top + 1;
        if (first >= view.viewportHeight) break;

        const end = Math.min(view.viewportHeight, first + guideRows);
        const active = hover?.kind === stop.kind && hover.card === stop.card;
        // Disclosures start in column 1 and advance two cells per level.
        const muted = marker % 4 === 1 ? solid : dashed;

        for (let y = Math.max(0, first); y < end; y++) {
          const offset = top + y - stop.row;
          if (
            stop.guideGaps?.some(
              (gap) => offset >= gap.start && offset < gap.end,
            )
          ) {
            continue;
          }

          const line = screen[y];
          if (
            line === undefined ||
            stripTerminalSequences(sliceByColumn(line, marker, 1, true)).trim()
          ) {
            continue;
          }

          const painted = compositeTuiLine(
            line,
            active ? bright : muted,
            marker,
            1,
            width,
          );
          if (painted === line) continue;
          screen[y] = painted;
          hits.set(y * width + marker, stop);
        }
      }
    },
    mouse(event: TuiMouseEvent) {
      if (
        top !== view.scrollTop ||
        (event.type !== "move" && event.type !== "click")
      ) {
        return;
      }

      const target = hits.get(event.screenY * columns + event.x);
      if (!target || target.expandable === false) return;

      if (event.type === "move") {
        if (state.hover?.kind !== "guide" || state.hover.target !== target) {
          state.hover = {kind: "guide", target};
        }
        return {handled: true, render: false};
      }

      if (event.button !== "left" || !state.folds.isOpen(target)) return;
      state.toggle(target);
      return {handled: true, render: true};
    },
  };
}
