import assert from "node:assert/strict";
import {test, type TestContext} from "node:test";
import {Type} from "typebox";
import {Value} from "typebox/value";
import {
  fauxAssistantMessage,
  fauxText,
  fauxToolCall,
  type ToolCall,
} from "@earendil-works/pi-ai";
import {
  AssistantMessageComponent,
  createReadToolDefinition,
  CustomMessageComponent,
  DynamicBorder,
  initTheme,
  SessionManager,
  SkillInvocationMessageComponent,
  ToolExecutionComponent,
  type ToolRenderers,
  UserMessageComponent,
  VERSION,
} from "@earendil-works/pi-coding-agent";
import {
  Container,
  ProcessTerminal,
  Spacer,
  stripTerminalSequences,
  Text,
  TuiAltScreen,
} from "@earendil-works/pi-tui";
import {createChatViewport} from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/chat-viewport.js";
import {theme} from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";
import {createRegistry} from "../src/activity/registry.js";
import type {Presentable} from "../src/api.js";
import {imageRecords} from "../src/images/records.js";
import {builtin} from "../src/presenters/builtin.js";
import {mount} from "../src/transcript.js";

function fullscreen(t: TestContext, install?: (api: Presentable) => void) {
  initTheme("dark");
  const terminal = new ProcessTerminal();
  t.mock.method(terminal, "hideCursor", () => {});
  const tui = new TuiAltScreen(terminal);
  t.mock.method(tui, "requestRender", () => {});
  const chat = new Container();
  const document = new Container();
  document.addChild(new Container());
  document.addChild(new Container());
  document.addChild(chat);
  const components = {
    document,
    pendingMessages: new Container(),
    status: new Container(),
    widgetsAbove: new Container(),
    editor: new Container(),
    widgetsBelow: new Container(),
    footer: new Container(),
  };
  const viewport = createChatViewport(components);
  for (const child of Object.values(components)) tui.addChild(child);
  tui.setLayoutRoot(viewport.root);

  let expanded = false;
  const failed = t.mock.fn();
  const {request} = imageRecords(SessionManager.inMemory("."));
  const view = mount({
    tui,
    theme,
    cwd: ".",
    requestImages: request,
    getSettings: () => ({}),
    registry: createRegistry((register) => {
      register("presentable/builtin", builtin);
      if (install) register("test", install);
    }, failed),
    builtins: () => new Set(["read"]),
    ui: {
      getToolsExpanded: () => expanded,
      setToolsExpanded(value) {
        expanded = value;
      },
    },
    failed,
    conflict: failed,
  });
  assert.ok(view, "fullscreen document and scroll view");
  t.after(async () => {
    view.restore();
    // Projection failures and presenter warnings arrive by microtask.
    await Promise.resolve();
    assert.deepEqual(failed.mock.calls, [], "unexpected fallback or warning");
  });

  function addCalls(
    calls: ToolCall[],
    renderers?: ConstructorParameters<typeof ToolExecutionComponent>[4],
  ) {
    chat.addChild(
      new AssistantMessageComponent(
        fauxAssistantMessage(calls, {stopReason: "toolUse"}),
      ),
    );
    return calls.map((call) => {
      const card = new ToolExecutionComponent(
        call.name,
        call.id,
        call.arguments,
        undefined,
        renderers,
        tui,
        ".",
      );
      chat.addChild(card);
      return card;
    });
  }

  function render(expandAll = false) {
    expanded = expandAll;
    return document.render(80).map(stripTerminalSequences).join("\n");
  }

  function search(query: string) {
    // Send Ctrl+Shift+F to Pi's viewport, then type into its search overlay.
    const key: unknown = tui["handleViewportInput"];
    assert.ok(Value.Check(Type.Function([Type.String()], Type.Unknown()), key));
    key.call(tui, "\u001B[102;6u");
    const input = tui.getFocusedComponent();
    assert.ok(
      typeof input?.handleInput === "function",
      "Pi search field has focus",
    );
    input.handleInput(query);
    return () => key.call(tui, "\u001B");
  }

  return {chat, tui, addCalls, render, search};
}

void test(`Pi ${VERSION}: fullscreen transcript contract`, (t) => {
  const {chat, tui, addCalls, render} = fullscreen(t);
  const calls = ["one.ts", "two.ts"].map((path) =>
    fauxToolCall("read", {path}),
  );
  chat.addChild(new UserMessageComponent("Compare files"));
  for (const card of addCalls(calls, createReadToolDefinition("."))) {
    card.updateResult({content: [fauxText("file contents")], isError: false});
  }
  chat.addChild(
    new AssistantMessageComponent(fauxAssistantMessage("Both match")),
  );

  const skill = new SkillInvocationMessageComponent({
    name: "review",
    location: "/demo/review/SKILL.md",
    content: "Check **both** files.",
    userMessage: undefined,
  });
  chat.addChild(skill);

  assert.ok(
    Object.hasOwn(tui, "compositeScrollToEndIndicator"),
    "viewport decoration hook",
  );
  assert.ok(Object.hasOwn(tui, "getActiveSelectionText"), "selection hook");
  const text = render();
  assert.match(text, /❯ +▸ \[skill\] \/review/u);
  skill.setExpanded(true);
  assert.match(render(), /❯ +▾ \[skill\] \/review.*Check both files\./su);
  assert.match(text, /❯ +Compare files/u, "user and parsed Markdown");
  assert.match(
    text,
    /2 calls.*one\.ts.*two\.ts/su,
    "ordered assistant calls and tool results",
  );
  assert.match(text, /● +Both match/u, "assistant and parsed Markdown");
});

void test("native notices split tool groups without losing the surrounding calls", (t) => {
  const {chat, addCalls, render} = fullscreen(t);
  const calls = ["one.ts", "two.ts", "three.ts", "four.ts"].map((path) =>
    fauxToolCall("read", {path}),
  );
  for (const card of addCalls(calls, createReadToolDefinition("."))) {
    card.updateResult({content: [fauxText("file contents")], isError: false});
  }

  // Pi can append notices after the assistant starts, before or between cards.
  chat.children.splice(
    3,
    0,
    new Text('Extension "example" error: failed', 1, 0),
  );
  chat.children.splice(
    1,
    0,
    new Spacer(1),
    new DynamicBorder(),
    new Text("Package Updates Available", 1, 0),
    new DynamicBorder(),
  );

  assert.deepEqual(
    render().match(
      /Package Updates Available|\d+ calls|\w+\.ts|Extension "example" error: failed/gu,
    ),
    [
      "Package Updates Available",
      "2 calls",
      "one.ts",
      "two.ts",
      'Extension "example" error: failed',
      "2 calls",
      "three.ts",
      "four.ts",
    ],
  );
});

void test("search expands only native bodies it needs and releases them on close", (t) => {
  const {chat, addCalls, render, search} = fullscreen(t, (api) => {
    api.presentTool("build", () => ({
      label: "Build",
      target: "client",
      detail: {kind: "native-result"},
    }));
    api.presentMessage("report", () => ({
      detail: {kind: "text", text: "structured report"},
    }));
  });
  let resultExpanded = false;
  const renderers: ToolRenderers = {
    renderResult(_, {expanded}) {
      resultExpanded = expanded;
      return new Text(expanded ? "full output" : "preview", 0, 0);
    },
  };
  const [card] = addCalls([fauxToolCall("build", {})], renderers);
  assert.ok(card);
  card.updateResult({content: [fauxText("output")], isError: false});
  let noticeExpanded = false;
  chat.addChild(
    new CustomMessageComponent(
      {
        role: "custom",
        customType: "report",
        content: "report",
        display: true,
        timestamp: 0,
      },
      (_, {expanded}) => {
        noticeExpanded ||= expanded;
        return new Text("Report: client", 0, 0);
      },
    ),
  );

  assert.doesNotMatch(render(), /full output|structured report/u);
  const close = search("output");
  const open = render();
  assert.match(open, /full output/u);
  assert.match(open, /structured report/u);
  assert.equal(resultExpanded, true);
  assert.equal(noticeExpanded, false);
  close();
  assert.doesNotMatch(render(), /full output|structured report/u);
  assert.equal(resultExpanded, false);
});

void test("expand-all and search preserve the target and reason of a header-only failure", (t) => {
  const {addCalls, render, search} = fullscreen(t, (api) => {
    api.presentTool("ping", () => ({
      label: "Ping",
      target: "example.com",
      expandedTarget: "",
      failure: "Connection refused",
      detail: {kind: "none"},
    }));
  });
  const [ping] = addCalls([fauxToolCall("ping", {})]);
  assert.ok(ping);
  ping.updateResult({content: [], isError: true});
  const failure = /Ping +example\.com +Connection refused.*failed/u;
  assert.match(render(), failure);
  assert.match(render(true), failure);
  const close = search("refused");
  assert.match(render(), failure);
  close();
});

void test("settled presenters reuse unchanged results and refresh after updates", (t) => {
  let evaluations = 0;
  const {addCalls, render} = fullscreen(t, (api) => {
    api.presentTool(["build", "upload"], ({name, result}) => {
      if (name === "build") evaluations++;
      return {
        label: name === "build" ? "Build" : "Upload",
        target: api.text(result?.content ?? []),
        detail: {kind: "none"},
      };
    });
  });
  const [build, sibling] = addCalls([
    fauxToolCall("build", {}),
    fauxToolCall("upload", {}),
  ]);
  assert.ok(build && sibling);
  build.updateResult({content: [fauxText("initial")], isError: false});
  sibling.markExecutionStarted();
  assert.match(render(), /Build +initial/u);
  for (const progress of ["first chunk", "second chunk"]) {
    sibling.updateResult({content: [fauxText(progress)], isError: false}, true);
    const frame = render();
    assert.match(frame, /Build +initial/u);
    assert.ok(frame.includes(progress), "the running sibling still updates");
  }
  sibling.updateResult({content: [fauxText("complete")], isError: false});
  assert.match(render(), /Upload +complete/u);
  assert.equal(evaluations, 1);

  build.updateResult({content: [fauxText("revised")], isError: false});
  assert.match(render(), /Build +revised/u);
  assert.equal(evaluations, 2);
});
