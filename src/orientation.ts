import {Type} from "typebox";
import {Compile} from "typebox/compile";
import {
  SkillInvocationMessageComponent,
  type Theme,
} from "@earendil-works/pi-coding-agent";
import {
  compositeTuiLine,
  type ScrollView,
  stripTerminalSequences,
  type TuiAltScreen,
  visibleWidth,
} from "@earendil-works/pi-tui";
import {locate, type Stop} from "./navigation.js";
import type {ActivityState} from "./presentation.js";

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
export function searchSession(tui: TuiAltScreen, state: ActivityState) {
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
      if (row !== undefined) revealMatch(stops, state, row);
    }
    return searching;
  };
}

function revealMatch(stops: Stop[], state: ActivityState, row: number) {
  let stop = stops.findLast((item) => item.row <= row);
  while (stop) {
    if (stop.kind === "work") {
      state.seenWork.add(stop.card);
      state.openWork.add(stop.card);
    } else if (stop.kind === "group") state.closedGroups.delete(stop.card);
    else if (stop.kind === "call" && stop.row < row)
      state.openCalls.add(stop.card);
    const {parent, parentKind} = stop;
    stop =
      parent &&
      stops.find((item) => item.card === parent && item.kind === parentKind);
  }
}

type Rendered = {rows: readonly string[]; top: number; width: number};

export function requestLabel(
  rendered: Rendered | undefined,
  stop: Stop | undefined,
) {
  if (!stop || !rendered) return "";
  const index = stop.row - rendered.top;
  const line = (at: number) =>
    stripTerminalSequences(rendered.rows[at] ?? "")
      .replaceAll(/\p{Cc}/gu, "")
      .trim();
  const heading = line(index);
  if (stop.card instanceof SkillInvocationMessageComponent) {
    // Expanded cards move the visible skill name onto the next line.
    if (heading === "[skill]") return `${heading} ${line(index + 1)}`;
    return heading.replace(/ \([^()]* to expand\)$/u, "");
  }
  return heading.replace(/^❯\s*/u, "");
}

export function keepReadingOpen(
  stops: Stop[],
  anchor: Stop | undefined,
  state: ActivityState,
) {
  if (!anchor) return;
  const request = requestAt(stops, anchor.row);
  if (!request || request === anchor) return;
  state.openWork.add(request.card);
  state.seenWork.add(request.card);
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

// A focus report is only a reading bookmark. Keep no timestamps or second
// timeline. A terminal without focus reporting simply never shows the marker.
export function bookmark(
  view: ScrollView,
  stops: () => Stop[],
  redraw: () => void,
) {
  let left: {last: Stop; request?: Stop} | undefined;
  let marker: Stop | undefined;
  return {
    focus(incoming: boolean) {
      const current = stops();
      if (!incoming) {
        const last = current.at(-1);
        left = last && {last, request: requestAt(current, last.row)};
        return;
      }
      if (!left) return;
      const {last, request} = left;
      left = undefined;
      const prior = locate(current, last);
      let first: Stop | undefined;
      if (prior) {
        first =
          prior.kind === "group" && last.kind === "message"
            ? prior
            : current[current.indexOf(prior) + 1];
      } else if (request) {
        // A queued follow-up can settle Work and hide the last tool.
        first = locate(current, {kind: "work", card: request.card});
      }
      if (first) {
        marker = first;
        redraw();
      }
    },
    clear() {
      marker = undefined;
      left = undefined;
    },
    paint(screen: string[], theme: Theme, width: number) {
      const item = marker && locate(stops(), marker);
      if (!item) return "";
      const row = item.row - view.scrollTop - 1;
      const text = "── Since you were away";
      const line = screen[row];
      if (
        row >= 0 &&
        row < view.viewportHeight &&
        line !== undefined &&
        !stripTerminalSequences(line).trim() &&
        width > visibleWidth(text) + 4
      ) {
        screen[row] = compositeTuiLine(
          line,
          theme.fg("muted", text),
          2,
          visibleWidth(text),
          width,
        );
        return "";
      }
      return row >= 0 && row < view.viewportHeight
        ? " Since you were away"
        : "";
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
