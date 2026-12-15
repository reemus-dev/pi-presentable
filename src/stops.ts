import type {Component} from "@earendil-works/pi-tui";
import type {Role} from "./conversation.js";
import type {CopyArea} from "./copy.js";
import type {Header} from "./folds.js";

// A group's first card also owns the first call. Keep their stops distinct.
type Target =
  | Header
  | {kind: "message"; card: Component; part: number; role: Role};
export type Stop = Target & {
  row: number;
  // Inclusive extent, excluding child stops and unrelated native content.
  lastRow: number;
  parent?: Stop;
  marker?: number;
  progress?: {owner: Component; part: number};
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

// Stops are disjoint and ordered. Message controls can use the padding
// above the marker. Native rows between stops have no projected owner.
export function ownerAt(stops: Stop[], row: number) {
  let low = 0;
  let high = stops.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    const stop = stops[mid];
    if (!stop) return;
    if (row < stop.row - (stop.copy?.above ?? 0)) high = mid;
    else if (row > stop.lastRow) low = mid + 1;
    else return stop;
  }
}
