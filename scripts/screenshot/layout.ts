import {ICONS} from "../../src/theme/icons.ts";
import type {SceneName} from "./scenes.ts";
import type {Terminal} from "./terminal.ts";

export type Capture = Awaited<ReturnType<Terminal["capture"]>>;

const STYLE = `
  * { box-sizing: border-box; margin: 0; }
  body { background: oklch(0.15 0.005 45); }
  main {
    display: grid;
    grid-template-columns: max-content max-content;
    gap: 18px;
    width: max-content;
    padding: 46px 45px 26px;
    color: #faf9f6;
    font: 400 20px/1.25 "Inter Display";
    letter-spacing: -0.014em;
    background:
      radial-gradient(700px 500px at 50% 0, #fc7d5422, transparent),
      linear-gradient(oklch(0.21 0.008 45), oklch(0.15 0.005 45));
  }
  header { grid-column: 1 / -1; margin-bottom: 12px; text-align: center; }
  header p { margin-top: 13px; color: #c9c3bd; font-size: 31px; }
  h1 {
    font-size: 75px;
    font-weight: 800;
    line-height: 1;
    letter-spacing: -0.03em;
    word-spacing: 0.05em;
  }
  h2 {
    font-size: 25px;
    font-weight: 700;
    line-height: 1.15;
    letter-spacing: -0.024em;
  }
  h2 + p { color: #aaa39c; }
  section {
    padding: 21px;
    background: #101010;
    border-radius: 16px;
    box-shadow: 0 0 0 1px #ffffff2b;
  }
  section > p { margin: 2px 0 14px; }
  .window { grid-row: 2 / span 3; padding: 23px; }

  .shot { position: relative; }
  .shot svg { position: absolute; overflow: visible; }
  .panel { position: relative; border-radius: 8px; overflow: hidden; }
  .caption {
    color: #aaa39c;
    font: 600 18px "Inter Display";
    line-height: inherit;
  }
  .copy { display: flex; align-items: center; justify-content: space-between; }
  .copy .shot .caption { position: absolute; left: 12px; }
  .pasted {
    padding: 0 12px;
    background: #1a1816;
    font: 400 20px "Roboto Mono RF";
    letter-spacing: 0;
    font-variant-ligatures: none;
    white-space: pre;
  }
  .themes .shot + .shot { position: absolute; inset: 0; }

  .points {
    grid-column: 1 / -1;
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 16px 18px;
    padding: 14px 21px 0;
  }
  .points div { display: grid; grid-template-columns: 43px 1fr; }
  .points h2 { font-size: 23px; line-height: 1.2; }
  .points p { grid-column: 2; }
  .icon { color: #fc7d54; font: 23px/1.2 "Roboto Mono RF"; }`;

const POINTER = `<path d="M0 0V19.5L4.6 15.4L7.6 22.2L10.8 20.8L7.9 14.2H14Z"
  fill="#fff" stroke="#101010" stroke-width="1.4" stroke-linejoin="round" />`;
const ARROW = `<svg width="30" height="24" fill="none" stroke="#fc7d54"
  stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
  <path d="M2 12H27M18 3L27 12L18 21" />
</svg>`;

const POINTS = [
  ["\uEB73", "Choose what to expand", "From a whole turn to a single call"],
  [ICONS.nerd.open, "Open files and links", "In the apps you already use"],
  ["\uF13D", "Keep your place", "Read freely as new output arrives"],
  ["\uF11C", "Mouse or keyboard", "Browse, fold and copy with either"],
  ["\uF1DA", "Revisit past sessions", "They open in the same view"],
  ["\uF023", "Your session stays untouched", "Only the presentation changes"],
] as const;

function rowOf({screen}: Capture, text: string) {
  const row = screen.findIndex((line) => line.includes(text));
  if (row < 0) throw new Error(`Not on screen: ${text}\n${screen.join("\n")}`);
  return row;
}

/** Shows whole rows of a capture, starting at `first`. */
function shot(capture: Capture, first: number, rows: number, extra = "") {
  const {cell, height, pointer, png, width} = capture;
  const image = `url(data:image/png;base64,${png.toString("base64")})`;
  const style = [
    `width: ${width}px`,
    `height: ${rows * cell.height}px`,
    `background: ${image} 0 ${-first * cell.height}px / ${width}px ${height}px`,
  ];
  const cursor = pointer
    ? `<svg width="24" height="32" viewBox="-1 -1 17 25" style="left: ${(pointer.x + 0.5) * cell.width}px; top: ${(pointer.y - first + 0.55) * cell.height}px">${POINTER}</svg>`
    : "";
  return `<div class="shot" style="${style.join("; ")}">${cursor}${extra}</div>`;
}

function card(title: string, detail: string, body: string) {
  return `<section><h2>${title}</h2><p>${detail}</p>${body}</section>`;
}

/** Lays out the README image around the captured scenes. */
export function layout(captures: Record<SceneName, Capture>, copied: string) {
  const {conversation, copy, dark, jump, light, markdown, tools} = captures;

  const first = rowOf(conversation, "Can we ship") - 1;
  const last = rowOf(conversation, "Click to copy patch");
  const group = rowOf(tools, "Tools ·");
  const themed = rowOf(dark, "Tools ·");

  const {cell} = copy;
  const caption = `<span class="caption" style="line-height: ${cell.height}px">`;
  const lines = copied.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
  const pasted = `<div class="panel pasted" style="width: ${34 * cell.width}px; height: ${7 * cell.height}px; line-height: ${cell.height}px">${caption}Pasted</span>\n${lines}</div>`;
  // The last column holds the scrollbar.
  const onScreen = `<div class="panel" style="width: ${copy.width - cell.width}px">${shot(copy, 0, 7, `${caption}On screen</span>`)}</div>`;

  const split = `clip-path: inset(0 0 0 ${18 * cell.width}px)`;
  const themes = `<div class="panel themes">${shot(dark, themed, 7)}<div class="shot" style="${split}">${shot(light, themed, 7)}</div></div>`;

  return `
    <style>${STYLE}</style>
    <main>
      <header>
        <h1>Pi Presentable</h1>
        <p>Follow the conversation. Inspect the work without losing your place.</p>
      </header>
      <section class="window">${shot(conversation, first, last - first + 1)}</section>
      ${card("Works with your tools", "Built-in, custom and MCP, side by side", shot(tools, group, rowOf(tools, "pnpm test") - group + 1))}
      ${card("Jump to any message", "Preview it from the scrollbar", shot(jump, rowOf(jump, "╭"), 8))}
      ${card("Readable Markdown", "Clear headings and striped tables", shot(markdown, rowOf(markdown, "Smaller files"), 12))}
      ${card("Drag to copy", "Keeps the formatting. Leaves out borders and line numbers", `<div class="copy">${onScreen}${ARROW}${pasted}</div>`)}
      ${card("Follows your theme", "Light, dark or your own", themes)}
      <div class="points">
        ${POINTS.map(([icon, title, detail]) => `<div><span class="icon">${icon}</span><h2>${title}</h2><p>${detail}</p></div>`).join("")}
      </div>
    </main>`;
}
