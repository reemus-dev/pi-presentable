import {stripVTControlCharacters} from "node:util";
import {
  replaceControlCharacters,
  stripTerminalSequences,
  visibleWidth,
} from "@earendil-works/pi-tui";
import type {ContentBlock} from "../api.js";
import {ICONS, type Icons} from "../theme/icons.js";

// ─── Copy actions ───

export type CopyAction = {
  label: string;
  kind?: "command" | "script" | "url";
  text: string;
  /** Content row relative to the inspection stop. */
  offset?: number;
  /** Exclusive right edge of the rendered Markdown block. */
  end?: number;
  paddingAbove?: boolean;
};

export type ButtonArea = {
  copies: CopyAction[];
  openPath?: string;
  message?: CopyAction;
  headerEnd?: number;
};

export function outputText(output: string) {
  return stripVTControlCharacters(stripTerminalSequences(output)).replaceAll(
    /(?![\t\n])\p{Cc}|[\uFFF9-\uFFFB]/gu,
    "",
  );
}

export function resultText(content: readonly ContentBlock[]) {
  return content
    .filter((block) => block.type === "text")
    .map((block) => outputText(block.text ?? ""))
    .join("\n");
}

/**
 * Removes ordinary colors and emphasis.
 *
 * It returns nothing when other control sequences remain, because stripping
 * those could expose concealed text.
 */
export function plain(text: string) {
  const value = text.replaceAll(
    // oxlint-disable-next-line no-control-regex -- only foreground, emphasis and resets
    /\u001B\[(?:0|1|2|3|4|22|22;39|23|24|3\d|9\d|38;5;\d+|38;2;\d+;\d+;\d+)m/gu,
    "",
  );
  return replaceControlCharacters(value) === value ? value : undefined;
}

/** Remove only hyperlink anchors, keeping their visible labels. */
export function withoutLinks(text: string) {
  // oxlint-disable-next-line no-control-regex -- OSC 8 hyperlink targets
  return text.replaceAll(/\u001B\]8;[^\u001B\u0007]*(?:\u0007|\u001B\\)/gu, "");
}

export function bodyText(rows: readonly string[]): CopyAction | undefined {
  const lines = [];
  for (const row of rows) {
    const line = plain(withoutLinks(row));
    if (line === undefined) return;
    lines.push(line.trimEnd());
  }

  const text = lines.join("\n").trimEnd();
  if (text) return {label: "displayed text", text};
}

// ─── Buttons ───

export type Action = CopyAction | {kind: "open"; text: string};

export function button({kind}: Action, icons: Icons) {
  return ` ${icons[kind && kind !== "url" ? kind : "copy"]} `;
}

export function buttonWidth(actions: CopyAction[], openPath?: string) {
  // Reserve the larger style so switching icons never reflows a cached header.
  const width = actions.reduce(
    (size, action) =>
      size +
      Math.max(
        visibleWidth(button(action, ICONS.unicode)),
        visibleWidth(button(action, ICONS.nerd)),
      ),
    openPath ? 3 : 0,
  );
  return width ? width + 1 : 0;
}

export function callButtons(
  copies: CopyAction[],
  end: number,
  openPath?: string,
) {
  if (copies.length > 0 || openPath) return {copies, headerEnd: end, openPath};
}
