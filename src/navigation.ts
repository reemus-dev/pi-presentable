import {CustomEditor, type Theme} from "@earendil-works/pi-coding-agent";
import {
  type Component,
  Container,
  getKeybindings,
  isKeyRelease,
  isKeyRepeat,
  matchesKey,
  type ScrollView,
  truncateToWidth,
  type TuiAltScreen,
  type TuiMouseEvent,
  visibleWidth,
} from "@earendil-works/pi-tui";
import type {Role} from "./conversation.js";
import type {ActivityState, Header} from "./presentation.js";

// A group's first card also owns the first call. Keep their stops distinct.
type Target =
  | Header
  | {kind: "message"; card: Component; part: number; role: Role};
export type Stop = Target & {row: number; parent?: Component; marker?: number};

function locate(stops: Stop[], target: Target) {
  return stops.find(
    (item) =>
      item.card === target.card &&
      item.kind === target.kind &&
      (item.kind !== "message" ||
        (target.kind === "message" && item.part === target.part)),
  );
}

function parentOf(stops: Stop[], stop: Stop) {
  return stops.find(
    (item) => item.kind === "group" && item.card === stop.parent,
  );
}

function isTurn(stop: Stop) {
  return (
    stop.kind === "message" && (stop.role === "user" || stop.role === "reply")
  );
}

function draftEditor(tui: TuiAltScreen) {
  if (tui.mode !== "fullscreen") return;
  const dock = tui.children[4];
  const editor = tui.getFocusedComponent();
  if (
    dock instanceof Container &&
    dock.children[0] === editor &&
    editor instanceof CustomEditor
  )
    return editor;
}

function available(data: string, key: "f4" | "ctrl+alt+up" | "ctrl+alt+down") {
  if (!matchesKey(data, key)) return false;
  return !Object.values(getKeybindings().getResolvedBindings())
    .flat()
    .includes(key);
}

export function navigation(
  tui: TuiAltScreen,
  view: ScrollView,
  state: ActivityState,
  expandAll: () => boolean,
  dockLatest: (() => boolean) | undefined,
) {
  let stops: Stop[] = [];
  let focus: Stop | undefined;
  let inspecting = false;
  let following = view.isFollowingEnd;
  let pinned = false;
  let reveal = false;
  let direction = "";

  function visible(stop: Stop) {
    return (
      stop.row >= view.scrollTop &&
      stop.row < view.scrollTop + view.viewportHeight
    );
  }

  function select(stop?: Stop) {
    focus = stop;
    inspecting = !!stop;
    pinned = inspecting;
    reveal = inspecting;
    state.hover = undefined;
    tui.requestRender();
  }

  function move(down: boolean) {
    if (!focus) return;
    if (!reveal && !visible(focus)) {
      const near = down ? stops.find(visible) : stops.findLast(visible);
      select(near ?? focus);
      return;
    }
    const index = stops.indexOf(focus);
    select(stops[index + (down ? 1 : -1)] ?? focus);
  }

  function jump(down: boolean) {
    const row = focus?.row ?? view.scrollTop + 1;
    const next = down
      ? stops.find((stop) => isTurn(stop) && stop.row > row)
      : stops.findLast((stop) => isTurn(stop) && stop.row < row);
    if (!next) return;
    if (focus) select(next);
    view.scrollTo(next.row - 1);
  }

  function act(stop: Stop, key: "left" | "right" | "enter") {
    if (!reveal && !visible(stop)) {
      select(stop);
      return;
    }
    if (stop.kind === "message") {
      if (key === "enter") view.scrollTo(stop.row - 1);
      return;
    }
    const all = expandAll();
    const open =
      all ||
      (stop.kind === "group"
        ? !state.closedGroups.has(stop.card)
        : state.openCalls.has(stop.card));
    if (!all && (key === "enter" || open === (key === "left"))) {
      state.toggle(stop);
      tui.resetTextSelection();
      // The next key may arrive before the scheduled paint. Navigate the
      // new list of visible children, not the one before the fold.
      tui.renderNow();
    } else if (key === "left" && stop.kind === "call") {
      select(parentOf(stops, stop) ?? stop);
    } else if (key === "right" && stop.kind === "group") {
      select(stops.find((item) => item.parent === stop.card) ?? stop);
    }
  }

  function inspect(data: string) {
    if (!inspecting) return false;
    if (matchesKey(data, "escape")) select();
    else if (!focus) return false;
    else if (matchesKey(data, "up")) move(false);
    else if (matchesKey(data, "down")) move(true);
    else if (matchesKey(data, "left")) act(focus, "left");
    else if (matchesKey(data, "right")) act(focus, "right");
    else if (matchesKey(data, "enter")) {
      if (!isKeyRepeat(data)) act(focus, "enter");
    } else return false;
    return true;
  }

  function input(data: string) {
    if (isKeyRelease(data)) return;
    const editor = draftEditor(tui);
    if (!editor) return;
    // An overlay need not capture focus. Never leak a submission to the
    // draft, even between the disappearance and replacement of a stop.
    const submit =
      inspecting &&
      (matchesKey(data, "enter") ||
        getKeybindings().matches(data, "tui.input.submit"));
    if (editor.isShowingAutocomplete())
      return submit ? {consume: true} : undefined;
    if (!inspecting && (stops.length === 0 || tui.hasOverlay())) return;
    if (available(data, "f4")) {
      if (!isKeyRepeat(data)) {
        const nearest =
          stops.findLast(visible) ??
          stops.findLast((stop) => stop.row < view.scrollTop) ??
          stops[0];
        select(inspecting ? undefined : nearest);
      }
    } else if (available(data, "ctrl+alt+up")) jump(false);
    else if (available(data, "ctrl+alt+down")) jump(true);
    else if (!inspect(data) && !submit) return;
    return {consume: true};
  }

  function show(stop: Stop, height: number, top: number, changed: boolean) {
    const next = stops[stops.indexOf(stop) + 1];
    const room = Math.max(0, view.viewportHeight - 2);
    const preview = stop.kind === "message" ? room : Math.floor(room / 3);
    const below = Math.min(
      preview,
      Math.max(0, (next?.row ?? height) - stop.row - 1),
    );
    if (
      changed &&
      view.isFollowingEnd &&
      visible(stop) &&
      view.scrollTop - top <= 2
    )
      return;
    const first = stop.kind === "message" ? stop.row - 1 : stop.row;
    view.scrollTo(Math.max(stop.row + below - room, Math.min(top, first)));
  }

  function updateDirection() {
    let arrow = "";
    if (focus && !visible(focus))
      arrow = focus.row < view.scrollTop ? "↑" : "↓";
    if (direction !== arrow) {
      direction = arrow;
      tui.requestRender();
    }
  }

  function reconcile() {
    if (!inspecting) return;
    const target = focus && locate(stops, focus);
    if (target) {
      focus = target;
      return;
    }
    const previous = focus;
    focus =
      (previous && parentOf(stops, previous)) ??
      stops.find(visible) ??
      stops[0];
    if (focus !== previous) tui.requestRender();
  }

  function anchorAt(top: number, height: number) {
    const onScreen = (stop: Stop) => stop.row >= top && stop.row < top + height;
    if (focus && onScreen(focus)) return focus;
    return stops.find(onScreen) ?? stops.findLast((stop) => stop.row <= top);
  }

  function restorePosition(anchor: Stop, top: number) {
    const item = locate(stops, anchor) ?? parentOf(stops, anchor);
    if (!item) return;
    const offset = Math.min(
      anchor.row - top,
      Math.max(0, view.viewportHeight - 2),
    );
    const next = stops[stops.indexOf(item) + 1];
    const target = item.row - offset;
    view.scrollTo(next && target >= next.row ? item.row : target);
  }

  // Pi installs new scroll bounds after measuring the document. Adjust once
  // against those bounds, before it translates the document into the viewport.
  function layout(
    next: Stop[] | undefined,
    height: number,
    top: number,
    wasFollowing: boolean,
    oldHeight: number,
  ) {
    if (!following && wasFollowing && !reveal) pinned = false;
    if (next) {
      const anchor = anchorAt(top, oldHeight);
      const hold = !wasFollowing || (pinned && anchor === focus);
      stops = next;
      reconcile();
      const change = state.changed;
      state.changed = undefined;
      const target = change ? locate(stops, change) : undefined;
      if (target) show(target, height, top, true);
      else if (focus && reveal) show(focus, height, top, false);
      else if (anchor && hold) restorePosition(anchor, top);
      reveal = false;
    }
    if (following !== view.isFollowingEnd) {
      following = view.isFollowingEnd;
      if (dockLatest?.()) tui.requestRender();
    }
    updateDirection();
  }

  function instructions() {
    if (!inspecting) return "";
    if (direction) return ` Esc edit  ${direction} Enter return`;
    if (!focus) return " Esc edit";
    const keys = " Esc edit  ↑↓ move";
    if (focus.kind === "message") return keys + "  Enter top";
    return expandAll() ? keys : keys + "  ←→ fold  Enter toggle";
  }

  const latest = " ↓ Latest ";
  function hints(width: number, theme: Theme) {
    if (!draftEditor(tui)) return [];
    const end = !following && dockLatest?.() ? latest : "";
    const keys = instructions();
    if (!keys && !end) return [];
    const room = Math.max(0, width - visibleWidth(end));
    const left = truncateToWidth(keys, room, "…", true);
    return [
      theme.fg("muted", left) + theme.fg("accent", truncateToWidth(end, width)),
    ];
  }

  function handleMouse(event: TuiMouseEvent) {
    if (
      following ||
      !dockLatest?.() ||
      event.button !== "left" ||
      event.x < event.width - visibleWidth(latest)
    )
      return;
    if (event.type === "press") return {handled: true};
    if (event.type !== "click") return;
    pinned = false;
    view.scrollToEnd();
    return {handled: true, render: true};
  }

  return {
    input,
    handleMouse,
    layout,
    hints,
    get focus() {
      return focus;
    },
    get stops() {
      return stops;
    },
  };
}
