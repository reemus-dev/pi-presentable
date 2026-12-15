import {CustomEditor, type Theme} from "@earendil-works/pi-coding-agent";
import {
  type Component,
  Container,
  decodePrintableKey,
  getKeybindings,
  isKeyRelease,
  isKeyRepeat,
  matchesKey,
  parseKey,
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
  parentKind?: Header["kind"];
  marker?: number;
  progress?: {owner: Component; part: number};
  bodyRows?: number;
  expandable?: boolean;
  copy?: CopyArea;
};

export function locate(stops: Stop[], target: Target) {
  return stops.find((item) => {
    // A streaming paragraph can become the title of its first tool group.
    if (target.kind === "message") {
      if (item.kind === "group")
        return (
          item.progress?.owner === target.card &&
          item.progress.part === target.part
        );
      return (
        item.kind === "message" &&
        item.card === target.card &&
        item.part === target.part
      );
    }
    return item.card === target.card && item.kind === target.kind;
  });
}

type Frame = {stops: Stop[]; top: number};

// A single streamed row can push a visible header offscreen. Compare its
// own span so output from a later stop doesn't interrupt following.
function growingHeader(
  before: Frame,
  after: Frame,
  viewportHeight: number,
  state: ActivityState,
) {
  for (let i = before.stops.length - 1; i >= 0; i--) {
    const old = before.stops[i];
    if (!old || old.row < before.top) break;
    if (
      old.row >= before.top + viewportHeight ||
      old.kind !== "call" ||
      !state.openCalls.has(old.card)
    )
      continue;
    const header = locate(after.stops, old);
    if (
      header &&
      header.row < after.top &&
      (header.bodyRows ?? 0) > (old.bodyRows ?? 0)
    )
      return header;
  }
}

// The first visible stop can be the request above a mouse-opened result.
function openResult(
  stops: Stop[],
  top: number,
  height: number,
  state: ActivityState,
) {
  const bottom = top + height;
  return stops.findLast(
    (stop) =>
      stop.kind === "call" &&
      stop.row < bottom &&
      stop.row + (stop.bodyRows ?? 0) >= top &&
      state.openCalls.has(stop.card),
  );
}

function borderHint(
  theme: Theme,
  width: number,
  latest: string,
  instructions: (room: number) => string,
) {
  const room = width - visibleWidth(latest) - 6;
  const hint = truncateToWidth(instructions(room), room, "…");
  if (!hint && !latest) return;
  return {
    hint: hint ? theme.fg("muted", hint + " ") : "",
    latest: latest ? theme.fg("accent", latest) : "",
  };
}

function isChild(stop: Stop, parent: Stop) {
  return (
    stop.parent === parent.card && (stop.parentKind ?? "group") === parent.kind
  );
}

function parentOf(stops: Stop[], stop: Stop) {
  return stops.find((item) => isChild(stop, item));
}

// A fold can remove several levels at once. Only the old frame still
// contains the chain up to the nearest surviving header.
function survivingStop(previous: Stop[], next: Stop[], stop: Stop) {
  let candidate: Stop | undefined = stop;
  while (candidate) {
    const item = locate(next, candidate);
    if (item) return item;
    if (candidate.kind === "work") {
      const {card} = candidate;
      return next.find(
        (entry) => entry.kind === "message" && entry.card === card,
      );
    }
    candidate = parentOf(previous, candidate);
  }
}

function readingOwner(stops: Stop[], stop: Stop | undefined) {
  let item = stop;
  while (item?.parent) item = parentOf(stops, item);
  return item?.card;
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

function bound(data: string, prefix = "") {
  return Object.entries(getKeybindings().getResolvedBindings()).some(
    ([id, bindings]) =>
      id.startsWith(prefix) &&
      [bindings].flat().some((binding) => binding && matchesKey(data, binding)),
  );
}

function submitsDraft(data: string) {
  const keys = getKeybindings();
  return (
    matchesKey(data, "enter") ||
    keys.matches(data, "tui.input.submit") ||
    keys.matches(data, "app.message.followUp")
  );
}

function editsDraft(data: string) {
  const keys = getKeybindings();
  // Fullscreen paging shadows editor keys and must leave Enter in inspection.
  if (
    keys.matches(data, "tui.altScreen.pageUp") ||
    keys.matches(data, "tui.altScreen.pageDown")
  )
    return false;
  return (
    (data.codePointAt(0) ?? 0) >= 32 ||
    data.startsWith("\u001B[200~") ||
    decodePrintableKey(data) !== undefined ||
    keys.matches(data, "tui.input.newLine") ||
    keys.matches(data, "app.clipboard.pasteImage") ||
    bound(data, "tui.editor.")
  );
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

function available(tui: TuiAltScreen) {
  const editor = draftEditor(tui);
  return editor && !editor.isShowingAutocomplete() && !tui.hasOverlay();
}

function actionHint(
  focus: Stop | undefined,
  choice: number,
  room: number,
  all: boolean,
) {
  if (!focus) return " Esc edit";
  const actions = focus.copy?.actions;
  const action = actions?.[choice];
  if (action?.label === "URL") return ` C copy URL  Tab next  ${action.text}`;
  if (actions && action)
    return inspectionHint(focus, action.label, actions.length > 1, room);
  const keys = " Esc edit  ↑↓ move";
  if (focus.kind === "message") return keys + "  Enter top";
  return all || focus.expandable === false
    ? keys
    : keys + "  ←→ fold  Enter toggle";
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
    state.discovered = true;
    choice = action;
    focus = stop;
    inspecting = !!stop;
    pinned = inspecting;
    reveal = inspecting;
    state.hover = undefined;
    tui.requestRender();
  }

  function edit() {
    if (inspecting && draftEditor(tui) && !tui.hasOverlay()) select();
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
    const open = all || state.isOpen(stop);
    if (
      stop.expandable !== false &&
      !all &&
      (key === "enter" || open === (key === "left"))
    ) {
      state.toggle(stop);
      tui.resetTextSelection();
      // The next key may arrive before the scheduled paint. Navigate the
      // new list of visible children, not the one before the fold.
      tui.renderNow();
    } else if (key === "left") {
      select(parentOf(stops, stop) ?? stop);
    } else if (key === "right") {
      select(stops.find((item) => isChild(item, stop)) ?? stop);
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

  function toggleInspection(data: string) {
    if (isKeyRepeat(data)) return;
    const nearest =
      stops.find(visible) ??
      stops.findLast((stop) => stop.row < view.scrollTop) ??
      stops[0];
    select(inspecting ? undefined : nearest);
    // Enter inspection in place, even halfway through a tall result.
    reveal = false;
  }

  function input(data: string, alternate = "alt+i") {
    if (isKeyRelease(data)) return;
    const editor = draftEditor(tui);
    if (!editor) return;
    // An overlay need not capture focus. Never leak a submission to the
    // draft, even between the disappearance and replacement of a stop.
    const submit = inspecting && submitsDraft(data);
    if (editor.isShowingAutocomplete() || tui.hasOverlay())
      return submit ? {consume: true} : undefined;
    if (!inspecting && stops.length === 0) return;
    const key = parseKey(data);
    if ((key === "f4" || key === alternate) && !bound(data))
      toggleInspection(data);
    else if ((key === "ctrl+alt+up" || key === "ctrl+alt+down") && !bound(data))
      jump(key === "ctrl+alt+down");
    else if (!inspect(data) && !submit) {
      if (inspecting && editsDraft(data)) select();
      return;
    }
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
    // Follow any expansion that fits, but never skip its header to show the tail.
    if (changed && view.isFollowingEnd && visible(stop)) return;
    const first = stop.kind === "message" ? row - 1 : row;
    view.scrollTo(Math.max(row + below - room, Math.min(top, first)));
  }

  function reconcile(previous: Stop[]) {
    if (!inspecting) return;
    const target = focus && survivingStop(previous, stops, focus);
    const moved = target?.card !== focus?.card || target?.kind !== focus?.kind;
    focus = target ?? stops.find(visible) ?? stops[0];
    if (moved || !focus?.copy?.actions[choice]) choice = 0;
    if (moved || (!target && focus)) tui.requestRender();
  }

  function anchorAt(top: number, height: number) {
    const onScreen = (stop: Stop) =>
      readingRow(stop) >= top && readingRow(stop) < top + height;
    if (focus && onScreen(focus)) return focus;
    return (
      openResult(stops, top, height, state) ??
      stops.find(onScreen) ??
      stops.findLast((stop) => stop.row <= top)
    );
  }

  function restorePosition(
    previous: Stop[],
    anchor: Stop,
    previousRow: number,
    top: number,
  ) {
    const item = survivingStop(previous, stops, anchor);
    if (!item) return;
    const offset = Math.min(
      previousRow - top,
      Math.max(0, view.viewportHeight - 2),
    );
    const next = stops[stops.indexOf(item) + 1];
    const target = readingRow(item) - offset;
    // At the last row Pi otherwise resumes following during a passive reflow.
    const row = next && target >= next.row ? item.row : target;
    view.scrollTo(row, {disableFollow: !view.isFollowingEnd});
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
      const previous = stops;
      stops = next;
      reconcile(previous);
      const change = state.changed;
      state.changed = undefined;
      const target = change ? locate(stops, change) : undefined;
      if (target) show(target, height, top, true);
      else if (focus && reveal) show(focus, height, top, false);
      else if (anchor && hold)
        restorePosition(previous, anchor, previousRow, top);
      else if (wasFollowing && view.scrollTop > top) {
        const header = growingHeader(
          {stops: previous, top},
          {stops, top: view.scrollTop},
          oldHeight,
          state,
        );
        if (header) show(header, height, top, true);
      }
      reveal = false;
    }
    following = view.isFollowingEnd;
  }

  function instructions(room: number, context: string) {
    const away = focus && !visible(focus) ? focus : undefined;
    const hint = controls.hint(away ? undefined : focus, choice);
    if (hint) return hint;
    if (!inspecting) return context;
    if (away) {
      const arrow = readingRow(away) < view.scrollTop ? "↑" : "↓";
      return ` Esc edit  ${arrow} Enter return`;
    }
    return actionHint(focus, choice, room, expandAll());
  }

  return {
    input,
    edit,
    layout,
    submitted() {
      if (!inspecting && tui.mode === "fullscreen") view.scrollToEnd();
    },
    goTo(card: Component, kind: "message" | "call") {
      const stop = stops.find(
        (item) => item.card === card && item.kind === kind,
      );
      if (!stop) return;
      if (inspecting) select(stop);
      view.scrollTo(stop.row - 1, {disableFollow: true});
    },
    clearPointer: controls.clear,
    pointer(event: TuiMouseEvent) {
      if (!dock.active() || !available(tui)) return;
      return controls.mouse(event, stops);
    },
    paint(
      screen: string[],
      width: number,
      theme: Theme,
      selected: boolean,
      context: string,
    ) {
      const active = available(tui);
      controls.paint(
        screen,
        width,
        theme,
        active && !selected ? stops : undefined,
        focus,
        choice,
      );
      if (!active || width < 18) return;
      const latest = following ? "" : " ↓ Latest ";
      return borderHint(theme, width, latest, (room) =>
        instructions(room, context),
      );
    },
    get anchor() {
      if (!view.isFollowingEnd || focus)
        return anchorAt(view.scrollTop, view.viewportHeight);
    },
    get reading() {
      const {scrollTop, viewportHeight, isFollowingEnd} = view;
      const result = isFollowingEnd
        ? openResult(stops, scrollTop, viewportHeight, state)
        : anchorAt(scrollTop, viewportHeight);
      return readingOwner(stops, focus ?? result);
    },
    get focus() {
      return focus;
    },
    get stops() {
      return stops;
    },
  };
}
