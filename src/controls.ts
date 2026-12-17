import type {
  ScrollView,
  TuiAltScreen,
  TuiMouseEvent,
} from "@earendil-works/pi-tui";
import {claimLink, linkAt, type OpenTarget} from "./opening.js";
import {ownerAt, type Stop} from "./stops.js";

type Control = {
  action: OpenTarget | {copy: string};
  matches: (stop: Stop) => boolean;
};

type Press = {
  event: TuiMouseEvent;
  top: number;
  following: boolean;
  stop: Stop;
  control: Control;
};

function plain(event: TuiMouseEvent) {
  return !event.shift && !event.alt && !event.ctrl;
}

export function controlPress(
  tui: TuiAltScreen,
  view: ScrollView,
  controlAt: (event: TuiMouseEvent) => Control | undefined,
  copy: (text: string) => void,
  open: (target: OpenTarget) => void,
) {
  let pressed: Press | undefined;
  let ready: {href: string} | undefined;

  function stationary() {
    return (
      tui["selectionPressActive"] === true && tui["selectionDragged"] === false
    );
  }

  function cancel() {
    if (pressed && stationary()) tui.resetTextSelection();
    pressed = undefined;
    ready = undefined;
  }

  function start(event: TuiMouseEvent, stops: Stop[]): Press | undefined {
    const {scrollTop: top, isFollowingEnd: following} = view;
    const stop = ownerAt(stops, event.screenY + top);
    if (!stop) return;
    const control = controlAt(event);
    if (control) {
      if (!plain(event) && !("copy" in control.action)) return;
      // Adjacent controls can sit on one word of whitespace in Pi's document.
      // A quick second press must not start a double-click selection.
      tui.resetTextSelection();
      return {event, top, following, stop, control};
    }
    if (!plain(event) || stop.kind !== "message") return;
    const href = linkAt(tui, stop, event, top);
    if (!href) return;
    return {
      event,
      top,
      following,
      stop,
      control: {
        action: {href},
        matches: (next) =>
          next.kind === "message" &&
          next.part === stop.part &&
          linkAt(tui, next, event, top) === href,
      },
    };
  }

  function valid({top, following, stop, event, control}: Press, stops: Stop[]) {
    // Follow the original document cell, never the row that slid under the
    // pointer. Markdown links still require Pi's same-cell click.
    if (
      top !== view.scrollTop &&
      ("href" in control.action ||
        !following ||
        !view.isFollowingEnd ||
        top > view.scrollTop)
    )
      return false;
    const next = ownerAt(stops, top + event.screenY);
    return (
      next?.card === stop.card &&
      next.kind === stop.kind &&
      next.row === stop.row &&
      control.matches(next)
    );
  }

  function reconcile(stops: Stop[]) {
    if (!pressed || "href" in pressed.control.action) return;
    if (!stationary()) pressed = undefined;
    else if (!valid(pressed, stops)) cancel();
  }

  function canActivate(press: Press, event: TuiMouseEvent, stops: Stop[]) {
    if (!valid(press, stops)) return false;
    const {action} = press.control;
    if ("copy" in action) return true;
    if (!plain(event)) return false;
    if ("href" in action || press.top !== view.scrollTop) return true;
    // A flash or a missing placement can hide an otherwise unchanged control.
    const visible = controlAt(event)?.action;
    if (!visible) return false;
    return "path" in action
      ? "path" in visible && visible.path === action.path
      : "image" in visible && visible.image === action.image;
  }

  function mouse(event: TuiMouseEvent, stops: Stop[]) {
    if (event.type === "click" && ready) {
      open(ready);
      ready = undefined;
      return {handled: true, render: true};
    }
    ready = undefined;
    if (event.type === "wheel") cancel();
    if (event.type === "drag") pressed = undefined;
    if (event.button !== "left") return;
    // Leave the press to Pi so a drag can start even on a button.
    if (event.type === "press") pressed = start(event, stops);
    if (event.type !== "release" || !pressed) return;
    const press = pressed;
    pressed = undefined;
    if (
      !stationary() ||
      press.event.screenX !== event.screenX ||
      press.event.screenY !== event.screenY
    )
      return;
    const {action} = press.control;
    const activate = canActivate(press, event, stops);
    if (activate && "href" in action) {
      if (claimLink(tui, action.href)) ready = action;
      return;
    }
    // Pi would turn a stationary release after followed output into a
    // selection, potentially triggering copy-on-select instead of the action.
    tui.resetTextSelection();
    if (activate) {
      if ("copy" in action) copy(action.copy);
      else open(action);
    }
    return {handled: true, render: true};
  }

  return {mouse, reconcile, cancel};
}
