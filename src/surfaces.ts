import {Type} from "typebox";
import {Compile} from "typebox/compile";
import type {Theme} from "@earendil-works/pi-coding-agent";
import {
  backgroundAnsi,
  type Color,
  colorToOkhsl,
  mixColors,
  type OkhslChannels,
  okhslColor,
  rgbColor,
  visibleWidth,
} from "@earendil-works/pi-tui";

/**
 * Fills a line to `width`, restoring the background after syntax resets and
 * inset backgrounds.
 */
export function fill(theme: Theme, line: string, width: number, bg: Color) {
  const start = backgroundAnsi(bg, theme.getColorMode());
  const spaces = " ".repeat(Math.max(0, width - visibleWidth(line)));
  const text = line
    .replaceAll("\u001B[0m", "\u001B[0m" + start)
    .replaceAll("\u001B[49m", start);

  // A wrapped token can still have its own background at the line break.
  return start + text + (spaces ? start + spaces : "") + "\u001B[49m";
}

const Channel = Type.Number({minimum: 0, maximum: 255});
const Report = Compile(
  Type.Object({
    terminal: Type.Object({
      background: Type.Object({r: Channel, g: Channel, b: Channel}),
    }),
  }),
);

function baseColor(theme: Theme) {
  const dark = theme.appearance === "dark";

  // [UNTIL] Pi exposes the terminal background. Until then, read the report Pi
  // used to resolve theme.colors rather than querying the terminal again.
  const report: unknown = theme["resolvedColors"];
  if (Report.Check(report)) {
    const {r, g, b} = report.terminal.background;
    const base = colorToOkhsl(rgbColor(r, g, b));
    // A forced light preview can run in a dark terminal, or vice versa.
    const terminalDark = base.l < 0.5;
    if (terminalDark === dark) return base;
  }

  const {h, s, l} = colorToOkhsl(theme.colors.toolPendingBg);
  return {h, s, l: dark ? l * 0.6 : 1 - (1 - l) * 0.6};
}

function derive(theme: Theme) {
  const base = baseColor(theme);

  // Insets need more separation than the broad message panels. In 256
  // colors, both steps need to clear the coarser gray ramp.
  const truecolor = theme.getColorMode() === "truecolor";
  const direction = theme.appearance === "dark" ? 1 : -1;
  const panel = base.l + direction * (truecolor ? 0.018 : 0.04);
  const inset = panel + direction * (truecolor ? 0.032 : 0.05);

  // A slight tint can snap to a saturated palette entry in 256 colors.
  const tint = (s: number, limit: number) =>
    truecolor ? Math.min(s, limit) : 0;

  function message({h, s}: OkhslChannels, limit: number) {
    const saturation = tint(s, limit);
    return {
      bg: okhslColor(h, saturation, panel),
      codeBg: okhslColor(h, saturation, inset),
    };
  }

  const reply = message(base, 0.03);
  const {userMessageBg, selectedBg} = theme.colors;
  const {h, s} = colorToOkhsl(selectedBg);

  return {
    reply,
    pending: reply,
    progress: {bg: undefined, codeBg: reply.bg},
    user: message(colorToOkhsl(userMessageBg), 0.1),
    expanded: reply.bg,
    headingShades: [0.1, 0.2, 0.3, 0.4].map((amount) =>
      mixColors(theme.colors.mdHeading, theme.colors.muted, amount, "srgb"),
    ),
    headingMarker: mixColors(
      theme.colors.mdHeading,
      theme.colors.muted,
      0.32,
      "srgb",
    ),
    guide: mixColors(
      okhslColor(base.h, base.s, base.l),
      theme.colors.dim,
      0.53,
    ),
    hover: okhslColor(h, tint(s, 0.1), inset),
  };
}

/**
 * Pi replaces the resolved colors on theme changes and terminal reports, so
 * they identify a theme.
 */
const cache = new WeakMap<Theme["colors"], ReturnType<typeof derive>>();

export function surfaces(theme: Theme) {
  const colors = theme.colors;
  const cached = cache.get(colors);
  if (cached) return cached;

  const result = derive(theme);
  cache.set(colors, result);
  return result;
}
