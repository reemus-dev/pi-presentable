import type {Theme} from "@earendil-works/pi-coding-agent";
import {
  compositeTuiLine,
  type ScrollView,
  sliceByColumn,
  type TuiAltScreen,
  type TuiMouseEvent,
} from "@earendil-works/pi-tui";
import type {ImageArea, Strip} from "./images.js";
import type {ActivityState} from "./presentation.js";
import type {Stop} from "./stops.js";
import {fill, surfaces} from "./surfaces.js";

export function actionCount(stop: Stop) {
  const count = stop.buttons?.copies.length ?? 0;
  return (
    stop.images?.strips.reduce((n, strip) => n + strip.tiles.length, count) ??
    count
  );
}

export function imageChoice(stop: Stop, choice: number) {
  const images = stop.images;
  if (!images) return;
  let index = choice - (stop.buttons?.copies.length ?? 0);
  if (index < 0) return;
  for (const strip of images.strips) {
    const tile = strip.tiles[index];
    if (tile)
      return {
        image: tile.source.image,
        offset: images.offset + strip.offset,
        label: `Image ${tile.index + 1} of ${images.count}`,
      };
    index -= strip.tiles.length;
  }
}

// Compose after guides and search, before Pi's overlays and selection. The
// document contains no graphics or controls, so crop this placement to the
// same source rectangle Pi would use for a partially visible image line.
function clip(sequence: string, strip: Strip, hidden: number, rows: number) {
  if (rows === strip.rows) return sequence;
  const {heightPx} = strip.cell;
  return sequence.replace(
    `,r=${strip.rows},`,
    `,y=${hidden * heightPx},h=${rows * heightPx},r=${rows},`,
  );
}

type Hit = {
  stop: Stop;
  x: number;
  y: number;
  width: number;
  height: number;
  action: "toggle" | {tile: Strip["tiles"][number]; strip: Strip};
};

type Point = Pick<TuiMouseEvent, "screenX" | "screenY">;

export function imageControls(
  tui: TuiAltScreen,
  view: ScrollView,
  state: ActivityState,
) {
  const hits: Hit[] = [];
  let top = 0;
  let pointer: Point | undefined;

  function hit(point: Point) {
    if (top !== view.scrollTop || tui.hasOverlay()) return;
    return hits.find(
      ({x, y, width, height}) =>
        point.screenX >= x &&
        point.screenX < x + width &&
        point.screenY >= y &&
        point.screenY < y + height,
    );
  }

  function draw(
    screen: string[],
    width: number,
    theme: Theme,
    stop: Stop,
    area: ImageArea,
    focused: boolean,
  ) {
    const first = stop.row + area.offset - top;
    const {left, expanded, strips} = area;
    const request = stop.kind === "images";
    const bg = request ? surfaces(theme).user.bg : undefined;
    function put(y: number, x: number, text: string, size: number) {
      const line = screen[y];
      if (line === undefined) return;
      const token = bg ? fill(theme, text, size, bg) : text;
      screen[y] = compositeTuiLine(line, token, x, size, width);
    }
    function drawZoom() {
      if (!stop.parent)
        put(first, left - 4, theme.style("❯", {fg: "accent", bold: true}), 1);
      if (!area.resizable) return;
      const [closed, open] =
        strips.length > 0 ? (["⊕", "⊖"] as const) : (["▸", "▾"] as const);
      const zoom: Hit = {
        stop,
        x: left - 3,
        y: first,
        width: 3,
        height: 1,
        action: "toggle",
      };
      hits.push(zoom);
      const hot = pointer && hit(pointer) === zoom;
      put(
        first,
        zoom.x + 1,
        theme.style(expanded ? open : closed, {
          fg: hot || focused ? "accent" : "muted",
          inverse: focused,
        }),
        1,
      );
    }
    if (request && first >= 0) drawZoom();
    for (const strip of strips) {
      const start = first + strip.offset;
      const y = Math.max(0, start);
      const rows = Math.min(start + strip.rows, view.viewportHeight) - y;
      if (rows <= 0) continue;
      const placement = state.previews.placement(strip);
      if (!placement) {
        const text = placement === null ? "Image".slice(0, strip.columns) : "…";
        put(y, left, theme.fg("dim", text), text.length);
        continue;
      }
      const more = area.count - strip.tiles.length;
      if (!expanded && more > 0 && start >= 0) {
        const count = `+${more}`;
        const x = left + strip.columns + 1;
        put(y, x, theme.fg("accent", count), count.length);
        hits.push({
          stop,
          x,
          y,
          width: count.length,
          height: 1,
          action: "toggle",
        });
      }
      // Never run a bitmap through visibleWidth. Pi caches the entire
      // measured string for lines containing non-ASCII controls like ⊕.
      const line = screen[y] ?? "";
      screen[y] =
        sliceByColumn(line, 0, left) +
        clip(placement, strip, y - start, rows) +
        sliceByColumn(line, left, width - left);
      for (const tile of strip.tiles) {
        const height = Math.min(rows, start + tile.rows - y);
        if (height > 0)
          hits.push({
            stop,
            x: left + tile.left,
            y,
            width: tile.columns,
            height,
            action: {tile, strip},
          });
      }
    }
  }

  return {
    paint(
      screen: string[],
      width: number,
      theme: Theme,
      stops: Stop[],
      focus?: Stop,
    ) {
      state.previews.beginPaint();
      hits.length = 0;
      top = view.scrollTop;
      for (const stop of stops) {
        if (stop.row >= top + view.viewportHeight) break;
        if (stop.images && stop.lastRow >= top)
          draw(screen, width, theme, stop, stop.images, focus === stop);
      }
    },
    clear() {
      const changed = !!pointer;
      pointer = undefined;
      return changed;
    },
    imageAt(point: Point) {
      const target = hit(point);
      if (!target || target.action === "toggle") return;
      const {tile, strip} = target.action;
      const before = target.stop.images;
      return {
        action: {image: tile.source.image},
        matches({images}: Stop) {
          // The strip key identifies the ordered sources and their fitted sizes.
          return (
            !!images &&
            images.left === before?.left &&
            images.offset === before.offset &&
            images.expanded === before.expanded &&
            images.strips.some(
              (next) => next.offset === strip.offset && next.key === strip.key,
            )
          );
        },
      };
    },
    mouse(event: TuiMouseEvent, all: boolean) {
      const target = hit(event);
      if (event.type === "move") {
        if (target !== (pointer && hit(pointer))) tui["requestViewRender"]();
        pointer = target && event;
        if (target) return {handled: true, render: false};
      }
      if (!target || event.type !== "click" || event.button !== "left") return;
      const {action, stop} = target;
      if (action === "toggle" && !all && stop.kind !== "message") {
        state.toggle(stop);
        return {handled: true, render: true};
      }
    },
    hint() {
      const target = pointer && hit(pointer);
      if (!target) return;
      const {stop, action} = target;
      if (action === "toggle")
        return stop.images?.expanded ? " Collapse images" : " Expand images";
      return ` Image ${action.tile.index + 1} of ${stop.images?.count}`;
    },
  };
}
