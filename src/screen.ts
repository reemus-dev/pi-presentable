import {Type} from "typebox";
import {Compile} from "typebox/compile";
import {
  compositeTuiLine,
  type ScrollView,
  sliceByColumn,
  stripTerminalSequences,
  TuiAltScreen,
  visibleWidth,
} from "@earendil-works/pi-tui";
import {moved, selectedText, type SelectionFrame} from "./selection.js";
import type {Stop} from "./stops.js";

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
    if (
      stop.kind === "images" ||
      (stop.kind === "message" && stop.marker === undefined)
    )
      continue;
    const left = stop.marker ?? 0;
    const right = left + {message: 1, work: 2, group: 2, call: 3}[stop.kind];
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
    handleViewportInput: Type.Function([Type.String()], Type.Unknown()),
  }),
);

// Both native copy paths ask the same getter for the payload. Leave gestures,
// cell boundaries, copy-on-select and delivery to Pi.
function projectSelection(
  renderer: TuiAltScreen,
  host: ReturnType<typeof Screen.Parse>,
  view: ScrollView,
  active: () => boolean,
  fail: (error: unknown) => void,
) {
  const native = host.getActiveSelectionText.bind(host);
  let frame: SelectionFrame | undefined;

  function text() {
    // Ask Pi first. Finding a lost hook resets the selection, and Pi copies
    // the last reply when a copy finds no text.
    const plain = native();
    if (!active()) return plain;
    try {
      const bounds = host.getSelectionBounds();
      if (
        !frame ||
        !Selection.Check(bounds) ||
        bounds.start.scrollView !== view
      )
        return plain;
      const value = selectedText(
        frame,
        bounds.start.row,
        bounds.end.row,
        (line, row) => host.getSelectionColumns(line, row, bounds),
      );
      return value ?? plain;
    } catch (error) {
      fail(error);
      // An uncertain selection must not fall through to copying the last reply.
      return "";
    }
  }

  function update(next: SelectionFrame) {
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
  }

  // A selection anchored in rows we stop presenting is stale.
  function reset() {
    frame = undefined;
    const anchor = host.selectionAnchor;
    if (Anchor.Check(anchor) && anchor.scrollView === view)
      renderer.resetTextSelection();
  }

  return {text, update, reset};
}

type Labels = {hint: string; latest: string};
const EditorBox = Compile(
  Type.Object({
    component: Type.Unknown(),
    rect: Type.Object({y: Type.Integer(), height: Type.Integer()}),
    lines: Type.Array(Type.String()),
  }),
);

// Pi's dock can contain pending messages and widgets on either side of the
// editor. Use its measured box, never a row offset from the footer. Leave
// clipped editors and borders with hidden-line counts alone.
function paintBorder(
  screen: string[],
  width: number,
  box: unknown,
  editor: unknown,
  labels: Labels,
) {
  if (
    !EditorBox.Check(box) ||
    box.component !== editor ||
    box.rect.height !== box.lines.length
  )
    return;
  const row = box.rect.y + box.rect.height - 1;
  let line = screen[row];
  if (!line || stripTerminalSequences(line) !== "─".repeat(width)) return;
  if (labels.hint) {
    line = compositeTuiLine(
      line,
      labels.hint,
      2,
      visibleWidth(labels.hint),
      width,
    );
    screen[row] = line;
  }
  if (!labels.latest) return;
  const size = visibleWidth(labels.latest);
  const column = width - size - 2;
  screen[row] = compositeTuiLine(line, labels.latest, column, size, width);
  return {row, column, width: size};
}

// [UNTIL] Pi exposes a viewport decoration pass. The primary scroll view is
// the first full-width child at (0, 0). Use the floating Latest pass after
// search and before overlays and selection. Pi handles clicks on its rectangle.
type Paint = (
  screen: string[],
  width: number,
  selection: unknown,
) => Labels | undefined;

// [UNTIL] Pi exposes focus and scrollbar events. The viewport consumes
// both before extension listeners. A marker can defer a press until drag.
type ViewportInput = (data: string) => boolean;

// Replace Pi's methods on one renderer together, each only while it is still
// Pi's own. The result removes those still ours and keeps anyone else's.
function replaceMethods(
  renderer: TuiAltScreen,
  methods: Record<string, unknown>,
) {
  const replaced: [string, unknown][] = [];
  function restore() {
    for (const [key, value] of replaced.splice(0)) {
      if (Reflect.get(renderer, key) === value)
        Reflect.deleteProperty(renderer, key);
    }
  }
  try {
    for (const [key, value] of Object.entries(methods)) {
      if (
        Object.hasOwn(renderer, key) ||
        Reflect.get(renderer, key) !==
          Reflect.get(TuiAltScreen.prototype, key) ||
        !Reflect.set(renderer, key, value)
      ) {
        restore();
        return;
      }
      replaced.push([key, value]);
    }
  } catch (error) {
    restore();
    throw error;
  }
  return restore;
}

function attach(
  tui: TuiAltScreen,
  view: ScrollView,
  attached: () => boolean,
  paint: Paint,
  fail: (error: unknown) => void,
  input: ViewportInput,
) {
  // The stable TUI proxy binds valueOf to the current renderer. Restore only
  // that instance, even if Pi switches renderers before widget disposal.
  const renderer = tui.valueOf();
  const host: unknown = renderer;
  if (!(renderer instanceof TuiAltScreen) || !Screen.Check(host)) return;

  // Another extension can replace a method later, or keep calling ours after
  // we restore. Each hook passes straight to Pi unless these three and the
  // document's hooks, which `attached` checks, are all ours.
  const active = () =>
    tui.valueOf() === renderer &&
    renderer["compositeScrollToEndIndicator"] === composite &&
    renderer["getActiveSelectionText"] === selection.text &&
    renderer["handleViewportInput"] === observe;
  const intact = () => active() && attached();
  const selection = projectSelection(renderer, host, view, intact, fail);
  const fallback = host.compositeScrollToEndIndicator.bind(host);
  const bounds = host.getSelectionBounds.bind(host);
  const nativeInput = host.handleViewportInput.bind(host);
  let editorRows: {y: number; height: number} | undefined;

  function composite(
    screen: string[],
    layout: {
      primaryScrollView?: ScrollView;
      root?: {children?: {children?: unknown[]}[]};
    },
    width: number,
  ) {
    if (!intact() || layout.primaryScrollView !== view)
      return fallback(screen, layout, width);
    try {
      const labels = paint(screen, width, bounds());
      const editor = layout.root?.children?.[1]?.children?.[3];
      editorRows =
        EditorBox.Check(editor) && editor.component === tui.children[4]
          ? editor.rect
          : undefined;
      const rect =
        labels && paintBorder(screen, width, editor, tui.children[4], labels);
      // Prompts, overlays and clipped editors can leave no usable border.
      if (!rect) return fallback(screen, layout, width);
      Reflect.set(renderer, "scrollToEndIndicatorRect", rect);
      return screen;
    } catch (error) {
      fail(error);
      return fallback(screen, layout, width);
    }
  }

  function observe(data: string) {
    if (intact()) {
      try {
        if (input(data)) return {consume: true};
      } catch (error) {
        fail(error);
      }
    }
    return nativeInput(data);
  }

  const release = replaceMethods(renderer, {
    compositeScrollToEndIndicator: composite,
    getActiveSelectionText: selection.text,
    handleViewportInput: observe,
  });
  if (!release) return;

  return {
    renderer,
    active,
    update: selection.update,
    inEditor(row: number) {
      return (
        editorRows &&
        row >= editorRows.y &&
        row < editorRows.y + editorRows.height
      );
    },
    copy(text: string) {
      if (active())
        void Promise.resolve(host.copyTextToClipboard(text)).catch(() =>
          tui.flash("Copy failed"),
        );
    },
    restore() {
      release();
      selection.reset();
    },
  };
}

// A mode switch retains the widget and viewport but replaces the renderer.
// Attach on the first `sync` and again whenever the renderer changes.
export function decorate(
  tui: TuiAltScreen,
  view: ScrollView,
  attached: () => boolean,
  paint: Paint,
  fail: (error: unknown) => void,
  input: ViewportInput,
) {
  let current: ReturnType<typeof attach>;
  return {
    sync() {
      if (current?.renderer === tui.valueOf()) return;
      current?.restore();
      current =
        tui.mode === "fullscreen"
          ? attach(tui, view, attached, paint, fail, input)
          : undefined;
    },
    active: () => current?.active() ?? false,
    inEditor: (row: number) => current?.active() && current.inEditor(row),
    copy: (text: string) => current?.copy(text),
    update: (frame: SelectionFrame) => current?.update(frame),
    restore: () => current?.restore(),
  };
}
