import {writeFileSync} from "node:fs";
import {join} from "node:path";
import {setTimeout as sleep} from "node:timers/promises";
import {Type} from "typebox";
import {Value} from "typebox/value";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
} from "@earendil-works/pi-ai";
import type {ExtensionAPI} from "@earendil-works/pi-coding-agent";
import {Text} from "@earendil-works/pi-tui";
import {findScene} from "./scenes.ts";

const Copier = Type.Object({
  copySelection: Type.Function([Type.String()], Type.Unknown()),
  setCopyOnSelect: Type.Function([Type.Boolean()], Type.Unknown()),
});

export default function screenshot(pi: ExtensionAPI) {
  replay(pi);
  registerTools(pi);
  redirectCopies(pi);
}

function replay(pi: ExtensionAPI) {
  const {replies = []} = findScene(process.env.SCREENSHOT_SCENE);
  const provider = fauxProvider({
    tokensPerSecond: 2000,
    // The editor border takes its color from the thinking level.
    models: [{id: "faux-1", reasoning: true, input: ["text", "image"]}],
  });
  pi.registerProvider(provider.provider);
  pi.on("before_agent_start", () => {
    provider.setResponses(
      replies.map(({text, calls}, index) => async () => {
        // Leaves time to look away before anything new arrives.
        if (index === 0) await sleep(1000);
        return fauxAssistantMessage(
          [
            ...(text ? [fauxText(text)] : []),
            ...calls.map(([name, args]) => fauxToolCall(name, args)),
          ],
          {stopReason: "toolUse"},
        );
      }),
    );
  });
}

function result(text: string) {
  return Promise.resolve({content: [fauxText(text)], details: undefined});
}

/** Ordinary Pi tools, without presenters, as any extension would add them. */
function registerTools(pi: ExtensionAPI) {
  pi.registerTool({
    name: "web_search",
    label: "Web Search",
    description: "Search the web",
    parameters: Type.Object({query: Type.String()}),
    execute: () => result("MDN: aspect-ratio"),
    renderCall: ({query}, theme) =>
      new Text(`${theme.fg("toolTitle", "Web Search")} ${query ?? ""}`, 0, 0),
  });
  pi.registerTool({
    name: "subagent",
    label: "Subagent",
    description: "Delegate a review",
    parameters: Type.Object({
      agent: Type.String(),
      task: Type.Optional(Type.String()),
    }),
    execute: () =>
      result("Every tile keeps its shape.\nNo other page uses it."),
    renderCall({agent, task}, theme) {
      const target = [agent, task].filter(Boolean).join(" · ");
      return new Text(`${theme.fg("toolTitle", "Subagent")} ${target}`, 0, 0);
    },
  });
}

/**
 * Writes copied text to a file, never to the real clipboard.
 *
 * Copying stays off in the settings until this has replaced Pi's writer.
 */
function redirectCopies(pi: ExtensionAPI) {
  pi.on("session_start", (_event, ctx) => {
    ctx.ui.setWidget("copies", (tui) => {
      if (!Value.Check(Copier, tui)) {
        throw new Error("Pi changed how fullscreen mode copies a selection.");
      }
      Object.assign(tui, {
        copySelection(text: string) {
          writeFileSync(join(process.env.HOME ?? "", "copied.txt"), text);
          return Promise.resolve(true);
        },
      });
      tui.setCopyOnSelect(true);
      return new Text("", 0, 0);
    });
  });
}
