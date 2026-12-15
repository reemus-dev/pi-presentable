import type {Component} from "@earendil-works/pi-tui";

export type Header = {kind: "work" | "group" | "call"; card: Component};

// Work and groups start open, calls closed. A group's first card also
// identifies a call, so each level needs its own preference.
export class Folds {
  private readonly work = new WeakMap<Component, boolean>();
  private readonly group = new WeakMap<Component, boolean>();
  private readonly call = new WeakMap<Component, boolean>();

  isOpen({kind, card}: Header) {
    return this[kind].get(card) ?? kind !== "call";
  }

  // Decide once when the next request becomes visible. An earlier explicit
  // choice wins, even if the reader made it while this was the latest work.
  settle(card: Component, latest: boolean, inspected: boolean) {
    if (!latest && !this.work.has(card)) this.work.set(card, inspected);
    return this.work.get(card) ?? true;
  }

  reveal({kind, card}: Header) {
    this[kind].set(card, true);
  }

  toggle(header: Header) {
    this[header.kind].set(header.card, !this.isOpen(header));
  }
}
