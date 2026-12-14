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
import {type CopyArea, copyControls} from "./copy.js";
import type {ActivityState, Header} from "./presentation.js";

// A group's first card also owns the first call. Keep their stops distinct.
type Target =
  | Header
  | {kind: "message"; card: Component; part: number; role: Role};
export type Stop = Target & {
  row: number;
  parent?: Component;
  marker?: number;
  copy?: CopyArea;
};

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
    .some((binding) => binding && matchesKey(data, binding));
}

function inspectionHint(
  focus: Stop,
  action: string,
  cycle: boolean,
  room: number,
) {
  const hint = ` C copy ${action}${cycle ? "  Tab next" : ""}  Esc edit`;
  const enter = focus.kind === "message" ? "top" : "toggle";
  const prefix = ` ↑↓ move  Enter ${enter} `;
  return visibleWidth(prefix + hint) <= room ? prefix + hint : hint;
}

export function navigation(
  tui: TuiAltScreen,
  view: ScrollView,
  state: ActivityState,
  expandAll: () => boolean,
  dock: {active: () => boolean; copy: (text: string) => void},
) {
  const controls = copyControls(tui, view, dock.copy);
  let choice = 0;
  let stops: Stop[] = [];
  let focus: Stop | undefined;
  let inspecting = false;
  let following = view.isFollowingEnd;
  let pinned = false;
  let reveal = false;
  let direction = "";

  function readingRow(stop: Stop) {
    const offset =
      stop === focus ? stop.copy?.actions[choice]?.offset : undefined;
    return stop.row + (offset ?? 0);
  }

  function visible(stop: Stop) {
    const row = readingRow(stop);
    return row >= view.scrollTop && row < view.scrollTop + view.viewportHeight;
  }

  function select(stop?: Stop, action = 0) {
    controls.clear();
    choice = action;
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
      select(stop, choice);
      return;
    }
    if (stop.kind === "message") {
      if (key === "enter") {
        select(stop);
        view.scrollTo(stop.row - 1);
      }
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

  function copyKey(data: string) {
    const cycle = matchesKey(data, "tab");
    if (!cycle && !matchesKey(data, "c") && !matchesKey(data, "shift+c"))
      return false;
    if (isKeyRepeat(data)) return true;
    const actions = focus?.copy?.actions;
    const action = actions?.[choice];
    if (!focus || !dock.active() || !actions || !action) {
      tui.flash("No copy action on this row");
    } else if (!reveal && !visible(focus)) select(focus, choice);
    else if (cycle) select(focus, (choice + 1) % actions.length);
    else {
      if (controls.clear()) tui.requestRender();
      dock.copy(action.text);
    }
    return true;
  }

  function inspect(data: string) {
    if (!inspecting) return false;
    if (copyKey(data)) return true;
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
    if (editor.isShowingAutocomplete() || tui.hasOverlay())
      return submit ? {consume: true} : undefined;
    if (!inspecting && stops.length === 0) return;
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
    const row = readingRow(stop);
    const preview =
      stop.kind === "message" ? Math.max(0, room - 1) : Math.floor(room / 3);
    const below = Math.min(
      preview,
      Math.max(0, (next?.row ?? height) - row - 1),
    );
    if (
      changed &&
      view.isFollowingEnd &&
      visible(stop) &&
      view.scrollTop - top <= 2
    )
      return;
    const first = stop.kind === "message" ? row - 1 : row;
    view.scrollTo(Math.max(row + below - room, Math.min(top, first)));
  }

  function updateDirection() {
    let arrow = "";
    if (focus && !visible(focus))
      arrow = readingRow(focus) < view.scrollTop ? "↑" : "↓";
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
      if (!target.copy?.actions[choice]) choice = 0;
      return;
    }
    const previous = focus;
    choice = 0;
    focus =
      (previous && parentOf(stops, previous)) ??
      stops.find(visible) ??
      stops[0];
    if (focus !== previous) tui.requestRender();
  }

  function anchorAt(top: number, height: number) {
    const onScreen = (stop: Stop) =>
      readingRow(stop) >= top && readingRow(stop) < top + height;
    if (focus && onScreen(focus)) return focus;
    return stops.find(onScreen) ?? stops.findLast((stop) => stop.row <= top);
  }

  function restorePosition(anchor: Stop, previousRow: number, top: number) {
    const item = locate(stops, anchor) ?? parentOf(stops, anchor);
    if (!item) return;
    const offset = Math.min(
      previousRow - top,
      Math.max(0, view.viewportHeight - 2),
    );
    const next = stops[stops.indexOf(item) + 1];
    const target = readingRow(item) - offset;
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
      const previousRow = anchor ? readingRow(anchor) : top;
      const hold = !wasFollowing || (pinned && anchor === focus);
      stops = next;
      reconcile();
      const change = state.changed;
      state.changed = undefined;
      const target = change ? locate(stops, change) : undefined;
      if (target) show(target, height, top, true);
      else if (focus && reveal) show(focus, height, top, false);
      else if (anchor && hold) restorePosition(anchor, previousRow, top);
      reveal = false;
    }
    if (following !== view.isFollowingEnd) {
      following = view.isFollowingEnd;
      if (dock.active()) tui.requestRender();
    }
    updateDirection();
  }

  function instructions(room: number) {
    if (!inspecting)
      return dock.active() && stops.length > 0 ? " F4 inspect" : "";
    if (direction) return ` Esc edit  ${direction} Enter return`;
    if (!focus) return " Esc edit";
    const actions = focus.copy?.actions;
    const action = actions?.[choice];
    if (actions && action && dock.active())
      return inspectionHint(focus, action.label, actions.length > 1, room);
    const keys = " Esc edit  ↑↓ move";
    if (focus.kind === "message") return keys + "  Enter top";
    return expandAll() ? keys : keys + "  ←→ fold  Enter toggle";
  }

  const latest = " ↓ Latest ";
  function hints(width: number, theme: Theme) {
    if (!draftEditor(tui)) return [];
    const end = !following && dock.active() ? latest : "";
    const room = Math.max(0, width - visibleWidth(end));
    const keys =
      controls.hint(direction ? undefined : focus, choice) ??
      instructions(room);
    if (!keys && !end) return [];
    const left = truncateToWidth(keys, room, "…", true);
    return [
      theme.fg("muted", left) + theme.fg("accent", truncateToWidth(end, width)),
    ];
  }

  function handleMouse(event: TuiMouseEvent) {
    if (
      following ||
      !dock.active() ||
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
    clearPointer: controls.clear,
    pointer(event: TuiMouseEvent) {
      if (!dock.active() || !draftEditor(tui) || tui.hasOverlay()) return;
      return controls.mouse(event, stops);
    },
    paint(screen: string[], width: number, theme: Theme, selected: boolean) {
      const hidden = selected || !draftEditor(tui) || tui.hasOverlay();
      controls.paint(
        screen,
        width,
        theme,
        hidden ? undefined : stops,
        focus,
        choice,
      );
    },
    get focus() {
      return focus;
    },
    get stops() {
      return stops;
    },
  };
}
