import assert from "node:assert/strict";
import {test} from "node:test";
import {
  fauxAssistantMessage,
  fauxText,
  fauxToolCall,
} from "@earendil-works/pi-ai";
import {
  AssistantMessageComponent,
  createReadToolDefinition,
  initTheme,
  SessionManager,
  SkillInvocationMessageComponent,
  ToolExecutionComponent,
  UserMessageComponent,
  VERSION,
} from "@earendil-works/pi-coding-agent";
import {
  Container,
  ProcessTerminal,
  stripTerminalSequences,
  TuiAltScreen,
} from "@earendil-works/pi-tui";
import {createChatViewport} from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/chat-viewport.js";
import {theme} from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";
import {imageRecords} from "../src/image-records.js";
import {mount} from "../src/transcript.js";

// Exercise the projection even on versions the extension won't enable yet.
void test(`Pi ${VERSION}: fullscreen transcript contract`, async (t) => {
  initTheme("dark");
  const tui = new TuiAltScreen(new ProcessTerminal());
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

  const calls = ["one.ts", "two.ts"].map((path) =>
    fauxToolCall("read", {path}),
  );
  chat.addChild(new UserMessageComponent("Compare files"));
  chat.addChild(
    new AssistantMessageComponent(
      fauxAssistantMessage(calls, {stopReason: "toolUse"}),
    ),
  );
  for (const call of calls) {
    const card = new ToolExecutionComponent(
      call.name,
      call.id,
      call.arguments,
      undefined,
      createReadToolDefinition("."),
      tui,
      ".",
    );
    card.updateResult({content: [fauxText("file contents")], isError: false});
    chat.addChild(card);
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

  const failed = t.mock.fn();
  const {records} = imageRecords({
    sessionManager: SessionManager.inMemory("."),
    isIdle: () => true,
  });
  const view = mount({
    tui,
    theme,
    cwd: ".",
    records,
    imageSettings: () => ({}),
    builtins: () => new Set(["read"]),
    expandAll: () => false,
    failed,
    unattached: failed,
  });
  assert.ok(view, "fullscreen document and scroll view");
  t.after(view.restore);
  assert.ok(
    Object.hasOwn(tui, "compositeScrollToEndIndicator"),
    "viewport decoration hook",
  );
  assert.ok(Object.hasOwn(tui, "getActiveSelectionText"), "selection hook");
  const render = () =>
    document.render(80).map(stripTerminalSequences).join("\n");
  const text = render();
  assert.match(text, /❯ +▸ \[skill\] \/review/u);
  skill.setExpanded(true);
  assert.match(render(), /❯ +▾ \[skill\] \/review.*Check both files\./su);
  // Projection failures are reported by microtask.
  await Promise.resolve();
  assert.deepEqual(failed.mock.calls, [], "projection fell back to native Pi");
  assert.match(text, /❯ +Compare files/u, "user and parsed Markdown");
  assert.match(
    text,
    /2 calls.*one\.ts.*two\.ts/su,
    "ordered assistant calls and tool results",
  );
  assert.match(text, /● +Both match/u, "assistant and parsed Markdown");
});
