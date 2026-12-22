import type {Component} from "@earendil-works/pi-tui";
import type {Header} from "../activity/folds.js";
import type {ImageArea} from "../images/images.js";
import type {Role} from "../messages/conversation.js";
import type {ButtonArea} from "../messages/copy.js";

/**
 * A group's first card also owns the first call, so `kind` keeps their stops
 * distinct.
 */
type Target =
  | Header
  | {kind: "message"; card: Component; part: number; role: Role};

export type Stop = Target & {
  row: number;
  /** Measured spacing above a message's first content row. */
  above?: number;
  /** Inclusive extent, excluding child stops and unrelated native content. */
  lastRow: number;
  parent?: Stop;
  marker?: number;
  /** Also set on the images of a request that shows no text. */
  role?: Role;
  /** The guide extends through descendants without taking ownership of them. */
  guideRows?: number;
  guideGaps?: {start: number; end: number}[];
  expandable?: boolean;
  images?: ImageArea;
  buttons?: ButtonArea;
  links?: Map<number, string>;
};

export type Turn = Stop & {role: "user" | "reply"};

export function isTurn(stop: Stop): stop is Turn {
  return stop.role === "user" || stop.role === "reply";
}

/**
 * Rows of tinted padding above a message.
 *
 * Progress starts with a plain separator instead.
 */
export function panelPadding(stop: Stop) {
  return stop.kind === "message" && stop.role !== "progress"
    ? (stop.above ?? 0)
    : 0;
}

export function locate(stops: Stop[], target: Target) {
  const match = stops.find((item) => {
    if (target.kind === "message") {
      return (
        item.kind === "message" &&
        item.card === target.card &&
        item.part === target.part
      );
    }
    return item.card === target.card && item.kind === target.kind;
  });

  // A lone run loses its redundant group heading when Work appears.
  if (!match && target.kind === "group") {
    return stops.find(
      (item) => item.kind === "call" && item.card === target.card,
    );
  }

  return match;
}

/**
 * Finds the stop that owns a row by binary search, because stops are disjoint
 * and ordered.
 *
 * A message also owns the padding above its marker. Native rows between stops
 * have no owner.
 */
export function ownerAt(stops: Stop[], row: number) {
  let low = 0;
  let high = stops.length;

  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    const stop = stops[mid];
    if (!stop) return;
    if (row < stop.row - (stop.above ?? 0)) high = mid;
    else if (row > stop.lastRow) low = mid + 1;
    else return stop;
  }
}
