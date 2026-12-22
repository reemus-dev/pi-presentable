import assert from "node:assert/strict";
import {test} from "node:test";
import {
  CompactionSummaryMessageComponent,
  createWriteTool,
  getMarkdownTheme,
  initTheme,
} from "@earendil-works/pi-coding-agent";
import {
  Container,
  getCapabilities,
  Markdown,
  ProcessTerminal,
  setCapabilities,
  TuiAltScreen,
} from "@earendil-works/pi-tui";
import {theme} from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";
import {timelineEvent} from "../src/activity/events.js";
import {
  markdownAction,
  message,
  type MessageLayout,
} from "../src/messages/messages.js";
import {identifyPaths, resolveToolPath} from "../src/pi/paths.js";
import {ICONS} from "../src/theme/icons.js";

initTheme("dark");
setCapabilities({...getCapabilities(), hyperlinks: true});

// Pi's interactive mode adds a resolver like this to its Markdown theme.
const markdownTheme = {
  ...getMarkdownTheme(),
  resolveLink: (href: string) =>
    href === "src/a.ts:12" ? "file:///demo/src/a.ts" : undefined,
};
const LINKS = "Read [the file](src/a.ts:12), not [this one](src/gone.ts).";

void test("file actions resolve a path like Pi's tools", async () => {
  identifyPaths(new TuiAltScreen(new ProcessTerminal()));

  for (const path of ["@types/a.ts", "@src/b.ts", "wide\u3000space.md"]) {
    let destination = "";
    const write = createWriteTool("/demo", {
      operations: {
        mkdir: () => Promise.resolve(),
        writeFile(file) {
          destination = file;
          return Promise.resolve();
        },
      },
    });
    await write.execute("", {path, content: ""});
    assert.equal(resolveToolPath(path, "/demo"), destination);
  }
});

void test("a custom link resolver can't expose a hidden URL to copying", (t) => {
  const custom = {
    ...getMarkdownTheme(),
    resolveLink: () => "https://public.test",
  };
  const markdown = new Markdown("[docs](https://private.test)", 0, 0, custom);
  const rows = markdown.render(80);
  if (rows.join("").includes("private")) {
    t.skip("Pi 1.10 doesn't resolve links");
    return;
  }
  assert.equal(markdownAction(markdown, rows, 80), undefined);
});

void test("a resolved file link copies its original target", (t) => {
  const markdown = new Markdown(LINKS, 0, 0, markdownTheme);
  if (!markdown.render(100).join("").includes("file:///demo/src/a.ts")) {
    t.skip("Pi 1.10 doesn't resolve links");
    return;
  }

  const meta: MessageLayout = {local: [], spans: []};
  message(
    {
      owner: new Container(),
      cwd: "/demo",
      part: 0,
      markdown,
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
    100,
  ).render(120);

  const urls = meta.local.filter((action) => action.kind === "url");
  assert.deepEqual(
    urls.map((action) => action.text),
    ["src/a.ts:12"],
  );
});

void test("a compaction summary with file links keeps its Markdown copy", () => {
  const summary = new CompactionSummaryMessageComponent(
    {
      role: "compactionSummary",
      summary: LINKS,
      tokensBefore: 1,
      timestamp: 0,
    },
    markdownTheme,
  );
  const event = timelineEvent(summary, "/demo");
  assert.ok(event && "detail" in event);
  const detail = event.detail?.(80, new WeakSet());
  assert.equal(detail?.action?.text, LINKS);
});
