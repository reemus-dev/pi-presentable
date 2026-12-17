import type {Component} from "@earendil-works/pi-tui";

export type Header = {
  kind: "work" | "group" | "call" | "images";
  card: Component;
};

// Work and groups start open, calls closed. A group's first card also
// identifies a call, so each level needs its own preference.
export class Folds {
  private readonly work = new WeakMap<Component, boolean>();
  private readonly group = new WeakMap<Component, boolean>();
  private readonly call = new WeakMap<Component, boolean>();
  private readonly images = new WeakMap<Component, boolean>();

  isOpen({kind, card}: Header) {
    return this[kind].get(card) ?? (kind === "work" || kind === "group");
  }

  openByDefault(card: Component) {
    if (!this.call.has(card)) this.call.set(card, true);
  }

  hasGroupChoice(card: Component) {
    return this.group.has(card);
  }

  reveal({kind, card}: Header) {
    this[kind].set(card, true);
  }

  toggle(header: Header) {
    this[header.kind].set(header.card, !this.isOpen(header));
  }
}
