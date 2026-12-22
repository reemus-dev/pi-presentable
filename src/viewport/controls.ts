import {isDeepStrictEqual} from "node:util";
import type {
  ScrollView,
  TuiAltScreen,
  TuiMouseEvent,
} from "@earendil-works/pi-tui";
import {ownerAt, type Stop} from "../frame/stops.js";
import type {CopyAction} from "../messages/copy.js";
import {type ImageAction, imageActionAt} from "./image-controls.js";
import {claimLink, linkAt, type OpenTarget} from "./opening.js";

export type Control = {
  stop: Stop;
  action:
    | {copy: CopyAction; index: number}
    | {path: string}
    | ImageAction
    | {href: string};
};

type Press = {
  event: TuiMouseEvent;
  top: number;
  following: boolean;
  control: Control;
};

function plain(event: TuiMouseEvent) {
  return !event.shift && !event.alt && !event.ctrl;
}

export function controlPress(
  tui: TuiAltScreen,
  view: ScrollView,
  buttonAt: (event: TuiMouseEvent) => Control | undefined,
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

  function controlAt(event: TuiMouseEvent, stops: Stop[]): Control | undefined {
    const button = buttonAt(event);
    if (button) {
      return plain(event) || "copy" in button.action ? button : undefined;
    }

    const stop = ownerAt(stops, event.screenY + view.scrollTop);
    if (!plain(event) || stop?.kind !== "message") return;

    const href = linkAt(tui, stop, event, view.scrollTop);
    if (href) return {stop, action: {href}};
  }

  /**
   * Whether the release finds what the press found.
   *
   * Only followed output may move the row away from a still pointer, and Pi
   * doesn't click a link that moved.
   */
  function remains(
    {top, following, control}: Press,
    event: TuiMouseEvent,
    stops: Stop[],
  ) {
    const {stop, action} = control;
    const row = top + event.screenY;
    const current = ownerAt(stops, row);
    if (
      !current ||
      current.card !== stop.card ||
      current.kind !== stop.kind ||
      current.row !== stop.row ||
      (current.kind === "message" &&
        stop.kind === "message" &&
        current.part !== stop.part)
    ) {
      return false;
    }

    if (top === view.scrollTop) {
      return isDeepStrictEqual(controlAt(event, stops)?.action, action);
    }
    if (
      !following ||
      !view.isFollowingEnd ||
      view.scrollTop < top ||
      "href" in action
    ) {
      return false;
    }

    // Hover buttons may disappear and the original row can be offscreen.
    // Check its document action, not the new hit under the pointer.
    if ("path" in action) return current.buttons?.openPath === action.path;
    if ("copy" in action) {
      return isDeepStrictEqual(
        current.buttons?.copies[action.index],
        action.copy,
      );
    }
    return isDeepStrictEqual(
      imageActionAt(current, row, event.screenX),
      action,
    );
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
    if (event.type === "press") {
      const control = controlAt(event, stops);
      const {scrollTop: top, isFollowingEnd: following} = view;
      pressed = control && {event, top, following, control};
      // Adjacent buttons can share one word of whitespace in Pi's document, so
      // a quick second press must not start a double-click selection.
      if (control && !("href" in control.action)) tui.resetTextSelection();
    }

    if (event.type !== "release" || !pressed) return;
    const press = pressed;
    pressed = undefined;
    return release(press, event, stops);
  }

  function release(press: Press, event: TuiMouseEvent, stops: Stop[]) {
    if (
      !stationary() ||
      press.event.screenX !== event.screenX ||
      press.event.screenY !== event.screenY
    ) {
      return;
    }

    const {action} = press.control;
    const activate = remains(press, event, stops);
    if (activate && "href" in action) {
      if (claimLink(tui, action.href)) ready = action;
      return;
    }

    // Pi would turn a stationary release after followed output into a
    // selection, potentially triggering copy-on-select instead of the action.
    tui.resetTextSelection();

    if (activate) {
      if ("copy" in action) copy(action.copy.text);
      else if ("image" in action) open({image: action.image});
      else open(action);
    }
    return {handled: true, render: true};
  }

  return {mouse, cancel};
}
