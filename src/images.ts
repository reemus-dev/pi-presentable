import type {ImageContent} from "@earendil-works/pi-ai";
import type {Theme} from "@earendil-works/pi-coding-agent";
import {
  allocateImageId,
  type CellDimensions,
  getCapabilities,
  getCellDimensions,
  getImageDimensions,
  type ImageDimensions,
  imageFallback,
  renderImage,
  truncateToWidth,
} from "@earendil-works/pi-tui";
import {imageOrientation} from "./image-orientation.js";
import {ThumbnailWorker} from "./thumbnails.js";

const COMPACT_ROWS = 3;
const EXPANDED_ROWS = 8;
const MAX_SOURCE_PIXELS = 12_000_000;
const MAX_SOURCE_BASE64 = 16 * 1024 * 1024;
const MAX_STRIP_BASE64 = 24 * 1024 * 1024;
const MAX_CANVAS_PIXELS = 1_000_000;
const MAX_CACHE_BYTES = 16 * 1024 * 1024;
const MAX_CACHED_STRIPS = 128;

export type ImageSettings = {showImages?: boolean; imageWidthCells?: number};

type Source = {
  id: number;
  image: ImageContent;
  orientation: number;
  dimensions?: ImageDimensions;
  failed?: "strip" | "image";
};

type Tile = {
  source: Source;
  index: number;
  left: number;
  columns: number;
  rows: number;
  width: number;
  height: number;
};

export type Strip = {
  key: string;
  offset: number;
  cell: CellDimensions;
  columns: number;
  rows: number;
  tiles: Tile[];
};

export type ImageArea = {
  left: number;
  offset: number;
  count: number;
  expanded: boolean;
  resizable: boolean;
  strips: Strip[];
  rows: string[];
};

// ─── Packing ───

function fit(
  source: Source,
  index: number,
  cell: CellDimensions,
  columns: number,
  rows: number,
) {
  const size = source.dimensions;
  if (
    !size ||
    !size.widthPx ||
    !size.heightPx ||
    size.widthPx * size.heightPx > MAX_SOURCE_PIXELS
  ) {
    return;
  }

  const scale = Math.min(
    1,
    (columns * cell.widthPx) / size.widthPx,
    (rows * cell.heightPx) / size.heightPx,
  );
  const width = Math.max(1, Math.round(size.widthPx * scale));
  const height = Math.max(1, Math.round(size.heightPx * scale));

  return {
    source,
    index,
    left: 0,
    width,
    height,
    columns: Math.ceil(width / cell.widthPx),
    rows: Math.ceil(height / cell.heightPx),
  };
}

/**
 * Fits whole pictures into one strip at their own size.
 *
 * In a compact strip, only the first picture may shrink further to leave room
 * for the count.
 */
function pack(
  sources: Source[],
  start: number,
  room: number,
  limit: number,
  expanded: boolean,
) {
  const cell = getCellDimensions();
  const tiles: Tile[] = [];
  let columns = 0;
  let rows = 0;
  let bytes = 0;

  for (let index = start; index < sources.length; index++) {
    const source = sources[index];
    if (
      !source ||
      source.failed === "image" ||
      (source.failed && tiles.length > 0)
    ) {
      break;
    }

    const left = columns + Number(columns > 0);
    const more = sources.length - index - 1;
    const reserve = !expanded && more > 0 ? String(more).length + 2 : 0;
    const max = Math.min(limit, left ? room : room - reserve);
    if (max < 1) break;

    const tile = fit(
      source,
      index,
      cell,
      max,
      expanded ? EXPANDED_ROWS : COMPACT_ROWS,
    );
    if (!tile) break;

    const nextColumns = left + tile.columns;
    const nextRows = Math.max(rows, tile.rows);
    bytes += source.image.data.length;
    if (
      nextColumns + reserve > room ||
      bytes > MAX_STRIP_BASE64 ||
      nextColumns * cell.widthPx * nextRows * cell.heightPx > MAX_CANVAS_PIXELS
    ) {
      break;
    }

    tile.left = left;
    tiles.push(tile);
    columns = nextColumns;
    rows = nextRows;
    if (source.failed) break;
  }

  if (tiles.length === 0) return;
  const key = [
    cell.widthPx,
    cell.heightPx,
    ...tiles.flatMap((t) => [t.source.id, t.width, t.height]),
  ].join(":");
  return {key, cell, columns, rows, tiles};
}

function description({image, dimensions}: Source) {
  const mime = /^image\/[a-z0-9.+-]+$/iu.test(image.mimeType)
    ? image.mimeType
    : "image/unknown";
  return imageFallback(mime, dimensions);
}

// ─── Previews ───

/**
 * Reserves cells for images in the document and draws the ones in the viewport.
 *
 * An expanded history or a search therefore doesn't queue every image in the
 * session.
 */
export class ImagePreviews {
  private readonly sources = new WeakMap<ImageContent, Source>();
  private serial = 0;
  private readonly worker = new ThumbnailWorker();
  private readonly cache = new Map<string, string>();
  private bytes = 0;
  private readonly visible = new Set<string>();
  private reserved = 0;
  private readonly pending = new Map<string, Strip>();
  private busy = false;
  private disposed = false;
  private settings?: ImageSettings;

  private readonly redraw: (reflow: boolean) => void;
  private readonly readSettings: () => ImageSettings | undefined;

  constructor(
    redraw: (reflow: boolean) => void,
    readSettings: () => ImageSettings | undefined,
  ) {
    this.redraw = redraw;
    this.readSettings = readSettings;
  }

  beginFrame() {
    // pi.getSettings() clones the entire settings tree, so read it at most once
    // per frame, and only on frames that lay out a preview.
    this.settings = undefined;
  }

  private source(image: ImageContent): Source {
    const previous = this.sources.get(image);
    if (
      previous &&
      previous.image.data === image.data &&
      previous.image.mimeType === image.mimeType
    ) {
      return previous;
    }

    // Pi's dimension helpers decode their whole argument, so pass only the
    // header. A recorded attachment can be large.
    const header = image.data.slice(
      0,
      image.mimeType === "image/jpeg" ? 128 * 1024 : 64,
    );

    const original = getImageDimensions(header, image.mimeType) ?? undefined;
    const orientation = original ? imageOrientation(image) : 1;
    const dimensions =
      original && orientation >= 5
        ? {widthPx: original.heightPx, heightPx: original.widthPx}
        : original;

    const source: Source = {
      id: ++this.serial,
      image: {...image},
      dimensions,
      orientation,
    };

    if (image.data.length > MAX_SOURCE_BASE64) source.failed = "image";
    this.sources.set(image, source);
    return source;
  }

  private widthLimit(settings?: ImageSettings) {
    this.settings ??= this.readSettings() ?? {};
    if (
      this.settings.showImages === false ||
      settings?.showImages === false ||
      getCapabilities().images !== "kitty"
    ) {
      return 0;
    }

    return Math.max(
      1,
      Math.floor(
        settings?.imageWidthCells ?? this.settings.imageWidthCells ?? 60,
      ),
    );
  }

  layout(
    images: readonly ImageContent[],
    left: number,
    room: number,
    offset: number,
    expanded: boolean,
    theme: Theme,
    settings?: ImageSettings,
  ): ImageArea {
    const sources = images.map((image) => this.source(image));
    const count = sources.length;

    const area: ImageArea = {
      left,
      offset,
      count,
      expanded,
      resizable: true,
      strips: [],
      rows: [],
    };

    const limit = this.widthLimit(settings);
    for (let i = 0; i < count;) {
      const strip =
        limit > 0 ? pack(sources, i, room, limit, expanded) : undefined;
      if (strip) {
        area.strips.push({...strip, offset: area.rows.length});
        for (let y = 0; y < strip.rows; y++) area.rows.push("");
        i += strip.tiles.length;
      } else {
        const source = sources[i];
        if (!source) break;
        const text = expanded
          ? `${i + 1}. ${description(source)}`
          : `${count} ${count === 1 ? "image" : "images"}`;
        area.rows.push(theme.fg("muted", truncateToWidth(text, room, "…")));
        i++;
      }
      if (!expanded) break;
    }

    const first = area.strips[0];
    if (first?.tiles.length === count) {
      area.resizable = first.tiles.some((tile) => {
        const other = fit(
          tile.source,
          tile.index,
          first.cell,
          Math.min(room, limit),
          expanded ? COMPACT_ROWS : EXPANDED_ROWS,
        );
        return other?.width !== tile.width || other.height !== tile.height;
      });
    }

    return area;
  }

  beginPaint() {
    this.pending.clear();
    this.visible.clear();
    this.reserved = 0;
  }

  /**
   * Returns the graphic, `null` when the strip is over budget, or nothing while
   * the graphic is still pending.
   */
  placement(strip: Strip) {
    // Strips are admitted in screen order, budgeting for uncompressed RGBA plus
    // base64 and framing. A visible strip keeps its place, so a later one can't
    // evict it.
    if (!this.visible.has(strip.key)) {
      const pixels =
        strip.columns * strip.cell.widthPx * strip.rows * strip.cell.heightPx;
      const cost = 1024 + 6 * pixels;
      if (
        this.visible.size >= MAX_CACHED_STRIPS ||
        this.reserved + cost > MAX_CACHE_BYTES
      ) {
        return null;
      }
      this.visible.add(strip.key);
      this.reserved += cost;
    }

    const cached = this.cache.get(strip.key);
    if (cached) {
      this.cache.delete(strip.key);
      this.cache.set(strip.key, cached);
      return cached;
    }

    this.pending.set(strip.key, strip);
    if (!this.busy) void this.process();
  }

  private async process() {
    this.busy = true;
    while (this.pending.size > 0) {
      const strip = this.pending.values().next().value;
      if (!strip) break;

      const {cell, tiles, key, columns, rows} = strip;
      const widthPx = columns * cell.widthPx;
      const heightPx = rows * cell.heightPx;

      const data = await this.worker.compose(
        widthPx,
        heightPx,
        tiles.map((tile) => ({
          data: tile.source.image.data,
          orientation: tile.source.orientation,
          x:
            tile.left * cell.widthPx +
            Math.floor((tile.columns * cell.widthPx - tile.width) / 2),
          width: tile.width,
          height: tile.height,
        })),
      );

      if (this.disposed) return;
      if (!this.pending.delete(key)) continue;
      if (
        getCapabilities().images !== "kitty" ||
        getCellDimensions().widthPx !== cell.widthPx ||
        getCellDimensions().heightPx !== cell.heightPx
      ) {
        continue;
      }

      const graphic = data
        ? renderImage(
            data,
            {widthPx, heightPx},
            {
              maxWidthCells: columns,
              maxHeightCells: rows,
              imageId: allocateImageId(),
              moveCursor: false,
            },
          )
        : undefined;

      if (graphic) {
        this.cache.set(key, graphic.sequence);
        this.bytes += graphic.sequence.length;

        for (const [old, sequence] of this.cache) {
          if (
            this.bytes <= MAX_CACHE_BYTES &&
            this.cache.size <= MAX_CACHED_STRIPS
          ) {
            break;
          }
          if (this.visible.has(old)) continue;
          this.cache.delete(old);
          this.bytes -= sequence.length;
        }
      } else {
        // A failure belongs to the source, so a resize doesn't retry it. A
        // failed strip is retried as separate images before falling back to
        // text.
        for (const {source} of tiles) {
          source.failed = tiles.length > 1 ? "strip" : "image";
        }
      }

      this.redraw(!graphic);
    }

    this.busy = false;
  }

  dispose() {
    this.disposed = true;
    this.cache.clear();
    this.beginPaint();
    this.worker.dispose();
  }
}
