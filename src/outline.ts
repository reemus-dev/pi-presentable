import {
  type ExtensionUIContext,
  getSelectListTheme,
} from "@earendil-works/pi-coding-agent";
import {
  type Component,
  getKeybindings,
  Input,
  type ScrollView,
  type SelectItem,
  SelectList,
  truncateToWidth,
  type TuiMouseEvent,
} from "@earendil-works/pi-tui";
import {
  destinationLabel,
  destinations,
  type Group,
  openChanges,
} from "./history.js";
import {locate, type navigation} from "./navigation.js";
import type {ActivityState} from "./presentation.js";

export class Picker implements Component {
  readonly capturesViewportInput = true;
  private readonly hint: string;
  private readonly filter = new Input({prompt: "  Filter: "});
  private readonly search?: (query: string) => SelectList;
  private list: SelectList;
  focused = false;

  constructor(
    list: SelectList,
    hint: string,
    search?: (query: string) => SelectList,
  ) {
    this.list = list;
    this.hint = hint;
    this.search = search;
  }

  invalidate() {
    this.list.invalidate();
    this.filter.invalidate();
  }

  handleInput(data: string) {
    const keys = getKeybindings();
    if (
      !this.search ||
      keys.matches(data, "tui.select.cancel") ||
      keys.matches(data, "tui.select.confirm")
    ) {
      this.list.handleInput(data);
      return;
    }
    const before = this.filter.getValue();
    this.filter.handleInput(data);
    const query = this.filter.getValue();
    if (query === before) {
      this.list.handleInput(data);
    } else {
      this.list = this.search(query);
    }
  }

  handleMouse(event: TuiMouseEvent) {
    return this.list.handleMouse(event);
  }

  render(width: number) {
    this.filter.focused = this.focused;
    const rows = this.list.getSelectedItem()
      ? this.list.render(width)
      : [truncateToWidth("  No matching requests or files", width)];
    return rows.concat(
      this.filter.getValue()
        ? this.filter.render(width)
        : truncateToWidth(this.hint, width, "…"),
    );
  }
}

export function outline(
  viewport: ScrollView,
  state: ActivityState,
  nav: ReturnType<typeof navigation>,
) {
  let scroll: (() => void) | undefined;
  return {
    // Both the picker and the previewed folds change Pi's scroll bounds.
    layout() {
      scroll?.();
      scroll = undefined;
    },
    async show(
      ui: ExtensionUIContext,
      groups: Group[],
      requestLabel: (card: Component) => string,
    ) {
      const rows = destinations(groups, requestLabel);
      if (rows.length === 0) {
        ui.notify("No requests yet.");
        return;
      }
      state.discovered = true;
      const {scrollTop, isFollowingEnd} = viewport;
      const {anchor} = nav;
      function restore() {
        if (isFollowingEnd) {
          viewport.scrollToEnd();
          return;
        }
        // The terminal may have reflowed or received output during preview.
        const current = anchor && locate(nav.stops, anchor);
        const shift = anchor && current ? current.row - anchor.row : 0;
        viewport.scrollTo(scrollTop + shift, {disableFollow: true});
      }
      await ui.custom<void>((tui, theme, _keys, done) => {
        const items = rows.map(({label}, index) => ({
          label,
          value: String(index),
        }));
        const height = Math.max(
          3,
          Math.min(9, Math.floor(tui.terminal.rows / 5)),
        );
        let undo: (() => void) | undefined;
        function preview(item: SelectItem) {
          const row = rows[Number(item.value)];
          if (!row) return;
          undo?.();
          undo =
            row.kind === "call" ? openChanges(row, groups, state) : undefined;
          const card =
            row.kind === "message" ? row.request : row.calls[0]?.card;
          scroll = () => {
            if (card) nav.goTo(card, row.kind);
          };
          tui.requestRender();
        }
        function search(query: string) {
          const text = query.trim().toLowerCase();
          const matches = text
            ? items.filter(({label}) => label.toLowerCase().includes(text))
            : items;
          const list = new SelectList(matches, height, getSelectListTheme(), {
            truncatePrimary({item, maxWidth}) {
              const row = rows[Number(item.value)];
              return row ? destinationLabel(row, maxWidth, !!text) : "";
            },
          });
          list.onSelectionChange = preview;
          list.onSelect = () => done();
          list.onCancel = () => {
            undo?.();
            scroll = restore;
            done();
          };
          const first = list.getSelectedItem();
          if (first) preview(first);
          return list;
        }
        return new Picker(
          search(""),
          theme.fg(
            "muted",
            "  Type to filter · ↑↓ preview · Enter stay · Esc back",
          ),
          search,
        );
      });
    },
  };
}
