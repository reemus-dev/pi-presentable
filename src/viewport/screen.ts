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
import type {Stop} from "../frame/stops.js";
import {
  moved,
  selectedText,
  type SelectionFrame,
} from "../messages/selection.js";

// ─── Selection ───

const Point = Type.Object({
  scrollView: Type.Unknown(),
  row: Type.Integer(),
  col: Type.Integer(),
  boundary: Type.Optional(Type.Boolean()),
});
const Anchor = Compile(Point);
const Selection = Compile(Type.Object({start: Point, end: Point}));

/**
 * Removes a marker's own color and inspection inversion where Pi will invert
 * it.
 *
 * Pi applies inverse video after compositing, so this changes only the painted
 * screen, not the document.
 */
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
    ) {
      continue;
    }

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

/**
 * Replaces the text of a selection.
 *
 * Both of Pi's copy paths ask the same getter for it, so gestures, cell
 * boundaries, copy-on-select and delivery stay with Pi.
 */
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
    if (!active()) return native();
    try {
      const bounds = host.getSelectionBounds();
      if (
        !frame ||
        !Selection.Check(bounds) ||
        bounds.start.scrollView !== view
      ) {
        return native();
      }

      const value = selectedText(
        frame,
        bounds.start.row,
        bounds.end.row,
        (line, row) => host.getSelectionColumns(line, row, bounds),
      );
      return value ?? native();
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

    if (!previous || moved(previous, next, start.row, end.row)) {
      renderer.resetTextSelection();
    }
  }

  /** A selection anchored in rows that are no longer presented is stale. */
  function reset() {
    if (!frame) return;
    frame = undefined;
    const anchor = host.selectionAnchor;
    if (Anchor.Check(anchor) && anchor.scrollView === view) {
      renderer.resetTextSelection();
    }
  }

  return {text, update, reset};
}

// ─── Editor border ───

type Labels = {hint: string; latest: string};

const EditorBox = Compile(
  Type.Object({
    component: Type.Unknown(),
    rect: Type.Object({y: Type.Integer(), height: Type.Integer()}),
    lines: Type.Array(Type.String()),
  }),
);

/**
 * Paints labels into the editor's bottom border.
 *
 * Pi's dock can hold pending messages and widgets on either side of the editor,
 * so this uses the measured box, not an offset from the footer. Clipped editors
 * and borders with hidden-line counts stay as they are.
 */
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
  ) {
    return;
  }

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

// ─── Hooks ───

type Paint = (
  screen: string[],
  width: number,
  selection: unknown,
) => Labels | undefined;

type ViewportInput = (data: string) => boolean;

/**
 * Installs handlers and returns a function that restores the earlier ones.
 *
 * A handler that someone else installed later stays in place.
 */
export function installHooks(
  hooks: [target: object, prototype: object, key: string, handler: unknown][],
  conflict: () => void,
) {
  const undo: (() => void)[] = [];

  function restore() {
    for (const release of undo.splice(0)) release();
  }

  try {
    for (const [target, prototype, key, handler] of hooks) {
      const previous = Object.getOwnPropertyDescriptor(target, key);
      if (
        previous ||
        Reflect.get(target, key) !== Reflect.get(prototype, key)
      ) {
        conflict();
      }

      Object.defineProperty(target, key, {
        value: handler,
        configurable: previous?.configurable ?? true,
        writable: true,
        enumerable: previous?.enumerable ?? true,
      });

      undo.push(() => {
        if (Reflect.get(target, key) !== handler) return;
        if (previous) Object.defineProperty(target, key, previous);
        else Reflect.deleteProperty(target, key);
      });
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
  conflict: () => void,
  paint: Paint,
  fail: (error: unknown) => void,
  input: ViewportInput,
) {
  // The stable TUI proxy binds valueOf to the current renderer. Restore only
  // that instance, because Pi can switch renderers before the widget is
  // disposed.
  const renderer = tui.valueOf();
  const host: unknown = renderer;
  if (!(renderer instanceof TuiAltScreen) || !Screen.Check(host)) return;

  // A later wrapper may keep calling us even after disposal.
  let released = false;
  const active = (): boolean => {
    if (released || tui.valueOf() !== renderer) return false;
    if (
      renderer["compositeScrollToEndIndicator"] !== composite ||
      renderer["getActiveSelectionText"] !== selection.text ||
      renderer["handleViewportInput"] !== observe
    ) {
      conflict();
    }
    return true;
  };

  const selection = projectSelection(renderer, host, view, active, fail);
  const fallback = host.compositeScrollToEndIndicator.bind(host);
  const bounds = host.getSelectionBounds.bind(host);
  const nativeInput = host.handleViewportInput.bind(host);
  let editorRows: {y: number; height: number} | undefined;

  // [UNTIL] Pi exposes a viewport decoration pass. Its floating Latest pass
  // runs after search and before overlays and selection, and Pi handles clicks
  // on the rectangle. The primary scroll view is the first full-width child at
  // (0, 0).
  function composite(
    screen: string[],
    layout: {
      primaryScrollView?: ScrollView;
      root?: {children?: {children?: unknown[]}[]};
    },
    width: number,
  ) {
    if (!active() || layout.primaryScrollView !== view) {
      return fallback(screen, layout, width);
    }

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

  // [UNTIL] Pi exposes focus and scrollbar events. The viewport consumes both
  // before extension listeners see them. Reading them here also lets a marker
  // hold back a press until a drag.
  function observe(data: string) {
    if (active()) {
      try {
        if (input(data)) return {consume: true};
      } catch (error) {
        fail(error);
      }
    }
    return nativeInput(data);
  }

  const prototype = TuiAltScreen.prototype;
  const release = installHooks(
    [
      [renderer, prototype, "compositeScrollToEndIndicator", composite],
      [renderer, prototype, "getActiveSelectionText", selection.text],
      [renderer, prototype, "handleViewportInput", observe],
    ],
    conflict,
  );

  return {
    renderer,
    active,
    update: selection.update,
    reset: selection.reset,
    inEditor(row: number) {
      return (
        editorRows &&
        row >= editorRows.y &&
        row < editorRows.y + editorRows.height
      );
    },
    copy(text: string) {
      if (active()) {
        void Promise.resolve(host.copyTextToClipboard(text)).catch(() =>
          tui.flash("Copy failed"),
        );
      }
    },
    restore() {
      released = true;
      release();
      selection.reset();
    },
  };
}

/**
 * Attaches to Pi on the first `sync`, and again whenever the renderer changes.
 *
 * A mode switch keeps the widget and viewport but replaces the renderer.
 */
export function decorate(
  tui: TuiAltScreen,
  view: ScrollView,
  conflict: () => void,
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
          ? attach(tui, view, conflict, paint, fail, input)
          : undefined;
    },
    active: () => current?.active() ?? false,
    inEditor: (row: number) => current?.active() && current.inEditor(row),
    copy: (text: string) => current?.copy(text),
    update: (frame: SelectionFrame) => current?.update(frame),
    reset: () => current?.reset(),
    restore: () => current?.restore(),
  };
}
