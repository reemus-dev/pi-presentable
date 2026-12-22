import assert from "node:assert/strict";
import {test} from "node:test";
import {getMarkdownTheme, initTheme} from "@earendil-works/pi-coding-agent";
import {
  Container,
  Markdown,
  stripTerminalSequences,
} from "@earendil-works/pi-tui";
import {theme} from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";
import {message, type MessageLayout} from "../src/messages/messages.js";
import {selectedText, type SelectionFrame} from "../src/messages/selection.js";
import {ICONS} from "../src/theme/icons.js";

initTheme("dark");
const owner = new Container();

function render(source: string, width: number, style = getMarkdownTheme()) {
  const meta: MessageLayout = {local: [], spans: []};
  const rows = message(
    {
      owner,
      part: 0,
      markdown: new Markdown(source, 0, 0, style),
      role: "reply",
      padding: 0,
      streaming: false,
      first: true,
      last: true,
    },
    theme,
    false,
    meta,
    ICONS.unicode,
    "full",
  ).render(width);
  const frame: SelectionFrame = {top: 10, width, rows, spans: []};
  for (const span of meta.spans) frame.spans.push({...span, owner});
  return frame;
}

function drag(
  frame: SelectionFrame,
  first = 0,
  last = frame.rows.length - 1,
  start = 0,
  end = frame.width,
) {
  return selectedText(frame, frame.top + first, frame.top + last, (_, row) => ({
    start: row === frame.top + first ? start : 0,
    end: row === frame.top + last ? end : frame.width,
  }));
}

void test("inline code alone and across a prose wrap", () => {
  const frame = render("Run `make` and retry", 16);
  assert.equal(drag(frame, 1, 1, 6, 10), "`make`");
  assert.equal(drag(frame, 1, 1, 7, 10), "ake");
  assert.equal(drag(frame, 1, 2, 6, 5), "`make` and ret");
});

void test("shaded padding is neither selected content nor an extra line between blocks", () => {
  const source = "Run `make` and retry\n\n```sh\n\tmake\n\ttest\n```\n\nDone.";
  const frame = render(source, 16);
  assert.equal(drag(frame, 1, 9, 2, 7), source);
  assert.equal(drag(frame, 4, 7), "\tmake\n\ttest");
  assert.equal(drag(frame, 4, 4), "");
  assert.equal(drag(frame, 1, 5, 2, 8), "Run `make` and retry\n\n\tma");
});

void test("code keeps indentation, real blank lines and long identifiers across widths", () => {
  const body =
    "  one\n\n\tveryLongIdentifierWithNoSpacesThatWrapsInANarrowPane()\n  two";
  const fenced = "```js\n" + body + "\n```";
  const mixed = "Example\n\n" + fenced + "\n\n```sh\nexit\n```";
  for (const width of [16, 46, 90]) {
    assert.equal(drag(render(fenced, width)), body);
    assert.equal(drag(render(mixed, width)), mixed);
  }
});

void test("an indent or a wrap after an exact-width prefix can occupy its own row", () => {
  const word = "veryLongIdentifierWithNoSpacesThatWrapsInANarrowPane()";
  const indented = render("```js\n\t" + word + "\n```", 16);
  assert.equal(drag(indented, 2, 3, 3, 8), "\tveryL");
  const line = "  const a = " + word;
  assert.equal(drag(render("```js\n" + line + "\n```", 17)), line);
});

void test("a changed code renderer cannot put redacted source back in a drag", () => {
  const frame = render("Run\n\n```sh\nsecret\n```", 46, {
    ...getMarkdownTheme(),
    highlightCode: () => ["visible"],
  });
  assert.equal(drag(frame), "Run\n\nvisible");
});

void test("nested code uses the container's gutter, not its fence or quote bars", () => {
  for (const source of [
    "> ```sh\n> echo one\n>   echo two\n> ```",
    "- ```sh\n  echo one\n    echo two\n  ```",
  ]) {
    assert.equal(drag(render(source, 46), 2, 3), "echo one\n  echo two");
  }
});

void test("diff drags use terminal cells and exclude the gutter", () => {
  const frame: SelectionFrame = {
    top: 16,
    width: 16,
    rows: ["  │ 7 界é", "  │ 8 界é!"],
    spans: [{owner, at: 0, height: 2, left: 4, gutters: [2, 2]}],
  };
  assert.equal(drag(frame, 1, 1, 8, 10), "é!");
  assert.equal(drag(frame, 0, 0, 0, 6), "");
});

void test("table rows keep empty cells, literal bars and inline code, not visual wraps", () => {
  const source = [
    "| A | B |",
    "|---|---|",
    "| alpha beta gamma | one two three |",
    "| | 界│bar |",
    "| `longIdentifier` | |",
  ].join("\n");
  for (const width of [22, 46]) {
    const frame = render(source, width);
    const first = frame.rows.findIndex((row) =>
      stripTerminalSequences(row).includes("alpha"),
    );
    assert.ok(first > 0);
    assert.equal(
      drag(frame, first),
      "alpha beta gamma\tone two three\n\t界│bar\n`longIdentifier`\t",
    );
    assert.equal(drag(frame), source);
  }
});

void test("a partial table drag never includes unselected cell text", () => {
  const frame = render("| A | B |\n|---|---|\n| x | y |", 16);
  assert.equal(drag(frame, 4, 4), "x\ty");
  assert.equal(drag(frame, 4, 4, 4, 5), "x");
  assert.equal(drag(frame, 3, 3), "");
  const emptyLast = render("| A | B |\n|---|---|\n| x | y |\n| | |", 16);
  assert.equal(drag(emptyLast, 2, 4), "A\tB\nx\ty");
});
