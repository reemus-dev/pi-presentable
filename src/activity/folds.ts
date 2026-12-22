import type {Component} from "@earendil-works/pi-tui";

export type Header = {
  kind: "work" | "group" | "call" | "images";
  card: Component;
};

/**
 * A group's first card also identifies a call, so each level keeps its own
 * choices.
 */
export class Folds {
  private readonly work = new WeakMap<Component, boolean>();
  private readonly group = new WeakMap<Component, boolean>();
  private readonly foldedByDefault = new WeakSet<Component>();
  private readonly call = new WeakMap<Component, boolean>();
  private readonly images = new WeakMap<Component, boolean>();

  constructor(private readonly groupsExpanded: () => boolean) {}

  isOpen({kind, card}: Header) {
    return (
      this[kind].get(card) ??
      (kind === "work" || (kind === "group" && this.groupsExpanded()))
    );
  }

  openByDefault(card: Component) {
    if (!this.call.has(card)) this.call.set(card, true);
  }

  // Preserve results when a group forms or its default changes, not when
  // the reader inspects a pending call under an already folded heading.
  preserveOpenResults(card: Component, calls: readonly {card: Component}[]) {
    if (this.group.has(card)) return;
    if (this.groupsExpanded()) {
      this.foldedByDefault.delete(card);
      return;
    }
    if (this.foldedByDefault.has(card)) return;

    if (calls.some((call) => this.call.get(call.card))) {
      this.group.set(card, true);
    } else {
      this.foldedByDefault.add(card);
    }
  }

  canFlattenGroup(card: Component) {
    return this.groupsExpanded() && !this.group.has(card);
  }

  reveal({kind, card}: Header) {
    this[kind].set(card, true);
  }

  toggle(header: Header) {
    this[header.kind].set(header.card, !this.isOpen(header));
  }
}
