import assert from "node:assert/strict";
import {test} from "node:test";
import {initTheme} from "@earendil-works/pi-coding-agent";
import {Container} from "@earendil-works/pi-tui";
import {theme} from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";
import {structuredDetail} from "../src/activity/detail.js";
import type {StructuredDetail, Target} from "../src/api.js";
import {
  activity,
  type ActivityLayout,
  ActivityState,
} from "../src/frame/presentation.js";
import {ImagePreviews} from "../src/images/images.js";
import {selectedText} from "../src/messages/selection.js";

initTheme("dark");
const text = "alpha bravo charlie delta echo foxtrot";

function render(detail: StructuredDetail, target: Target = "test") {
  const width = 32;
  const layout: ActivityLayout = {headers: new Map(), spans: []};
  const state = new ActivityState(
    new ImagePreviews(
      () => {},
      () => ({}),
    ),
  );
  const rows = activity(
    [
      {
        kind: "tool",
        label: "Example",
        icon: ">",
        card: new Container(),
        state: "done",
        color: "accent",
        target,
        actions: [],
        detail: structuredDetail(detail, theme, true),
      },
    ],
    state,
    true,
    theme,
    layout,
    // oxlint-disable-next-line unicorn/no-useless-undefined -- focus is required
    undefined,
  ).render(width);
  const frame = {top: 0, width, rows, spans: layout.spans};
  return (first = 2, last = rows.length - 1, start = 0) =>
    selectedText(frame, first, last, (_, i) => ({
      start: i === first ? start : 0,
      end: width,
    }));
}

void test("field drags omit alignment on wraps and preserve real indentation", () => {
  const value = `${text}\n  indented`;
  const drag = render({kind: "fields", rows: [{label: "Answer", value}]});
  assert.equal(drag(2, 4, 11), value);
  assert.equal(drag(), `Answer  ${value}`);
  const long = "\tveryLongIdentifierWithNoSpaces";
  const wrapped = render({
    kind: "fields",
    rows: [{label: "Answer", value: long}],
  });
  assert.equal(wrapped(2, 4, 11), long);
});

void test("field drags include only the displayed label", () => {
  const drag = render({
    kind: "fields",
    rows: [{label: "Long label hidden", value: text}],
  });
  assert.equal(drag(), `Long l...  ${text}`);
});

void test("expanded Bash retains tabs across wraps but not other controls", () => {
  const command = `if true; then\n\techo ${text}\nfi`;
  const drag = render(
    {kind: "text", text: "output"},
    {
      kind: "code",
      language: "bash",
      text: command.replace("echo ", "echo\u0007"),
    },
  );
  assert.equal(drag(2, 5), command);
});

void test("presenter Markdown quote drags join wraps without bars", () => {
  const drag = render({kind: "markdown", text: `> ${text}`});
  assert.equal(drag(), text);
});

void test("presenter Markdown joins blocks without copying hidden comments", () => {
  const source = "**Run** `make`\n\n```sh\n\tmake\n```\n\n> Done";
  const drag = render({
    kind: "markdown",
    text: "<!-- private -->\n\n" + source,
  });
  assert.equal(drag(), source);
});

void test("presenter Markdown code body drags keep only source indentation", () => {
  const code = "echo one\n  echo two";
  const drag = render({kind: "markdown", text: `\`\`\`sh\n${code}\n\`\`\``});
  assert.equal(drag(3, 4), code);
});
