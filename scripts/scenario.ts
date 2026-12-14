import {existsSync} from "node:fs";
import {setTimeout as sleep} from "node:timers/promises";
import {Type} from "typebox";
import {
  fauxAssistantMessage,
  type FauxContentBlock,
  fauxProvider,
  type FauxProviderHandle,
  fauxText,
  fauxThinking,
  fauxToolCall,
} from "@earendil-works/pi-ai";
import type {ExtensionAPI} from "@earendil-works/pi-coding-agent";
import {Text} from "@earendil-works/pi-tui";

const read = (path: string) => fauxToolCall("read", {path});
const work = (...content: FauxContentBlock[]) =>
  fauxAssistantMessage(content, {stopReason: "toolUse"});

export default function scenario(pi: ExtensionAPI) {
  if (
    process.env.PRESENTABLE_DEMO !== process.cwd() ||
    process.env.HOME !== process.cwd()
  ) {
    throw new Error("Use mise run demo in a fresh temporary workspace.");
  }
  const provider = fauxProvider({tokensPerSecond: 48});
  pi.registerProvider(provider.provider);
  if (process.env.PRESENTABLE_COMPAT === "1") {
    compatibility(pi, provider);
  } else {
    dense(pi, provider);
  }

  // Delay real Read results, not the calls that schedule them in parallel.
  pi.on("tool_result", async (event) => {
    if (event.toolName === "read") {
      const delay = event.input.path === "client.ts" ? 3000 : 750;
      await sleep(delay);
    }
  });
}

function dense(pi: ExtensionAPI, provider: FauxProviderHandle) {
  pi.on("tool_call", async (event, ctx) => {
    if (event.toolName !== "read" || event.input.path !== "gateway.log") {
      return;
    }
    const accepted = await ctx.ui.confirm(
      "Gateway trace",
      "Read the synthetic gateway.log? No network requests.",
    );
    if (!accepted) {
      return {block: true, reason: "Skipped the gateway trace."};
    }
  });

  pi.on("before_agent_start", () => {
    const steps = [];
    if (!existsSync("notes.md")) {
      steps.push(
        work(
          fauxThinking(
            `The failing cases all stop after one send. The status check controls which responses qualify for a retry. The GET guard controls which requests can repeat.

A 504 followed by a 401 is the useful edge case. The caller needs the sign-in challenge from the second response, not the original timeout.`,
          ),
          fauxText(
            "I’ll check the GET guard and look for local policy overrides before changing the retry budget.",
          ),
          read("client.ts"),
          read("request.ts"),
          read("policy.md"),
          read("overrides.json"),
        ),
        work(
          fauxText(
            "There’s no local override. I’ll widen the status check and document what happens when the second request fails.",
          ),
          fauxToolCall("edit", {
            path: "client.ts",
            edits: [
              {
                oldText: "\treturn status === 503",
                newText:
                  "\treturn status === 502 || status === 503 || status === 504",
              },
            ],
          }),
          fauxToolCall("write", {
            path: "notes.md",
            content:
              "# Catalog refresh\n\nRetry GET once on 502, 503 or 504.\nReturn the second response intact, including any sign-in challenge.\n",
          }),
        ),
        work(
          fauxText(
            "I’ll read back both files and check where the client sends the second request.",
          ),
          read("client.ts"),
          read("notes.md"),
          read("request.ts"),
        ),
      );
    }
    provider.setResponses([
      ...steps,
      work(
        fauxText("I’ll check the timeout against the saved gateway trace."),
        read("gateway.log"),
      ),
      ({messages}) => {
        const trace = messages.at(-1);
        const outcome =
          trace?.role === "toolResult" && !trace.isError
            ? "The trace shows a 504 followed by a 401. The caller gets the sign-in challenge, not a third attempt."
            : "I didn’t read the trace. The table shows the expected behavior, not a replay.";
        return fauxAssistantMessage(`**GET now retries once on 502, 503 or 504.** ${outcome}

| Responses | Sends | Caller sees |
| :--- | ---: | :--- |
| 502 → 200 | 2 | Catalog |
| 503 → 503 | 2 | Service unavailable |
| 504 → 401 | 2 | Sign-in challenge |
| 429 | 1 | Original Retry-After |

I didn’t run the suite. To check the timeout case in the project, run:

\`\`\`sh
npm test -- client.test.ts \\
  --testNamePattern "GET 504 then 401"
\`\`\``);
      },
    ]);
  });
}

function compatibility(pi: ExtensionAPI, provider: FauxProviderHandle) {
  pi.on("before_agent_start", () => {
    provider.setResponses([
      work(
        fauxThinking(
          "The client and gateway may apply different retry policies.",
        ),
        fauxText(
          "I’ll compare the implementation, the trace and the local overrides.",
        ),
        read("client.ts"),
        read("gateway.log"),
        read("overrides.json"),
      ),
      work(
        fauxText(
          "There’s no local override. I’ll check which responses the policy covers.",
        ),
        read("policy.md"),
        read("client.ts"),
        fauxToolCall("review_policy", {trace: "gateway.log"}),
        read("gateway.log"),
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
