import {setTimeout as sleep} from "node:timers/promises";
import {Type} from "typebox";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxThinking,
  fauxToolCall,
} from "@earendil-works/pi-ai";
import type {ExtensionAPI} from "@earendil-works/pi-coding-agent";
import {Text} from "@earendil-works/pi-tui";

const read = (path: string) => fauxToolCall("read", {path});

export default function scenario(pi: ExtensionAPI) {
  if (
    process.env.PRESENTABLE_DEMO !== process.cwd() ||
    process.env.HOME !== process.cwd()
  ) {
    throw new Error("Use mise run demo in a fresh temporary workspace.");
  }
  const provider = fauxProvider({tokensPerSecond: 48});
  pi.registerProvider(provider.provider);
  pi.on("before_agent_start", () => {
    provider.setResponses([
      fauxAssistantMessage(
        [
          fauxThinking(
            "The client and gateway may apply different retry policies.",
          ),
          fauxText(
            "I’ll compare the implementation, the trace and the local overrides.",
          ),
          read("client.ts"),
          read("gateway.log"),
          read("overrides.json"),
        ],
        {stopReason: "toolUse"},
      ),
      fauxAssistantMessage(
        [
          fauxText(
            "There’s no local override. I’ll check which responses the policy covers.",
          ),
          read("policy.md"),
          read("client.ts"),
          fauxToolCall("review_policy", {trace: "gateway.log"}),
          read("gateway.log"),
        ],
        {stopReason: "toolUse"},
      ),
      fauxAssistantMessage([
        fauxText(
          "**The client retries only 503.** The policy also covers 502 and 504. A 401 must stop the sequence.",
        ),
        fauxText(
          "The trace shows a 504 followed by a 401. It doesn’t identify which layer sent the second request.",
        ),
      ]),
    ]);
  });

  // Delay real Read results, not the calls that schedule them in parallel.
  pi.on("tool_result", async (event) => {
    if (event.toolName === "read") {
      const delay = event.input.path === "client.ts" ? 3000 : 750;
      await sleep(delay);
    }
  });

  pi.registerTool({
    name: "review_policy",
    label: "Policy review",
    description: "Review a synthetic trace",
    parameters: Type.Object({trace: Type.String()}),
    async execute(_id, _args, _signal, _update, ctx) {
      const accepted = await ctx.ui.confirm(
        "Policy review",
        "Review the synthetic trace? No network requests.",
      );
      return {
        content: [
          fauxText(
            accepted ? "504 → 401. No third request." : "Skipped review.",
          ),
        ],
        details: undefined,
      };
    },
    renderCall: (args, theme) =>
      new Text(theme.fg("toolTitle", `Policy review · ${args.trace}`), 0, 0),
    renderResult(result) {
      const first = result.content[0];
      return new Text(first?.type === "text" ? first.text : "", 0, 0);
    },
  });
}
