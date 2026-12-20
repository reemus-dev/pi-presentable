import {CustomEditor, type Theme} from "@earendil-works/pi-coding-agent";
import {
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
import {controlPress} from "./controls.js";
import {buttonControls} from "./copy.js";
import {keyHint} from "./hints.js";
import {actionCount, imageChoice, imageControls} from "./image-controls.js";
import {opener} from "./opening.js";
import type {ActivityState} from "./presentation.js";
import {isTurn, locate, type Stop, type Turn} from "./stops.js";

type Frame = {stops: Stop[]; top: number};

const INSPECTION_KEYS = ["up", "down", "left", "right", "enter"] as const;

// ─── Stop lookups ───

/**
 * Finds an open call whose own new rows pushed its header offscreen, which a
 * single streamed row can do.
 *
 * Comparing the call's own span keeps output from a later stop from
 * interrupting following.
 */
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
      !state.folds.isOpen(old)
    ) {
      continue;
    }

    const header = locate(after.stops, old);
    if (
      header &&
      header.row < after.top &&
      header.lastRow - header.row > old.lastRow - old.row
    ) {
      return header;
    }
  }
}

/**
 * Finds the last open call in view.
 *
 * The first visible stop can be the request above a result opened with the
 * mouse.
 */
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
      stop.lastRow >= top &&
      state.folds.isOpen(stop),
  );
}

/**
 * Finds the nearest stop that still exists after a fold.
 *
 * A fold can remove several levels at once, and only the old stop still links
 * up to them.
 */
function survivingStop(next: Stop[], stop: Stop) {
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
    candidate = candidate.parent;
  }
}

function adjacentTurn(stops: Stop[], row: number, down: boolean) {
  const candidate = (stop: Stop): stop is Turn =>
    isTurn(stop) && (down ? stop.row > row : stop.row < row);
  return down ? stops.find(candidate) : stops.findLast(candidate);
}

// ─── Draft editor ───

export function currentEditor(tui: TuiAltScreen) {
  const dock = tui.children[4];
  const editor = dock instanceof Container ? dock.children[0] : undefined;
  if (editor instanceof CustomEditor) return editor;
}

function draftEditor(tui: TuiAltScreen) {
  if (tui.mode !== "fullscreen") return;
  const editor = currentEditor(tui);
  if (editor === tui.getFocusedComponent()) return editor;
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
  ) {
    return false;
  }

  return (
    (data.codePointAt(0) ?? 0) >= 32 ||
    data.startsWith("\u001B[200~") ||
    decodePrintableKey(data) !== undefined ||
    keys.matches(data, "tui.input.newLine") ||
    keys.matches(data, "app.clipboard.pasteImage") ||
    bound(data, "tui.editor.")
  );
}

function available(tui: TuiAltScreen) {
  const editor = draftEditor(tui);
  return !!editor && !editor.isShowingAutocomplete() && !tui.hasOverlay();
}

// ─── Pointer controls ───

function pointerControls(
  tui: TuiAltScreen,
  view: ScrollView,
  state: ActivityState,
  cwd: string,
  dock: {active: () => boolean; copy: (text: string) => void},
) {
  const controls = buttonControls(tui, view, state);
  const images = imageControls(tui, view, state);
  const press = controlPress(
    tui,
    view,
    (event) => controls.buttonAt(event) ?? images.imageAt(event),
    dock.copy,
    opener(tui, cwd, dock.active),
  );

  function blocked() {
    return (
      state.prompt ||
      tui.hasOverlay() ||
      currentEditor(tui)?.isShowingAutocomplete()
    );
  }

  function pointer(event: TuiMouseEvent, all: boolean, stops: Stop[]) {
    if (!dock.active() || blocked()) {
      press.cancel();
      return;
    }

    const activation = press.mouse(event, stops);
    if (activation) return activation;

    // Zoom is a transcript fold, independent of the installed editor.
    const button = draftEditor(tui) ? controls.mouse(event, stops) : undefined;
    return images.mouse(event, all) ?? button;
  }

  function paint(
    screen: string[],
    width: number,
    theme: Theme,
    stops: Stop[],
    focus: Stop | undefined,
    selected: boolean,
    choice: number,
  ) {
    const active = available(tui);
    if (blocked()) press.cancel();
    const enabled = active && !selected;

    controls.paint(
      screen,
      width,
      theme,
      enabled ? stops : undefined,
      focus,
      choice,
    );
    images.paint(screen, width, theme, stops, enabled ? focus : undefined);
    return active;
  }

  return {controls, images, pointer, paint};
}

// ─── Hints ───

function borderHint(
  theme: Theme,
  width: number,
  latest: string,
  instructions: (theme: Theme, room: number) => string,
) {
  const room = width - visibleWidth(latest) - 6;
  const hint = truncateToWidth(instructions(theme, room), room, "…");
  if (!hint && !latest) return;
  return {
    hint: hint ? theme.fg("muted", hint + " ") : "",
    latest: latest ? theme.fg("accent", latest) : "",
  };
}

function actionHint(
  theme: Theme,
  focus: Stop | undefined,
  choice: number,
  room: number,
  all: boolean,
) {
  const hint = keyHint(theme);
  const edit = hint("Esc", "Edit");
  if (!focus) return ` ${edit}`;

  const next = hint("Tab", "Next");
  const cycle = actionCount(focus) > 1 ? `  ${next}` : "";
  const toggle = hint("Enter", "Toggle");
  const foldable = !all && focus.expandable !== false;
  const image = imageChoice(focus, choice);
  if (image) {
    return ` ${image.label}${cycle}${foldable ? `  ${toggle}` : ""}  ${edit}`;
  }

  const move = hint("↑↓", "Move");
  const enter = focus.kind === "message" ? hint("Enter", "Top") : toggle;
  const action = focus.buttons?.copies[choice];
  if (action) {
    const copy = hint("C", `Copy ${action.label}`);
    if (action.label === "URL") return ` ${copy}  ${next}  ${action.text}`;
    const keys = ` ${copy}${cycle}  ${edit}`;
    const prefix = ` ${move}  ${enter} `;
    return visibleWidth(prefix + keys) <= room ? prefix + keys : keys;
  }

  const keys = ` ${edit}  ${move}`;
  if (focus.kind === "message") return `${keys}  ${enter}`;
  return foldable ? `${keys}  ${hint("←→", "Fold")}  ${toggle}` : keys;
}

// ─── Navigation ───

export function navigation(
  tui: TuiAltScreen,
  view: ScrollView,
  state: ActivityState,
  expandAll: () => boolean,
  dock: {active: () => boolean; copy: (text: string) => void},
  cwd: string,
) {
  const {controls, images, pointer, paint} = pointerControls(
    tui,
    view,
    state,
    cwd,
    dock,
  );

  let choice = 0;
  let stops: Stop[] = [];
  let focus: Stop | undefined;
  let inspecting = false;
  let following = view.isFollowingEnd;
  let pinned = false;
  let reveal = false;

  function readingRow(stop: Stop) {
    const offset =
      stop === focus
        ? (stop.buttons?.copies[choice]?.offset ??
          imageChoice(stop, choice)?.offset)
        : undefined;
    return stop.row + (offset ?? 0);
  }

  function visible(stop: Stop) {
    const row = readingRow(stop);
    return row >= view.scrollTop && row < view.scrollTop + view.viewportHeight;
  }

  function select(stop?: Stop, action = 0) {
    controls.clear();
    images.clear();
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

  function jumpTo(turn: Turn) {
    if (focus) select(turn);
    view.scrollTo(turn.row - 1);
  }

  function jump(down: boolean) {
    const next = adjacentTurn(stops, focus?.row ?? view.scrollTop + 1, down);
    if (next) jumpTo(next);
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
    const open = all || state.folds.isOpen(stop);

    if (
      stop.expandable !== false &&
      !all &&
      (key === "enter" || open === (key === "left"))
    ) {
      state.toggle(stop);
      tui.resetTextSelection();
      // The next key may arrive before the scheduled paint, and it has to
      // navigate the list of visible children after the fold.
      tui.renderNow();
    } else if (key === "left") {
      select(stop.parent ?? stop);
    } else if (key === "right") {
      select(stops.find((item) => item.parent === stop) ?? stop);
    }
  }

  function copyKey(data: string) {
    const cycle = matchesKey(data, "tab");
    if (!cycle && !matchesKey(data, "c") && !matchesKey(data, "shift+c")) {
      return false;
    }
    if (isKeyRepeat(data)) return true;

    const actions = focus?.buttons?.copies;
    const action = actions?.[choice];

    if (focus && !reveal && !visible(focus)) {
      select(focus, choice);
    } else if (focus && cycle && actionCount(focus) > 0) {
      select(focus, (choice + 1) % actionCount(focus));
    } else if (!focus || !dock.active() || !action) {
      tui.flash("No copy action on this row");
    } else {
      if (controls.clear()) tui.requestRender();
      dock.copy(action.text);
    }
    return true;
  }

  function inspect(data: string) {
    if (!inspecting) return false;
    if (copyKey(data)) return true;

    if (matchesKey(data, "escape")) {
      select();
      return true;
    }

    const key = INSPECTION_KEYS.find((item) => matchesKey(data, item));
    if (!focus || !key) return false;
    if (key === "enter" && isKeyRepeat(data)) return true;

    if (key === "up" || key === "down") move(key === "down");
    else act(focus, key);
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

    // An overlay need not capture focus. Consume a submission meant for
    // inspection, even while its stop is being replaced, so it can't send the
    // draft.
    const submit = inspecting && submitsDraft(data);

    if (editor.isShowingAutocomplete() || tui.hasOverlay()) {
      return submit ? {consume: true} : undefined;
    }

    if (!inspecting && stops.length === 0) return;
    const key = parseKey(data);
    if ((key === "f4" || key === alternate) && !bound(data)) {
      toggleInspection(data);
    } else if (
      (key === "ctrl+alt+up" || key === "ctrl+alt+down") &&
      !bound(data)
    ) {
      jump(key === "ctrl+alt+down");
    } else if (!inspect(data) && !submit) {
      if (inspecting && editsDraft(data)) select();
      return;
    }
    return {consume: true};
  }

  function show(stop: Stop, height: number, top: number, changed: boolean) {
    const next = stops[stops.indexOf(stop) + 1];
    const room = Math.max(0, view.viewportHeight - 2);
    const row = changed ? stop.row : readingRow(stop);

    const preview =
      stop.kind === "message" ? Math.max(0, room - 1) : Math.floor(room / 3);
    const below = Math.min(
      preview,
      Math.max(0, (next?.row ?? height) - row - 1),
    );

    // Follow an expansion that fits, but don't skip its header to show the
    // tail.
    if (changed && view.isFollowingEnd && visible(stop)) return;

    const first = stop.kind === "message" ? row - 1 : row;
    view.scrollTo(Math.max(row + below - room, Math.min(top, first)));
  }

  function reconcile() {
    if (!inspecting) return;

    const target = focus && survivingStop(stops, focus);
    const moved = target?.card !== focus?.card || target?.kind !== focus?.kind;
    focus = target ?? stops.find(visible) ?? stops[0];

    if (moved || !focus || choice >= actionCount(focus)) choice = 0;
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

  function restorePosition(anchor: Stop, previousRow: number, top: number) {
    const item = survivingStop(stops, anchor);
    if (!item) return;

    const offset = Math.min(
      previousRow - top,
      Math.max(0, view.viewportHeight - 2),
    );

    const next = stops[stops.indexOf(item) + 1];
    const target = readingRow(item) - offset;
    const row = next && target >= next.row ? item.row : target;

    // Pi would otherwise resume following at the last row during a passive
    // reflow.
    view.scrollTo(row, {disableFollow: !view.isFollowingEnd});
  }

  /**
   * Adjusts the scroll position once per layout.
   *
   * Pi has measured the document and set new scroll bounds by now, but hasn't
   * translated the document into the viewport.
   */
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
      reconcile();

      const change = state.changed;
      state.changed = undefined;
      const target = change ? locate(stops, change) : undefined;

      if (target) {
        show(target, height, top, true);
      } else if (focus && reveal) {
        show(focus, height, top, false);
      } else if (anchor && hold) {
        restorePosition(anchor, previousRow, top);
      } else if (wasFollowing && view.scrollTop > top) {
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

  function instructions(theme: Theme, room: number) {
    const away = focus && !visible(focus) ? focus : undefined;
    const hint =
      images.hint() ?? controls.hint(theme, away ? undefined : focus, choice);
    if (hint) return hint;

    if (!inspecting) return "";
    if (away) {
      const arrow = readingRow(away) < view.scrollTop ? "↑" : "↓";
      const key = keyHint(theme);
      return ` ${key("Esc", "Edit")}  ${arrow} ${key("Enter", "Return")}`;
    }

    return actionHint(theme, focus, choice, room, expandAll());
  }

  return {
    input,
    edit,
    layout,
    jumpTo,
    available: () => available(tui) && !state.prompt,
    submitted() {
      if (!inspecting && tui.mode === "fullscreen") view.scrollToEnd();
    },
    clearPointer() {
      const cleared = images.clear();
      return controls.clear() || cleared;
    },
    pointer(event: TuiMouseEvent, all: boolean) {
      return pointer(event, all, stops);
    },
    paint(screen: string[], width: number, theme: Theme, selected: boolean) {
      const active = paint(
        screen,
        width,
        theme,
        stops,
        focus,
        selected,
        choice,
      );

      if (!active || width < 18) return;
      const latest = following ? "" : ` ${state.icons.latest} Latest `;
      return borderHint(theme, width, latest, instructions);
    },
    get anchor() {
      if (!view.isFollowingEnd || focus) {
        return anchorAt(view.scrollTop, view.viewportHeight);
      }
    },
    /** Whether the reader's keys act on the transcript instead of the draft. */
    get inspecting() {
      return inspecting && draftEditor(tui) !== undefined;
    },
    get focus() {
      return focus;
    },
    get stops() {
      return stops;
    },
  };
}
