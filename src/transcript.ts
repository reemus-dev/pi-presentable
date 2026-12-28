import type {Theme} from "@earendil-works/pi-coding-agent";
import {
  type Component,
  compositeTuiLine,
  Container,
  ScrollView,
  type TUI,
  TuiAltScreen,
  type TuiMouseEvent,
  visibleWidth,
} from "@earendil-works/pi-tui";
import {exchanges} from "./activity/history.js";
import {restoreExpansion} from "./activity/native.js";
import {invalidateProjection, project} from "./activity/projection.js";
import type {Registry} from "./activity/registry.js";
import {nativeAnchor, releaseNativeLayout, renderChat} from "./frame/frame.js";
import {ActivityState, paintHover} from "./frame/presentation.js";
import {ImagePreviews, type ImageSettings} from "./images/images.js";
import type {RequestImages} from "./images/records.js";
import type {SelectionFrame} from "./messages/selection.js";
import {BUNDLED} from "./presenters/bundled.js";
import type {Preferences} from "./settings/settings.js";
import {foldGuides, measureGuides} from "./viewport/guides.js";
import {conversationMarkers} from "./viewport/markers.js";
import {
  currentEditor,
  navigation,
  type ToolExpansion,
} from "./viewport/navigation.js";
import {bookmark} from "./viewport/orientation.js";
import {decorate, installHooks, selectedMarkers} from "./viewport/screen.js";

// ─── Host ───

/**
 * Names only the error type and our own stack frames.
 *
 * The error's message could hold tool output, paths or payloads.
 */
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
  preferences?: Preferences;
  requestImages: RequestImages;
  getSettings: () => {terminal?: ImageSettings; markdown?: object} | undefined;
  registry: Registry;
  builtins: () => ReadonlySet<string>;
  ui: ToolExpansion;
  failed: (reason: string) => void;
  conflict: () => void;
};

const UNKNOWN_LAYOUT = "unexpected fullscreen layout";

// [UNTIL] Pi offers a transcript presentation hook. Until then, the chat is
// found by its position. InteractiveMode mounts the same document for both
// renderers and keeps writing to its original chat.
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
  if (!(root instanceof Container) || typeof root.handleMouse !== "function") {
    return;
  }

  const viewport = root.children[0];
  if (
    !(viewport instanceof ScrollView) ||
    viewport.children[0] !== document ||
    typeof viewport.updateLayout !== "function"
  ) {
    return;
  }

  return {tui, document, chat, viewport, root};
}

// ─── View ───

/**
 * The conversation view, without its attachment to Pi.
 *
 * It changes no Pi hook and may throw. `mount` installs it and restores Pi when
 * it fails.
 */
function conversation(
  {
    theme,
    cwd,
    preferences,
    requestImages,
    getSettings,
    registry,
    builtins,
    ui,
  }: Host,
  {tui, document, chat, viewport}: NonNullable<ReturnType<typeof inspectHost>>,
  dock: ReturnType<typeof decorate>,
) {
  // Pi clones its settings. Read once per frame, and only for images or Markdown details.
  let settings: ReturnType<Host["getSettings"]>;
  function currentSettings() {
    settings ??= getSettings() ?? {};
    return settings;
  }
  const previews = new ImagePreviews(
    (reflow) => {
      if (tui.mode !== "fullscreen") return;
      if (reflow) tui.requestRender();
      else tui["requestViewRender"]();
    },
    () => currentSettings().terminal,
  );

  const state = new ActivityState(previews, preferences, () => {
    const {markdown} = currentSettings();
    return (
      !!markdown && "showLinkUrls" in markdown && markdown.showLinkUrls === true
    );
  });
  const guides = foldGuides(viewport, state);
  const nav = navigation(tui, viewport, state, ui, dock, cwd);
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
    state,
  );
  const content = new Container();
  const headingLabels = new Map<number, {left: number; text: string}>();

  let initial = nativeAnchor(document, chat, viewport);
  let current = chat;
  let renderedBy = document.children[2];
  let all = false;
  let frame: ReturnType<typeof renderChat> | undefined;

  function clearHover() {
    if (!nav.clearPointer() && !state.hover) return;
    state.hover = undefined;
    tui["requestViewRender"]();
  }

  function releaseCards(visible?: ReturnType<typeof renderChat>) {
    const owned = state.expandedHere;
    if (owned.size === 0) return;
    if (ui.getToolsExpanded()) {
      // Pi applies its global preference to every card itself.
      owned.clear();
      return;
    }

    // Cached rows and calls hidden by Work or a group can skip prepare.
    const unused = new Set(owned);
    for (const stop of visible?.stops ?? []) {
      if (stop.kind === "call" && (all || state.folds.isOpen(stop))) {
        unused.delete(stop.card);
      }
    }
    for (const card of unused) {
      owned.delete(card);
      restoreExpansion(card);
    }
  }

  /**
   * Returns focus to the editor when the focused tool result is gone.
   *
   * Pi sends keys straight to a focused child, even after a fold removes it.
   * Focus that has moved on, for example to a prompt, stays there.
   */
  function releaseFocus(spans: SelectionFrame["spans"]) {
    const focus = state.bodyFocus;
    if (
      !focus ||
      spans.some((span) => span.owner === focus.card && span.kind !== "header")
    ) {
      return;
    }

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
    // Pi prints the document for an external editor after it stops this
    // renderer. Nothing paints images then, so print Pi's own cards.
    if (tui["stopped"]) return chat.render(width);

    renderedBy = document.children[2];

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

    settings = undefined;
    const explicit = ui.getToolsExpanded();
    all = nav.search() || explicit;
    if (all) state.hover = undefined;

    const groups = exchanges(
      project(chat.children, {builtins: builtins(), registry, cwd}, theme),
      state.folds,
      all,
    );
    const open = {activity: all, requests: explicit};
    frame = renderChat(
      content,
      groups,
      state,
      open,
      theme,
      width,
      nav.focus,
      requestImages,
    );

    releaseCards(frame);
    away.place(frame);
    measureGuides(frame.stops);
    releaseFocus(frame.spans);
    if (renderedBy !== chat) releaseNativeLayout(chat);
    current = content;
    return frame.rows;
  }

  /**
   * Runs after Pi measures the document and before `paint`.
   *
   * `frame` is set only when `render` ran for this layout.
   */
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
      headingLabels.clear();
      for (const span of frame.spans) {
        if (span.headingLabel) {
          headingLabels.set(prefix + span.at, span.headingLabel);
        }
      }
      dock.update({...frame, top: prefix, divider: away.insertedRow});
      markers.layout(frame.stops, height, frame.rows);
    }

    // Pi can lay out cached rows, so their positions stay unless a different
    // component produced the transcript without calling our renderer.
    const replaced = renderedBy !== document.children[2];
    if (replaced) {
      headingLabels.clear();
      dock.reset();
    }
    nav.layout(
      replaced ? {stops: [], rows: [], width: 0} : frame,
      height,
      scrollTop,
      isFollowingEnd,
      viewportHeight,
    );

    if (frame && initial) {
      const anchor = initial;
      initial = undefined;
      const stop = nav.stops.find((item) => item.card === anchor.card);
      if (stop) {
        viewport.scrollTo(stop.row - Math.max(0, anchor.row - scrollTop));
      }
    }
    frame = undefined;
  }

  function paint(screen: string[], width: number, selection: unknown) {
    // Without layout the new rows have no positions. Don't reuse the old map.
    if (frame) {
      dock.reset();
      return;
    }

    // Paint outside Pi's document so labels never enter search or selection.
    for (let y = 0; y < viewport.viewportHeight; y++) {
      const label = headingLabels.get(viewport.scrollTop + y);
      const line = screen[y];
      if (label && line) {
        screen[y] = compositeTuiLine(
          line,
          label.text,
          label.left,
          visibleWidth(label.text),
          width,
        );
      }
    }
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
    ) {
      return control;
    }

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
    ) {
      nav.edit();
    }
  }

  function viewportInput(data: string) {
    if (data === "\u001B[I" || data === "\u001B[O") {
      away.focus(data === "\u001B[I");
    }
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
    setPreferences(this: void, next: Preferences) {
      if (BUNDLED.some(({key}) => state.preferences[key] !== next[key])) {
        invalidate();
      }
      state.preferences = next;
      tui.requestRender();
    },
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
      // Preferences can change while Pi's native view owns these cards.
      invalidateProjection(chat.children);
      frame = undefined;
      current = chat;
      markers.dismiss();
      previews.dispose();
      releaseFocus([]);
      releaseCards();
    },
  };
}

// ─── Attachment ───

export function mount(options: Host) {
  const host = inspectHost(options.tui);
  if (!host) {
    queueMicrotask(() => options.failed(UNKNOWN_LAYOUT));
    return;
  }
  const {tui, document, chat, viewport, root} = host;

  // `dock` and `view` need each other. `decorate` attaches nothing, so no
  // callback can run before `view` exists. `dock.sync()` below attaches.
  const dock = decorate(
    tui,
    viewport,
    options.conflict,
    (screen, width, selection) => view.paint(screen, width, selection),
    fail,
    (data) => view.viewportInput(data),
  );
  const view = conversation(options, host, dock);

  let disposed = false;
  let release: (() => void) | undefined;

  // Pi offers a key to the viewport hook, then to `input`, then to the focused
  // component. When the view stops in between, a key the reader aimed at the
  // conversation must not reach the editor.
  let claimed = false;

  /**
   * Stops the view and reports why.
   *
   * A report may change Pi's widgets, and Pi is inside a frame or an input
   * event here, so the report waits until Pi returns.
   */
  function halt(reason: string) {
    if (disposed) return;

    queueMicrotask(() => {
      claimed = false;
      options.failed(reason);
    });

    const focus = tui.getFocusedComponent();
    claimed = view.inspecting;
    restore();
    // Restoring returns focus from a tool result to the editor.
    claimed ||= tui.getFocusedComponent() !== focus;
  }

  function fail(error: unknown) {
    halt(diagnostic(error));
  }

  /**
   * Whether the view can still run.
   *
   * A changed method may still call us, so this warns without reclaiming the
   * hook.
   */
  function attached() {
    if (disposed) return false;

    try {
      dock.sync();
    } catch (error) {
      fail(error);
      return false;
    }

    if (tui.mode === "fullscreen" && !dock.active()) {
      halt(UNKNOWN_LAYOUT);
      return false;
    }

    if (
      document.children[2] !== wrapper ||
      viewport.updateLayout !== update ||
      root.handleMouse !== leave
    ) {
      options.conflict();
    }
    return true;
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

  const layout = viewport.updateLayout.bind(viewport);
  const update: ScrollView["updateLayout"] = (height, rows, request) => {
    const {scrollTop, isFollowingEnd, viewportHeight} = viewport;
    layout(height, rows, request);
    try {
      if (attached()) {
        view.layout(height, scrollTop, isFollowingEnd, viewportHeight);
      }
    } catch (error) {
      fail(error);
    }
  };

  // Pi sends moves only to the layout beneath the pointer, with no leave
  // event. Observe unhandled moves over the editor and footer at the root.
  // Pi skips the stock container handler here to avoid dispatching twice.
  const priorMouse =
    root.handleMouse === Container.prototype.handleMouse
      ? undefined
      : root.handleMouse.bind(root);

  const leave = (event: TuiMouseEvent) => {
    try {
      if (attached()) view.rootMouse(event);
    } catch (error) {
      fail(error);
    }
    return priorMouse?.(event);
  };

  try {
    dock.sync();
    if (!dock.active()) {
      halt(UNKNOWN_LAYOUT);
      return;
    }

    release = installHooks(
      [
        [viewport, ScrollView.prototype, "updateLayout", update],
        [root, Container.prototype, "handleMouse", leave],
      ],
      options.conflict,
    );
    document.children[2] = wrapper;
  } catch (error) {
    fail(error);
    return;
  }

  function restore() {
    if (disposed) return;
    disposed = true;
    release?.();
    if (document.children[2] === wrapper) document.children[2] = chat;
    dock.restore();
    view.release();
  }

  return {
    chat,
    setPreferences: view.setPreferences,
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
    input(data: string, inspectKey?: string) {
      try {
        if (attached()) return view.input(data, inspectKey);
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
