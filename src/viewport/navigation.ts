import {
  CustomEditor,
  type ExtensionUIContext,
  type Theme,
} from "@earendil-works/pi-coding-agent";
import * as piTui from "@earendil-works/pi-tui";
import {
  Container,
  getKeybindings,
  isKeyRelease,
  isKeyRepeat,
  matchesKey,
  type ScrollView,
  stripTerminalSequences,
  truncateToWidth,
  type TuiAltScreen,
  type TuiMouseEvent,
  visibleWidth,
} from "@earendil-works/pi-tui";
import type {ActivityState} from "../frame/presentation.js";
import {isTurn, locate, ownerAt, type Stop, type Turn} from "../frame/stops.js";
import {buttonControls} from "./buttons.js";
import {controlPress} from "./controls.js";
import {actionCount, imageChoice, imageControls} from "./image-controls.js";
import {conversationAction, inspectionAction, inspectionHint} from "./keys.js";
import {opener} from "./opening.js";
import {searchSession} from "./orientation.js";

type Frame = {stops: Stop[]; top: number};
type Position = {
  previousRow: number;
  top: number;
  wasFollowing: boolean;
  focused: boolean;
};
type Rendered = {stops: Stop[]; rows: readonly string[]; width: number};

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

/** A focused message can have its selected action far below the marker. */
function actionRow(stop: Stop, choice: number) {
  const offset =
    stop.buttons?.copies[choice]?.offset ?? imageChoice(stop, choice)?.offset;
  return stop.row + (offset ?? 0);
}

function within(row: number, top: number, height: number) {
  return row >= top && row < top + height;
}

/** Returns how many rows to show below a revealed row, up to `end`. */
function rowsBelow(stop: Stop, row: number, end: number, room: number) {
  const preview =
    stop.kind === "message" ? Math.max(0, room - 1) : Math.floor(room / 3);
  return Math.min(preview, Math.max(0, end - row - 1));
}

/** Returns the top row that shows `row` of `stop` at `offset` in the viewport. */
function topRow(
  stops: Stop[],
  stop: Stop,
  row: number,
  offset: number,
  view: ScrollView,
) {
  const next = stops[stops.indexOf(stop) + 1];
  const top = row - Math.min(offset, Math.max(0, view.viewportHeight - 2));
  return next && top >= next.row ? stop.row : top;
}

// ─── Rewrapped text ───

/** Counts the characters of a row that rewrapping moves but never changes. */
function textLength(row: string) {
  return stripTerminalSequences(row).replaceAll(/[\s\u2500-\u259F]/gu, "")
    .length;
}

/**
 * Keeps the text at the top of the viewport in place when a new width rewraps
 * the message around it.
 *
 * The same text is reused until the reader or a fold moves the view. Reading it
 * again at each width would move up to a row further back every time.
 */
function readingPlace(view: ScrollView) {
  let before = {rows: [] as readonly string[], width: 0, room: 0, prefix: 0};
  let after = before;
  let held:
    | {stop: Stop; text: number; emptyRows: number; top: number}
    | undefined;

  const rewrapped = () => before.width !== after.width;

  function capture(stops: Stop[], top: number) {
    const stop = ownerAt(stops, top);
    if (stop?.kind !== "message" || stop.row >= top) {
      return;
    }

    const {rows, prefix} = before;
    let text = 0;
    let emptyRows = 0;
    for (const row of rows.slice(stop.row - prefix, top - prefix)) {
      const length = textLength(row);
      text += length;
      // Blank and graphical rows share the same text offset.
      emptyRows = length === 0 ? emptyRows + 1 : 0;
    }
    return {stop, text, emptyRows, top};
  }

  return {
    resized: () => rewrapped() || before.room !== after.room,
    /** Runs for every layout, because scrolling alone renders no new rows. */
    check(top: number) {
      if (held?.top !== top) held = undefined;
    },
    update({stops, rows, width}: Rendered, height: number) {
      before = after;
      const room = view.viewportHeight;
      after = {rows, width, room, prefix: height - rows.length};
      if (!held || rewrapped()) return;

      const stop = locate(stops, held.stop);
      held = stop?.row === held.stop.row ? {...held, stop} : undefined;
    },
    /** Returns whether it placed the view, so the caller can use a row offset. */
    restore(stops: Stop[], previous: Stop[], top: number) {
      if (!rewrapped()) return false;

      const place = held ?? capture(previous, top);
      if (!place) return false;
      const item = locate(stops, place.stop);
      if (!item) return false;

      let row = item.row;
      let {text, emptyRows} = place;
      while (row < item.lastRow && (text > 0 || emptyRows > 0)) {
        const length = textLength(after.rows[row - after.prefix] ?? "");
        if (length > text) break;
        if (text === 0) emptyRows--;
        text -= length;
        row++;
      }

      // The end can come into view before the row reaches the top.
      view.scrollTo(row, {disableFollow: true});
      held = {...place, stop: item, top: view.scrollTop};
      return true;
    },
  };
}

// ─── Turns ───

function adjacentTurn(stops: Stop[], row: number, down: boolean) {
  const candidate = (stop: Stop): stop is Turn =>
    isTurn(stop) && (down ? stop.row > row : stop.row < row);
  return down ? stops.find(candidate) : stops.findLast(candidate);
}

function nearestStop(
  stops: Stop[],
  visible: (stop: Stop) => boolean,
  top: number,
) {
  return (
    stops.find(visible) ?? stops.findLast((stop) => stop.row < top) ?? stops[0]
  );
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
  const focus = tui.getFocusedComponent();
  if (focus === editor) return editor;

  // Pi redirects input from a newly invisible overlay after running listeners.
  // Treat that key as editor-bound so Enter still acts on inspection, not the draft.
  const stack: unknown = tui["overlayStack"];
  if (!editor || !focus || !Array.isArray(stack)) return;
  const redirects = stack.some(
    (entry: unknown) =>
      entry !== null &&
      typeof entry === "object" &&
      "component" in entry &&
      entry.component === focus &&
      "preFocus" in entry &&
      entry.preFocus === editor,
  );
  if (!redirects) return;
  if (!tui.hasOverlay()) return editor;

  // Only a capturing overlay can receive the redirected key.
  const top: unknown = tui["getTopmostVisibleOverlay"];
  if (tui["isOverlayFocused"]() || typeof top !== "function") return;
  if (top.call(tui) === undefined) return editor;
}

function bound(data: string, prefix = "") {
  const keys = getKeybindings();
  const resolved = keys.getResolvedBindings();
  // Extension IDs like composer.history only appear in the user's bindings.
  const claims = prefix ? resolved : {...keys.getUserBindings(), ...resolved};
  return Object.entries(claims).some(
    ([id, bindings]) =>
      !id.startsWith("presentable.") &&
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

/**
 * Before Pi 1.8 only the Kitty decoder was public. xterm encodes the same
 * modifier and character in the opposite order.
 */
function printable(data: string) {
  if (
    "decodePrintableKey" in piTui &&
    typeof piTui.decodePrintableKey === "function"
  ) {
    return piTui.decodePrintableKey(data) !== undefined;
  }
  const xterm = data.startsWith("\u001B[27;")
    ? /^(\d+);(\d+)~$/u.exec(data.slice(5))
    : undefined;
  const kitty = xterm ? `\u001B[${xterm[2]};${xterm[1]}u` : data;
  return piTui.decodeKittyPrintable(kitty) !== undefined;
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
    printable(data) ||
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

function hints(...parts: string[]) {
  return parts.filter(Boolean).join("  ");
}

function returnHint(theme: Theme, above: boolean) {
  const arrow = above ? "↑" : "↓";
  const hint = inspectionHint(theme);
  return ` ${hints(hint("exit", "Edit"), `${arrow} ${hint("activate", "Return")}`)}`;
}

function actionHint(
  theme: Theme,
  focus: Stop | undefined,
  choice: number,
  room: number,
  all: boolean,
) {
  const hint = inspectionHint(theme);
  const edit = hint("exit", "Edit");
  if (!focus) return edit;

  const cycle = actionCount(focus) > 1 ? hint("nextAction", "Next") : "";
  const foldable = !all && focus.expandable !== false;
  const toggle = foldable ? hint("activate", "Toggle") : "";
  const image = imageChoice(focus, choice);
  if (image) return hints(image.label, cycle, toggle, edit);

  const move = hint("previous", "Move", "next");
  const activate = focus.kind === "message" ? hint("activate", "Top") : toggle;
  const action = focus.buttons?.copies[choice];
  if (action) {
    const copy = hint("copy", `Copy ${action.label}`);
    if (action.kind === "url") return hints(copy, cycle, action.text);
    const keys = hints(copy, cycle, edit);
    const full = hints(move, activate, keys);
    return visibleWidth(full) <= room ? full : keys;
  }

  const fold =
    focus.kind !== "message" && foldable
      ? hint("collapse", "Fold", "expand")
      : "";
  return hints(edit, move, fold, activate);
}

// ─── Navigation ───

export type ToolExpansion = Pick<
  ExtensionUIContext,
  "getToolsExpanded" | "setToolsExpanded"
>;

export function navigation(
  tui: TuiAltScreen,
  view: ScrollView,
  state: ActivityState,
  ui: ToolExpansion,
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
  const place = readingPlace(view);
  const search = searchSession(tui, state.folds, view);

  function readingRow(stop: Stop) {
    return stop === focus ? actionRow(stop, choice) : stop.row;
  }

  function visible(stop: Stop) {
    return within(readingRow(stop), view.scrollTop, view.viewportHeight);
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
    // Pi can delay changed content while a reply streams, but not view changes.
    tui["requestViewRender"]();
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

  function act(stop: Stop, action: "collapse" | "expand" | "activate") {
    if (!reveal && !visible(stop)) {
      select(stop, choice);
      return;
    }

    if (stop.kind === "message") {
      if (action === "activate") {
        select(stop);
        view.scrollTo(stop.row - 1);
      }
      return;
    }

    const all = ui.getToolsExpanded();
    const open = all || state.folds.isOpen(stop);

    if (
      stop.expandable !== false &&
      !all &&
      (action === "activate" || open === (action === "collapse"))
    ) {
      state.toggle(stop);
      tui.resetTextSelection();
      // The next key may arrive before the scheduled paint, and it has to
      // navigate the list of visible children after the fold.
      tui.renderNow();
    } else if (action === "collapse") {
      select(stop.parent ?? stop);
    } else if (action === "expand") {
      select(stops.find((item) => item.parent === stop) ?? stop);
    }
  }

  function copyKey(cycle: boolean) {
    const action = focus?.buttons?.copies[choice];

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
  }

  function inspect(data: string) {
    if (!inspecting) return false;
    const action = inspectionAction(data);
    if (!action) return false;
    if (action === "exit") {
      select();
    } else if (!focus) {
      return false;
    } else if (action === "copy" || action === "nextAction") {
      if (!isKeyRepeat(data)) copyKey(action === "nextAction");
    } else if (action === "previous" || action === "next") {
      move(action === "next");
    } else if (action !== "activate" || !isKeyRepeat(data)) {
      act(focus, action);
    }
    return true;
  }

  function toggleInspection(data: string) {
    if (isKeyRepeat(data)) return;
    select(
      inspecting ? undefined : nearestStop(stops, visible, view.scrollTop),
    );
    // Enter inspection in place, even halfway through a tall result.
    reveal = false;
  }

  const actions = {
    toggleInspection,
    previousTurn: () => jump(false),
    nextTurn: () => jump(true),
    latest: () => tui.scrollToBottom(),
    expandAll(data: string) {
      if (!isKeyRepeat(data)) ui.setToolsExpanded(!ui.getToolsExpanded());
    },
  };

  function input(data: string, inspectKey?: string) {
    if (isKeyRelease(data)) return;
    if (search.input(data)) return {consume: true};
    const editor = draftEditor(tui);
    if (!editor) return;

    // An overlay need not capture focus. Don't send the draft behind it.
    const submit = inspecting && submitsDraft(data);
    if (state.prompt || editor.isShowingAutocomplete() || tui.hasOverlay()) {
      return submit ? {consume: true} : undefined;
    }

    const hasEntries = inspecting || stops.length > 0;
    const action = conversationAction(data, hasEntries, inspectKey);
    if (action && !bound(data)) {
      if (action === "toggleSearch") return search.open(data);
      actions[action](data);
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
    const below = rowsBelow(stop, row, next?.row ?? height, room);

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
    const onScreen = (stop: Stop) => within(readingRow(stop), top, height);
    if (focus && onScreen(focus)) return focus;

    return (
      openResult(stops, top, height, state) ??
      ownerAt(stops, top) ??
      stops.find(onScreen) ??
      stops.findLast((stop) => stop.row <= top)
    );
  }

  function restorePosition(
    previous: Stop[],
    anchor: Stop,
    {previousRow, top, wasFollowing, focused}: Position,
  ) {
    const byRow = wasFollowing || (focused && previousRow >= top);
    if (!byRow && place.restore(stops, previous, top)) return;

    const item = survivingStop(stops, anchor);
    if (!item) return;

    const row = topRow(stops, item, readingRow(item), previousRow - top, view);

    // Pi would otherwise resume following at the last row during a passive
    // reflow. A resize alone never resumes it.
    const follow = place.resized() ? wasFollowing : view.isFollowingEnd;
    view.scrollTo(row, {disableFollow: !follow});
  }

  /**
   * Adjusts the scroll position once per layout.
   *
   * Pi has measured the document and set new scroll bounds by now, but hasn't
   * translated the document into the viewport.
   */
  function layout(
    next: Rendered | undefined,
    height: number,
    top: number,
    wasFollowing: boolean,
    oldHeight: number,
  ) {
    if (!following && wasFollowing && !reveal) pinned = false;
    place.check(top);

    if (next) {
      const anchor = anchorAt(top, oldHeight);
      const previousRow = anchor ? readingRow(anchor) : top;
      const focused = anchor === focus;
      const hold = !wasFollowing || (pinned && focused);

      const previous = stops;
      ({stops} = next);
      place.update(next, height);
      reconcile();

      const change = state.changed;
      state.changed = undefined;
      const target = change ? locate(stops, change) : undefined;
      const match = search.restoredTop(stops, top);

      if (target) {
        show(target, height, top, true);
      } else if (focus && reveal) {
        show(focus, height, top, false);
      } else if (match !== undefined) {
        view.scrollTo(match, {disableFollow: !wasFollowing});
      } else if (anchor && hold) {
        const position = {previousRow, top, wasFollowing, focused};
        restorePosition(previous, anchor, position);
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
    const hover =
      images.hint() ?? controls.hint(theme, away ? undefined : focus, choice);
    if (hover) return hover;

    if (!inspecting) return "";
    if (away) return returnHint(theme, readingRow(away) < view.scrollTop);

    const all = ui.getToolsExpanded();
    const label = actionHint(theme, focus, choice, room - 1, all);
    return label ? ` ${label}` : "";
  }

  return {
    input,
    edit,
    layout,
    search: () => search.expand(stops),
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
