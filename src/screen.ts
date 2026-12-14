import {Type} from "typebox";
import {Compile} from "typebox/compile";
import {
  compositeTuiLine,
  type ScrollView,
  sliceByColumn,
  stripTerminalSequences,
  TuiAltScreen,
} from "@earendil-works/pi-tui";
import type {Stop} from "./navigation.js";
import {moved, selectedText, type SelectionFrame} from "./selection.js";

const Point = Type.Object({
  scrollView: Type.Unknown(),
  row: Type.Integer(),
  col: Type.Integer(),
  boundary: Type.Optional(Type.Boolean()),
});
const Anchor = Compile(Point);
const Selection = Compile(Type.Object({start: Point, end: Point}));

// Pi applies inverse video after compositing. Remove the marker's own color
// and inspection inversion only where Pi will invert it, never in the document.
export function selectedMarkers(
  screen: string[],
  width: number,
  view: ScrollView,
  stops: Stop[],
  bounds: unknown,
) {
  if (!Selection.Check(bounds) || bounds.start.scrollView !== view) return;
  const {start, end} = bounds;
  for (const stop of stops) {
    const {row} = stop;
    const y = row - view.scrollTop;
    if (row < start.row || y < 0) continue;
    if (row > end.row || y >= view.viewportHeight) break;
    const line = screen[y];
    if (!line) continue;
    if (stop.kind === "message" && stop.marker === undefined) continue;
    const left = stop.marker ?? 0;
    const right = left + {message: 1, group: 2, call: 3}[stop.kind];
    const from = row === start.row ? Math.max(left, start.col) : left;
    const to =
      row === end.row
        ? Math.min(right, end.col + (end.boundary ? 0 : 1))
        : right;
    if (to <= from) continue;
    const text = stripTerminalSequences(
      sliceByColumn(line, from, to - from, true),
    );
    screen[y] = compositeTuiLine(line, text, from, to - from, width);
  }
}

const Screen = Compile(
  Type.Object({
    getSelectionBounds: Type.Function([], Type.Unknown()),
    getSelectionColumns: Type.Function(
      [Type.String(), Type.Number(), Type.Unknown()],
      Type.Object({start: Type.Integer(), end: Type.Integer()}),
    ),
    getActiveSelectionText: Type.Function([], Type.Optional(Type.String())),
    selectionAnchor: Type.Optional(Type.Unknown()),
    copyTextToClipboard: Type.Function([Type.String()], Type.Unknown()),
    compositeScrollToEndIndicator: Type.Function(
      [Type.Array(Type.String()), Type.Unknown(), Type.Number()],
      Type.Array(Type.String()),
    ),
  }),
);

// Both native copy paths ask the same getter for the payload. Leave gestures,
// cell boundaries, copy-on-select and delivery to Pi.
function projectSelection(
  renderer: TuiAltScreen,
  host: ReturnType<typeof Screen.Parse>,
  view: ScrollView,
) {
  const key = "getActiveSelectionText";
  if (
    Object.hasOwn(renderer, key) ||
    renderer[key] !== TuiAltScreen.prototype[key]
  )
    return;
  const native = host.getActiveSelectionText.bind(host);
  let frame: SelectionFrame | undefined;
  function text() {
    const bounds = host.getSelectionBounds();
    if (!frame || !Selection.Check(bounds) || bounds.start.scrollView !== view)
      return native();
    const value = selectedText(
      frame,
      bounds.start.row,
      bounds.end.row,
      (line, row) => host.getSelectionColumns(line, row, bounds),
    );
    return value ?? native();
  }
  if (!Reflect.set(renderer, key, text)) return;
  return {
    update(next: SelectionFrame) {
      const previous = frame;
      frame = next;
      const anchor = host.selectionAnchor;
      if (!Anchor.Check(anchor) || anchor.scrollView !== view) return;
      const bounds = host.getSelectionBounds();
      const {start, end} = Selection.Check(bounds)
        ? bounds
        : {start: anchor, end: anchor};
      if (!previous || moved(previous, next, start.row, end.row))
        renderer.resetTextSelection();
    },
    restore() {
      if (renderer[key] === text) {
        const anchor = host.selectionAnchor;
        if (Anchor.Check(anchor) && anchor.scrollView === view)
          renderer.resetTextSelection();
        Reflect.deleteProperty(renderer, key);
      }
    },
  };
}

// [UNTIL] Pi exposes a viewport decoration pass. The primary scroll view is
// the first full-width child at (0, 0). Use the floating Latest pass after
// search and before overlays and selection. Latest itself lives in the dock.
type Paint = (screen: string[], width: number, selection: unknown) => void;

function attach(tui: TuiAltScreen, view: ScrollView, paint: Paint) {
  // The stable TUI proxy binds valueOf to the current renderer. Restore only
  // that instance, even if Pi switches renderers before widget disposal.
  const renderer = tui.valueOf();
  const key = "compositeScrollToEndIndicator";
  const host: unknown = renderer;
  if (
    !(renderer instanceof TuiAltScreen) ||
    Object.hasOwn(renderer, key) ||
    renderer[key] !== TuiAltScreen.prototype[key] ||
    !Screen.Check(host)
  )
    return;
  const active = () =>
    tui.valueOf() === renderer && renderer[key] === composite;
  const fallback = host[key].bind(host);
  const selection = host.getSelectionBounds.bind(host);
  function composite(
    screen: string[],
    layout: {primaryScrollView?: ScrollView},
    width: number,
  ) {
    if (!active() || layout.primaryScrollView !== view)
      return fallback(screen, layout, width);
    paint(screen, width, selection());
    return screen;
  }
  if (!Reflect.set(renderer, key, composite)) return;
  Reflect.set(renderer, "scrollToEndIndicatorRect", undefined);
  const projection = projectSelection(renderer, host, view);
  return {
    renderer,
    update: (frame: SelectionFrame) => projection?.update(frame),
    active,
    copy(text: string) {
      if (active())
        void Promise.resolve(host.copyTextToClipboard(text)).catch(() =>
          tui.flash("Copy failed"),
        );
    },
    restore() {
      projection?.restore();
      if (renderer[key] === composite) Reflect.deleteProperty(renderer, key);
    },
  };
}

// A mode switch retains the widget and viewport but replaces the renderer.
export function decorate(tui: TuiAltScreen, view: ScrollView, paint: Paint) {
  let current = attach(tui, view, paint);
  return {
    sync() {
      if (current?.renderer === tui.valueOf()) return;
      current?.restore();
      current =
        tui.mode === "fullscreen" ? attach(tui, view, paint) : undefined;
    },
    active: () => current?.active() ?? false,
    copy: (text: string) => current?.copy(text),
    update: (frame: SelectionFrame) => current?.update(frame),
    restore: () => current?.restore(),
  };
}
