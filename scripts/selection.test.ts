import assert from "node:assert/strict";
import {test} from "node:test";
import {Container} from "@earendil-works/pi-tui";
import {selectedText, type SelectionFrame} from "../src/messages/selection.js";

const owner = new Container();
const frame: SelectionFrame = {
  top: 10,
  width: 16,
  rows: [
    "● Run make and",
    "  retry",
    "",
    "  │   make",
    "  │   test",
    "",
    "  │ 7 界é",
    "  │ 8 界é!",
    "┌───┬───┐",
    "│ A │ B │",
    "├───┼───┤",
    "│ x │ y │",
    "└───┴───┘",
  ],
  spans: [
    {
      owner,
      at: 0,
      height: 2,
      left: 2,
      kind: "paragraph",
      source: "Run make and retry",
      markdown: "Run `make` and retry",
      inline: [{start: 4, end: 8, raw: "`make`"}],
    },
    {
      owner,
      at: 3,
      height: 2,
      left: 3,
      kind: "code",
      source: "\tmake\n\ttest",
      markdown: "```sh\n\tmake\n\ttest\n```",
    },
    {owner, at: 6, height: 2, left: 4, gutters: [2, 2]},
    {
      owner,
      at: 8,
      height: 5,
      left: 0,
      kind: "table",
      markdown: "| A | B |\n|---|---|\n| x | y |",
    },
  ],
};

for (const [name, first, start, last, end, expected] of [
  ["inline command alone", 10, 6, 10, 10, "`make`"],
  ["prose across a soft wrap", 10, 6, 11, 5, "`make` and ret"],
  ["code with blank padding", 12, 0, 15, 16, "\tmake\n\ttest"],
  [
    "code with prose",
    10,
    0,
    14,
    16,
    "Run `make` and retry\n\n```sh\n\tmake\n\ttest\n```",
  ],
  ["second diff row by cell", 17, 8, 17, 10, "é!"],
  ["table row alone", 21, 0, 21, 16, "x\ty"],
  ["whole table", 18, 0, 22, 16, "| A | B |\n|---|---|\n| x | y |"],
  ["gutter only", 16, 0, 16, 6, ""],
] as const) {
  void test(name, () => {
    const text = selectedText(frame, first, last, (_, row) => ({
      start: row === first ? start : 0,
      end: row === last ? end : frame.width,
    }));
    assert.equal(text, expected);
  });
}
