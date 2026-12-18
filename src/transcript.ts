import type {Theme} from "@earendil-works/pi-coding-agent";
import {
  type Component,
  Container,
  ScrollView,
  type TUI,
  TuiAltScreen,
  type TuiMouseEvent,
} from "@earendil-works/pi-tui";
import {nativeAnchor, renderChat} from "./frame.js";
import {foldGuides, measureGuides} from "./guides.js";
import {exchanges} from "./history.js";
import type {ImageRecords} from "./image-records.js";
import {ImagePreviews, type ImageSettings} from "./images.js";
import {conversationMarkers} from "./markers.js";
import {restoreExpansion} from "./native.js";
import {currentEditor, navigation} from "./navigation.js";
import {bookmark, searchSession} from "./orientation.js";
import {ActivityState, paintHover} from "./presentation.js";
import {invalidateProjection, project} from "./projection.js";
import {decorate, selectedMarkers} from "./screen.js";
import type {SelectionFrame} from "./selection.js";

// [UNTIL] Pi offers a transcript presentation hook. InteractiveMode mounts the
// same document for both renderers and keeps writing to its original chat.
// Check the private fields we read here, never a constructor name or painted row.
export const SUPPORTED_PI = "1.10.0";

// Preserve useful local frames, never arbitrary tool errors, paths or payloads.
function diagnostic(error: unknown) {
  const kind = error instanceof TypeError ? "TypeError" : "render error";
  const trace =
    error instanceof Error ? error.stack?.split("\n").slice(1) : undefined;
  const frames = trace?.flatMap((line) => {
    const source = /[/\\]src[/\\]([a-z-]+\.ts:\d+:\d+)/u.exec(line)?.[1];
    return source ? [source] : [];
  });
  return [kind, ...(frames ?? []).slice(0, 5)].join(" ← ");
}

type Host = {
  tui: TUI;
  theme: Theme;
  cwd: string;
  records: ImageRecords;
  imageSettings: () => ImageSettings | undefined;
  builtins: () => ReadonlySet<string>;
  expandAll: () => boolean;
  failed: (reason: string) => void;
  unattached: () => void;
};

function inspectHost(tui: TUI) {
  const document = tui.children[0];
  if (
    tui.mode !== "fullscreen" ||
    !(tui instanceof TuiAltScreen) ||
    !(document instanceof Container) ||
    document.children.length !== 3
  ) {
    return;
  }
  const chat = document.children[2];
  if (!(chat instanceof Container) || chat.constructor !== Container) {
    return;
  }
  const root: unknown = tui["layoutRoot"];
  if (
    !(root instanceof Container) ||
    root.handleMouse !== Container.prototype.handleMouse ||
    Object.hasOwn(root, "handleMouse")
  )
    return;
  const viewport = root.children[0];
  if (
    !(viewport instanceof ScrollView) ||
    viewport.children[0] !== document ||
    viewport.updateLayout !== ScrollView.prototype.updateLayout ||
    Object.hasOwn(viewport, "updateLayout")
  )
    return;
  return {tui, document, chat, viewport, root};
}

// The conversation view, without its attachment to Pi. It changes no Pi
// hook and may throw. `mount` installs it and restores Pi when it fails.
function conversation(
  {theme, cwd, records, imageSettings, builtins, expandAll}: Host,
  {tui, document, chat, viewport}: NonNullable<ReturnType<typeof inspectHost>>,
  dock: ReturnType<typeof decorate>,
) {
  const previews = new ImagePreviews(
    (reflow) => {
      if (tui.mode !== "fullscreen") return;
      if (reflow) tui.requestRender();
      else tui["requestViewRender"]();
    },
    records,
    imageSettings,
  );
  const state = new ActivityState(previews);
  const search = searchSession(tui, state.folds);
  const guides = foldGuides(viewport, state);
  const nav = navigation(tui, viewport, state, expandAll, dock, cwd);
  const away = bookmark(
    viewport,
    () => nav.stops,
    () => tui.requestRender(),
  );
  const markers = conversationMarkers(
    tui,
    viewport,
    theme,
    nav.jumpTo,
    clearHover,
  );
  const content = new Container();

  let initial = nativeAnchor(document, chat, viewport);
  let current = chat;
  let all = false;
  let frame: ReturnType<typeof renderChat> | undefined;

  function clearHover() {
    if (!nav.clearPointer() && !state.hover) return;
    state.hover = undefined;
    tui["requestViewRender"]();
  }

  function releaseCards() {
    for (const child of chat.children) {
      if (state.expandedHere.delete(child) && !expandAll())
        restoreExpansion(child);
    }
  }

  // Pi routes keys straight to a focused child, even after a fold removes
  // it. Only return focus if that child still owns it, never from a prompt.
  function releaseFocus(spans: SelectionFrame["spans"]) {
    const focus = state.bodyFocus;
    if (
      !focus ||
      spans.some((span) => span.owner === focus.card && span.kind !== "header")
    )
      return;
    state.bodyFocus = undefined;
    if (tui.getFocusedComponent() !== focus.target) return;
    const editor = currentEditor(tui);
    if (editor) tui.setFocus(editor);
  }

  function invalidate() {
    invalidateProjection(chat.children);
    chat.invalidate();
  }

  function render(width: number) {
    if (tui.mode !== "fullscreen" || width < 18) {
      if (current === content) {
        markers.dismiss();
        state.hover = undefined;
        releaseFocus([]);
        releaseCards();
      }
      current = chat;
      const rows = chat.render(width);
      frame = {rows, stops: [], spans: [], width};
      return rows;
    }

    previews.beginFrame();
    const explicit = expandAll();
    all = search(nav.stops) || explicit;
    if (all) state.hover = undefined;
    const groups = exchanges(
      project(chat.children, builtins(), theme, records),
      state.folds,
      all,
    );
    const open = {activity: all, requests: explicit};
    frame = renderChat(content, groups, state, open, theme, width, nav.focus);
    away.place(frame);
    measureGuides(frame.stops);
    releaseFocus(frame.spans);
    current = content;
    return frame.rows;
  }

  // Runs after Pi measures the document and before `paint`. `frame` is set
  // only when `render` ran for this layout.
  function layout(
    height: number,
    scrollTop: number,
    isFollowingEnd: boolean,
    viewportHeight: number,
  ) {
    // Chat is the final child, after the header and loaded resources.
    if (frame) {
      const prefix = height - frame.rows.length;
      for (const stop of frame.stops) {
        stop.row += prefix;
        stop.lastRow += prefix;
      }
      dock.update({...frame, top: prefix, divider: away.insertedRow});
      markers.layout(frame.stops, height, frame.rows);
    }
    nav.layout(frame?.stops, height, scrollTop, isFollowingEnd, viewportHeight);

    if (frame && initial) {
      const anchor = initial;
      initial = undefined;
      const stop = nav.stops.find((item) => item.card === anchor.card);
      if (stop)
        viewport.scrollTo(stop.row - Math.max(0, anchor.row - scrollTop));
    }
    frame = undefined;
  }

  function paint(screen: string[], width: number, selection: unknown) {
    selectedMarkers(screen, width, viewport, nav.stops, selection);
    const decorateView = selection === undefined && !tui.hasOverlay();
    if (decorateView) {
      away.paint(screen, theme, width);
      paintHover(screen, theme, state, nav.stops, viewport, width);
    }
    guides.paint(screen, width, theme, nav.stops);
    const labels = nav.paint(screen, width, theme, selection !== undefined);
    markers.paint(screen, width, decorateView && nav.available());
    return labels;
  }

  function pointer(event: TuiMouseEvent) {
    const before = state.hover;
    const guide = current === content && !all ? guides.mouse(event) : undefined;
    if (guide) {
      const cleared = nav.clearPointer();
      if (event.type === "click") state.hover = undefined;
      else if (cleared || before !== state.hover) tui["requestViewRender"]();
      return guide;
    }

    const control = nav.pointer(event, all);
    if (
      (event.type === "release" || event.type === "click") &&
      control?.handled
    )
      return control;

    const local = current === content ? away.mouse(event) : event;
    const result = local && current.handleMouse(local);
    if (event.type === "move") {
      if (!result) state.hover = undefined;
      if (state.hover !== before) tui["requestViewRender"]();
      return result ?? control;
    }
    if (event.type === "wheel" || event.type === "drag") clearHover();
    return result;
  }

  function rootMouse(event: TuiMouseEvent) {
    if (event.type === "move") clearHover();
    if (
      event.type === "press" &&
      event.button === "left" &&
      dock.inEditor(event.screenY)
    )
      nav.edit();
  }

  function viewportInput(data: string) {
    if (data === "\u001B[I" || data === "\u001B[O")
      away.focus(data === "\u001B[I");
    return markers.input(data, nav.available());
  }

  return {
    render,
    layout,
    paint,
    pointer,
    rootMouse,
    viewportInput,
    invalidate,
    input: nav.input,
    submitted() {
      away.clear();
      nav.submitted();
    },
    prompt(active: boolean) {
      state.prompt = active;
      tui.requestRender();
    },
    get anchor() {
      return nav.anchor;
    },
    get inspecting() {
      return nav.inspecting;
    },
    release() {
      frame = undefined;
      current = chat;
      markers.dismiss();
      previews.dispose();
      releaseFocus([]);
      releaseCards();
    },
  };
}

export function mount(options: Host) {
  const host = inspectHost(options.tui);
  if (!host) {
    queueMicrotask(options.unattached);
    return;
  }
  const {tui, document, chat, viewport, root} = host;

  // `dock` and `view` need each other. `decorate` attaches nothing, so no
  // callback can run before `view` exists. `dock.sync()` below attaches.
  const dock = decorate(
    tui,
    viewport,
    attached,
    (screen, width, selection) => view.paint(screen, width, selection),
    fail,
    (data) => view.viewportInput(data),
  );
  const view = conversation(options, host, dock);
  let disposed = false;

  // Pi offers a key to the viewport hook, then to `input`, then to the focused
  // component. When the view stops in between, a key the reader aimed at the
  // conversation must not reach the editor.
  let claimed = false;

  // A report may change Pi's widgets. Pi is inside a frame or an input event
  // here, so report after it returns.
  function halt(report: () => void) {
    if (disposed) return;
    queueMicrotask(() => {
      claimed = false;
      report();
    });
    const focus = tui.getFocusedComponent();
    claimed = view.inspecting;
    restore();
    // Restoring returns focus from a tool result to the editor.
    claimed ||= tui.getFocusedComponent() !== focus;
  }

  function fail(error: unknown) {
    halt(() => options.failed(diagnostic(error)));
  }

  function detach() {
    halt(options.unattached);
  }

  // Another extension can take a hook at any time, and Pi replaces the
  // renderer's hooks with the renderer. No entry point is certain to run
  // again after that, so each one asks here before it acts.
  function attached() {
    if (disposed) return false;
    try {
      dock.sync();
    } catch (error) {
      fail(error);
      return false;
    }
    if (
      document.children[2] === wrapper &&
      viewport.updateLayout === update &&
      root.handleMouse === leave &&
      (tui.mode !== "fullscreen" || dock.active())
    )
      return true;
    detach();
    return false;
  }

  const wrapper: Component = {
    invalidate: view.invalidate,
    handleMouse(event) {
      try {
        if (attached()) return view.pointer(event);
      } catch (error) {
        fail(error);
        return {handled: true};
      }
      return chat.handleMouse(event);
    },
    render(width) {
      try {
        if (attached()) return view.render(width);
      } catch (error) {
        fail(error);
      }
      return chat.render(width);
    },
  };

  const update: ScrollView["updateLayout"] = (height, rows, request) => {
    const {scrollTop, isFollowingEnd, viewportHeight} = viewport;
    ScrollView.prototype.updateLayout.call(viewport, height, rows, request);
    try {
      if (attached())
        view.layout(height, scrollTop, isFollowingEnd, viewportHeight);
    } catch (error) {
      fail(error);
    }
  };

  // Pi sends moves only to the layout beneath the pointer, with no leave
  // event. Observe unhandled moves over the editor and footer at the root.
  const leave = (event: TuiMouseEvent): undefined => {
    try {
      if (attached()) view.rootMouse(event);
    } catch (error) {
      fail(error);
    }
  };

  // Install every hook or none.
  try {
    dock.sync();
    if (!dock.active()) {
      detach();
      return;
    }
    viewport.updateLayout = update;
    root.handleMouse = leave;
    document.children[2] = wrapper;
  } catch (error) {
    fail(error);
    return;
  }

  function restore() {
    if (disposed) return;
    disposed = true;
    if (viewport.updateLayout === update)
      Reflect.deleteProperty(viewport, "updateLayout");
    if (root.handleMouse === leave) Reflect.deleteProperty(root, "handleMouse");
    if (document.children[2] === wrapper) document.children[2] = chat;
    dock.restore();
    view.release();
  }

  return {
    chat,
    get mode() {
      return disposed || tui.mode !== "fullscreen" ? "native" : "conversation";
    },
    prompt(active: boolean) {
      try {
        if (attached()) view.prompt(active);
      } catch (error) {
        fail(error);
      }
    },
    input(data: string, alternate?: string) {
      try {
        if (attached()) return view.input(data, alternate);
      } catch (error) {
        // Do not let a failed inspection keystroke submit the user's draft.
        fail(error);
        return {consume: true};
      }
      if (claimed) return {consume: true};
    },
    submitted() {
      try {
        if (attached()) view.submitted();
      } catch (error) {
        fail(error);
      }
    },
    disable() {
      const top = viewport.scrollTop;
      const item = view.anchor;
      const stop = item && chat.children.includes(item.card) ? item : undefined;
      restore();
      if (!stop) return;
      tui.renderNow();
      const anchor = nativeAnchor(document, chat, viewport, stop.card);
      if (anchor) viewport.scrollTo(anchor.row - Math.max(0, stop.row - top));
    },
    restore,
  };
}
