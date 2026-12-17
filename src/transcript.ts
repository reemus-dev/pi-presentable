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
import {bookmark, keepReadingOpen, searchSession} from "./orientation.js";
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
  cwd?: string;
  records?: ImageRecords;
  imageSettings?: () => ImageSettings | undefined;
  builtins: () => ReadonlySet<string>;
  expandAll: () => boolean;
  failed: (reason: string) => void;
  showWork?: boolean;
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
  const viewport = root instanceof Container ? root.children[0] : undefined;
  if (
    !(viewport instanceof ScrollView) ||
    viewport.children[0] !== document ||
    viewport.updateLayout !== ScrollView.prototype.updateLayout ||
    Object.hasOwn(viewport, "updateLayout")
  )
    return;
  return {document, chat, viewport, root};
}

export function mount({
  tui,
  theme,
  cwd = process.cwd(),
  records,
  imageSettings,
  builtins,
  expandAll,
  failed,
  showWork: initialShowWork = true,
}: Host) {
  let showWork = initialShowWork;
  const host = inspectHost(tui);
  if (!host || !(tui instanceof TuiAltScreen)) return;
  const {document, chat, viewport, root} = host;
  let initial = nativeAnchor(document, chat, viewport);
  let disposed = false;
  function fail(error: unknown) {
    if (disposed) return;
    queueMicrotask(() => failed(diagnostic(error)));
    restore();
  }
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
  let all = false;
  const away = bookmark(
    viewport,
    () => nav.stops,
    () => tui.requestRender(),
  );
  const dock = decorate(
    tui,
    viewport,
    (screen, width, selection) => {
      selectedMarkers(screen, width, viewport, nav.stops, selection);
      const decorateView = selection === undefined && !tui.hasOverlay();
      if (decorateView) {
        away.paint(screen, theme, width);
        paintHover(screen, theme, state, nav.stops, viewport, width);
      }
      guides.paint(screen, width, theme, nav.stops);
      const labels = nav.paint(screen, width, theme, selection !== undefined);
      markers.paint(
        screen,
        width,
        decorateView && dock.viewport() && nav.available(),
      );
      return labels;
    },
    fail,
    (data): boolean => {
      if (data === "\u001B[I" || data === "\u001B[O")
        away.focus(data === "\u001B[I");
      return markers.input(data, dock.active() && nav.available());
    },
  );
  const nav = navigation(tui, viewport, state, expandAll, dock, cwd);
  let frame: ReturnType<typeof renderChat> | undefined;
  const update: ScrollView["updateLayout"] = (height, rows, request) => {
    const {scrollTop, isFollowingEnd, viewportHeight} = viewport;
    ScrollView.prototype.updateLayout.call(viewport, height, rows, request);
    try {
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
      nav.layout(
        frame?.stops,
        height,
        scrollTop,
        isFollowingEnd,
        viewportHeight,
      );
      if (frame && initial) {
        const anchor = initial;
        initial = undefined;
        const stop = nav.stops.find((item) => item.card === anchor.card);
        if (stop)
          viewport.scrollTo(stop.row - Math.max(0, anchor.row - scrollTop));
      }
      frame = undefined;
    } catch (error) {
      fail(error);
    }
  };
  viewport.updateLayout = update;
  const clearHover = () => {
    if (!nav.clearPointer() && !state.hover) return;
    state.hover = undefined;
    tui["requestViewRender"]();
  };
  const markers = conversationMarkers(
    tui,
    viewport,
    theme,
    nav.jumpTo,
    clearHover,
  );
  // Pi sends moves only to the layout beneath the pointer, with no leave
  // event. Observe unhandled moves over the editor and footer at the root.
  const leave = (event: TuiMouseEvent): undefined => {
    try {
      if (event.type === "move") clearHover();
      if (
        event.type === "press" &&
        event.button === "left" &&
        dock.inEditor(event.screenY)
      )
        nav.edit();
    } catch (error) {
      fail(error);
    }
  };
  if (
    root instanceof Container &&
    root.handleMouse === Container.prototype.handleMouse &&
    !Object.hasOwn(root, "handleMouse")
  ) {
    root.handleMouse = leave;
  }
  const view = new Container();
  let current = chat;
  const releaseCards = () => {
    for (const child of chat.children) {
      if (state.expandedHere.delete(child) && !expandAll())
        restoreExpansion(child);
    }
  };
  // Pi routes keys straight to a focused child, even after a fold removes
  // it. Only return focus if that child still owns it, never from a prompt.
  const releaseFocus = (spans: SelectionFrame["spans"]) => {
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
  };
  const restore = () => {
    if (disposed) return;
    disposed = true;
    frame = undefined;
    current = chat;
    if (viewport.updateLayout === update)
      Reflect.deleteProperty(viewport, "updateLayout");
    if (root instanceof Container && root.handleMouse === leave) {
      Reflect.deleteProperty(root, "handleMouse");
    }
    if (document.children[2] === wrapper) {
      document.children[2] = chat;
    }
    markers.dismiss();
    previews.dispose();
    dock.restore();
    releaseFocus([]);
    releaseCards();
  };
  const wrapper: Component = {
    invalidate() {
      invalidateProjection(chat.children);
      chat.invalidate();
    },
    handleMouse(event) {
      try {
        const before = state.hover;
        const guide =
          current === view && !all ? guides.mouse(event) : undefined;
        if (guide) {
          const cleared = nav.clearPointer();
          if (event.type === "click") state.hover = undefined;
          else if (cleared || before !== state.hover)
            tui["requestViewRender"]();
          return guide;
        }
        const pointer = nav.pointer(event, all);
        if (
          (event.type === "release" || event.type === "click") &&
          pointer?.handled
        )
          return pointer;
        const local = current === view ? away.mouse(event) : event;
        const result = local && current.handleMouse(local);
        if (event.type === "move") {
          if (!result) state.hover = undefined;
          if (state.hover !== before) tui["requestViewRender"]();
          return result ?? pointer;
        }
        if (event.type === "wheel" || event.type === "drag") clearHover();
        return result;
      } catch (error) {
        fail(error);
        return {handled: true};
      }
    },
    render(width) {
      if (disposed) return chat.render(width);
      try {
        dock.sync();
        if (tui.mode !== "fullscreen" || width < 18) {
          if (current === view) {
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
        previews.beginFrame(dock.active());
        const explicit = expandAll();
        all = search(nav.stops) || explicit;
        if (all) state.hover = undefined;
        const groups = exchanges(
          project(chat.children, builtins(), theme, records),
          showWork ? state.folds : undefined,
          all,
        );
        const open = {activity: all, requests: explicit};
        frame = renderChat(view, groups, state, open, theme, width, nav.focus);
        away.place(frame);
        measureGuides(frame.stops);
        releaseFocus(frame.spans);
        current = view;
        return frame.rows;
      } catch (error) {
        fail(error);
        return chat.render(width);
      }
    },
  };
  document.children[2] = wrapper;
  return {
    chat,
    get mode() {
      if (disposed || tui.mode !== "fullscreen") return "native";
      return showWork ? "conversation" : "activity";
    },
    prompt(active: boolean) {
      if (disposed) return;
      state.prompt = active;
      tui.requestRender();
    },
    conversation(enabled: boolean) {
      if (disposed || enabled === showWork) return;
      if (enabled) keepReadingOpen(nav.stops, nav.anchor, state.folds);
      showWork = enabled;
      clearHover();
      tui.resetTextSelection();
      tui.requestRender();
    },
    input(data: string, alternate?: string) {
      if (disposed) return;
      try {
        return nav.input(data, alternate);
      } catch (error) {
        // Do not let a failed inspection keystroke submit the user's draft.
        fail(error);
        return {consume: true};
      }
    },
    submitted() {
      if (disposed) return;
      try {
        away.clear();
        nav.submitted();
      } catch (error) {
        fail(error);
      }
    },
    disable() {
      const top = viewport.scrollTop;
      const item = nav.anchor;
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
