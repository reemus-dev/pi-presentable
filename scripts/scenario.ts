import {existsSync} from "node:fs";
import {setTimeout as sleep} from "node:timers/promises";
import {Type} from "typebox";
import {Value} from "typebox/value";
import {
  fauxAssistantMessage,
  type FauxContentBlock,
  fauxProvider,
  type FauxProviderHandle,
  fauxText,
  fauxThinking,
  fauxToolCall,
} from "@earendil-works/pi-ai";
import {
  DynamicBorder,
  type ExtensionAPI,
  getMarkdownTheme,
  type Theme,
} from "@earendil-works/pi-coding-agent";
import {Box, Container, Markdown, Spacer, Text} from "@earendil-works/pi-tui";
import type {RegisterIntegration} from "../src/api.js";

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
  registerPolicyReview(pi);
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

// ─── Synthetic extension renderers ───

function border(theme: Theme) {
  return new DynamicBorder((text) => theme.fg("muted", text));
}

const HANDBOOK_URL =
  "https://gateway.example.invalid/handbook/rolling-deployments";

function registerVerification(pi: ExtensionAPI) {
  pi.registerTool({
    name: "verify_gateway",
    label: "Verify gateway",
    description: "Replay the synthetic timeout and sign-in case",
    parameters: Type.Object({}),
    async execute(_id, _args, signal) {
      await sleep(750, undefined, {signal});
      return {
        content: [
          fauxText(
            "Synthetic GET 504 → 401\nTwo sends. The caller receives the 401 with its WWW-Authenticate header.",
          ),
        ],
        details: undefined,
      };
    },
    renderCall: () => new Text("", 0, 0),
    renderResult(result, {expanded}, _theme, {isError}) {
      const title = `verify_gateway · 1 ${isError ? "failed" : "passed"}`;
      const output = result.content[0];
      return new Text(
        expanded && output?.type === "text"
          ? `${title}\n${output.text}`
          : title,
        0,
        0,
      );
    },
  });
}

function registerFetch(pi: ExtensionAPI) {
  const parameters = Type.Object({url: Type.String()});
  type FetchDetails =
    | {url: string; status: "fetching"}
    | {url: string; status: "success"; title: string};
  pi.registerTool<typeof parameters, FetchDetails>({
    name: "web_fetch",
    label: "Web Fetch",
    description: "Show a saved gateway handbook excerpt",
    parameters,
    async execute(_id, {url}, signal, update) {
      update?.({content: [], details: {status: "fetching", url}});
      await sleep(1800, undefined, {signal});
      return {
        content: [
          fauxText(
            "## Rolling deployments\n\nThe gateway returns **504** if a draining replica misses its deadline. It never retries upstream. Clients may retry a `GET` once.",
          ),
        ],
        details: {
          status: "success",
          url,
          title: "Gateway handbook · Rolling deployments",
        },
      };
    },
    renderCall(args, theme, ctx) {
      const title = theme.fg("toolTitle", theme.bold("web_fetch"));
      return new Text(
        ctx.isPartial && !ctx.executionStarted
          ? `${title} • ${args.url ?? ""}`
          : "",
        0,
        0,
      );
    },
    renderResult(result, opts, theme) {
      const title = theme.fg("toolTitle", theme.bold("web_fetch"));
      if (opts.isPartial || result.details?.status === "fetching") {
        return new Text(
          `${title} • ${result.details?.url} ${theme.fg("warning", "fetching")}`,
          0,
          0,
        );
      }
      const heading = new Text(
        `${title} ${theme.fg("success", "[ok]")} • ${theme.fg("dim", result.details?.title ?? "")}`,
        0,
        0,
      );
      const output = result.content[0];
      if (!opts.expanded || output?.type !== "text") return heading;
      const body = new Container();
      body.addChild(heading);
      body.addChild(border(theme));
      body.addChild(new Markdown(output.text, 0, 0, getMarkdownTheme()));
      return body;
    },
  });
}

const REVIEWS = {
  transport: {
    prompt: "Check whether a second failed GET can trigger another retry.",
    tools: ["read", "grep", "read", "read", "grep", "read"],
    answer:
      "Both sends call `send` directly. **Two sends maximum**, even on consecutive 503s.",
  },
  auth: {
    prompt: "Check how the panel handles a 401 or 429 on the second send.",
    tools: ["grep", "read", "read"],
    answer:
      "The panel reads `WWW-Authenticate` on 401 and `Retry-After` on 429. Return the second response intact.",
  },
};

function review(agentId: keyof typeof REVIEWS) {
  return fauxToolCall("subagent", {agentId, prompt: REVIEWS[agentId].prompt});
}

function isRegistrar(value: unknown): value is RegisterIntegration {
  return typeof value === "function";
}

function registerSubagent(pi: ExtensionAPI) {
  const parameters = Type.Object({
    agentId: Type.Union([Type.Literal("transport"), Type.Literal("auth")]),
    prompt: Type.String(),
  });
  type Activity = {
    agentId: keyof typeof REVIEWS;
    status: "running" | "completed";
    toolCalls: number;
    tools: {name: string; state: "pending" | "success"}[];
  };
  const Progress = Type.Object({toolCalls: Type.Integer()});
  pi.events.on("presentable:register:v1", (register) => {
    if (!isRegistrar(register)) return;
    register("demo/review", (api) => {
      api.presentTool("subagent", ({args, result, state}) => {
        if (!Value.Check(parameters, args)) return;
        const details = result?.details;
        const count = Value.Check(Progress, details) ? details.toolCalls : 0;
        const title = `${args.agentId} · ${count} tools`;
        return {
          target: `${title} · ${args.prompt}`,
          expandedTarget: state === "queued" || result ? title : undefined,
        };
      });
    });
  });
  pi.registerTool<typeof parameters, Activity>({
    name: "subagent",
    label: "Subagent",
    description: "Replay a local review",
    parameters,
    executionMode: "parallel",
    async execute(_id, {agentId}, signal, update) {
      const {tools, answer} = REVIEWS[agentId];
      const activity = (count: number, running: boolean): Activity => ({
        agentId,
        status: running ? "running" : "completed",
        toolCalls: count,
        tools: tools.slice(0, count).map((name, index) => ({
          name,
          state: running && index === count - 1 ? "pending" : "success",
        })),
      });
      for (let count = 1; count <= tools.length; count++) {
        update?.({content: [], details: activity(count, true)});
        await sleep(1100, undefined, {signal});
      }
      return {
        content: [fauxText(answer)],
        details: activity(tools.length, false),
      };
    },
    renderCall(args, theme, ctx) {
      if (!ctx.isPartial || ctx.executionStarted) return new Text("", 0, 0);
      const title = theme.fg("toolTitle", theme.bold("subagent"));
      const heading = new Text(
        `${title} ◌ • ${args.agentId ?? ""} • 0 tools`,
        0,
        0,
      );
      if (!ctx.expanded || !args.prompt) return heading;
      const body = new Container();
      body.addChild(heading);
      body.addChild(border(theme));
      body.addChild(new Markdown(args.prompt, 0, 0, getMarkdownTheme()));
      return body;
    },
    renderResult(result, opts, theme, ctx) {
      const tools = result.details?.tools ?? [];
      const icon = opts.isPartial
        ? theme.fg("warning", "↻")
        : theme.fg("success", "✓");
      const prompt = ctx.args.prompt;
      const heading = new Text(
        [
          `${theme.fg("toolTitle", theme.bold("subagent"))} ${icon}`,
          theme.fg("accent", ctx.args.agentId),
          theme.fg("dim", prompt),
          theme.fg("dim", `${tools.length} tools`),
        ].join(theme.fg("muted", " • ")),
        0,
        0,
      );
      if (!opts.expanded && !opts.isPartial) return heading;
      const body = new Container();
      body.addChild(heading);
      if (opts.expanded) {
        body.addChild(border(theme));
        body.addChild(new Markdown(prompt, 0, 0, getMarkdownTheme()));
        body.addChild(border(theme));
      }
      const visible = opts.expanded ? tools : tools.slice(-5);
      if (visible.length < tools.length) {
        body.addChild(
          new Text(
            theme.fg(
              "muted",
              `… ${tools.length - visible.length} earlier tool calls`,
            ),
            0,
            0,
          ),
        );
      }
      for (const {name, state} of visible) {
        const mark =
          state === "pending"
            ? theme.fg("warning", "↻")
            : theme.fg("success", "✓");
        body.addChild(
          new Text(`• ${theme.fg("toolTitle", name)} ${mark}`, 0, 0),
        );
      }
      const output = result.content[0];
      if (!opts.isPartial && output?.type === "text") {
        body.addChild(border(theme));
        body.addChild(new Markdown(output.text, 0, 0, getMarkdownTheme()));
      }
      return body;
    },
  });
}

function registerFilehooks(pi: ExtensionAPI) {
  const details = {
    event: "turn_end",
    outcome: "clean",
    touchedFiles: ["client.ts", "notes.md"],
    changedFiles: [],
    executedHooks: [
      {name: "format", code: 0},
      {name: "retry-policy", code: 0},
    ],
    continue: true,
  };
  pi.on("turn_end", (event) => {
    if (
      event.outcome !== "completed" ||
      !event.toolResults.some((result) => result.toolName === "write") ||
      event.toolResults.some((result) => result.isError)
    ) {
      return;
    }
    return {
      entries: [
        ...event.entries,
        {
          type: "custom_message",
          customType: "filehooks",
          display: true,
          details,
          content:
            "**Retry policy check passed**\n\n- `client.ts` retries 502, 503 and 504.\n- `notes.md` documents the single retry limit.",
        },
      ],
    };
  });
  const Report = Type.Object({
    outcome: Type.Union([Type.Literal("clean"), Type.Literal("failed")]),
    executedHooks: Type.Array(Type.Object({name: Type.String()})),
  });
  pi.events.on("presentable:register:v1", (register) => {
    if (!isRegistrar(register)) return;
    register("demo/checks", (api) => {
      api.presentMessage("filehooks", ({details: report, content}) => {
        if (!Value.Check(Report, report)) return;
        return {
          label: "Checks",
          target: report.executedHooks.map(({name}) => name).join(", "),
          check: "turn",
          outcome: report.outcome === "failed" ? "failed" : "passed",
          detail: {kind: "markdown", text: api.text(content)},
        };
      });
    });
  });
  pi.registerMessageRenderer<typeof details>(
    "filehooks",
    (message, {expanded}, theme) => {
      const report = message.details;
      if (!report || typeof message.content !== "string") return;
      const failed = report.executedHooks.filter(({code}) => code > 0).length;
      const box = new Box(1, 1, (text) =>
        theme.bg(failed ? "toolErrorBg" : "toolSuccessBg", text),
      );
      const icon = failed ? theme.fg("error", "✗") : theme.fg("success", "✓");
      const title = theme.fg("customMessageLabel", theme.bold("[filehooks]"));
      box.addChild(
        new Text(
          [
            `${title} ${icon} ${report.event}`,
            `${report.executedHooks.length} hooks`,
            `${failed} failed`,
            `${report.touchedFiles.length} files`,
            `${report.changedFiles.length} changed`,
            `continue=${report.continue ? "yes" : "no"}`,
          ].join(theme.fg("muted", " · ")),
          0,
          0,
        ),
      );
      box.addChild(
        new Text(
          theme.fg(
            "muted",
            `Hooks: ${report.executedHooks.map(({name}) => name).join(", ")}`,
          ),
          0,
          0,
        ),
      );
      if (expanded) {
        box.addChild(new Spacer(1));
        box.addChild(
          new Markdown(message.content, 1, 0, getMarkdownTheme(), {
            color: (text) => theme.fg("customMessageText", text),
          }),
        );
      }
      return box;
    },
  );
}

function registerQuestion(pi: ExtensionAPI) {
  pi.registerTool({
    name: "ask_user_question",
    label: "Ask User Question",
    description: "Display a recorded questionnaire",
    parameters: Type.Object({
      questions: Type.Array(Type.Object({header: Type.String()})),
    }),
    execute() {
      throw new Error("The demo only replays recorded questions.");
    },
    renderCall: ({questions}, theme) =>
      new Text(
        `${theme.fg("toolTitle", "Ask")} ${questions?.[0]?.header ?? ""}`,
        0,
        0,
      ),
  });
}

// ─── Live turns ───

function dense(pi: ExtensionAPI, provider: FauxProviderHandle) {
  registerVerification(pi);
  registerFetch(pi);
  registerSubagent(pi);
  registerFilehooks(pi);
  registerQuestion(pi);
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
            "There’s no local override. I’ll check the deployment guidance while two reviewers trace the retry limit and the panel’s response handling.",
          ),
          review("transport"),
          fauxToolCall("web_fetch", {url: HANDBOOK_URL}),
          review("auth"),
          read("routes.conf"),
        ),
        work(
          fauxText(
            "The gateway doesn’t retry. I’ll widen the client’s status check and document what happens when the second request fails.",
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
            "I’ll read back the changes and replay the synthetic 504 → 401 case.",
          ),
          read("client.ts"),
          read("notes.md"),
          read("request.ts"),
          fauxToolCall("verify_gateway", {}),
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

## Who retries?

From the [gateway handbook](${HANDBOOK_URL}):

> The gateway returns **504** if a draining replica misses its deadline. It never retries upstream. Clients may retry a \`GET\` once.

The change is in \`client.ts\`:

\`\`\`ts
export function retry(status: number) {
\treturn status === 502 || status === 503 || status === 504
}
\`\`\`

The existing guard in \`request.ts\` still excludes other methods. The second send returns directly to the caller, so even another timeout ends the request.

## Expected GET behavior

| Responses | Sends | Caller sees |
| :--- | ---: | :--- |
| 200 | 1 | Catalog |
| 401 | 1 | Sign-in challenge |
| 502 → 200 | 2 | Catalog |
| 503 → 503 | 2 | Service unavailable |
| 504 → 401 | 2 | Sign-in challenge |
| 429 | 1 | Original Retry-After |

## Check the timeout case

Only the synthetic example went from failing to passing. I didn’t run the suite. To check the timeout case in the project, run:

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
}

function registerPolicyReview(pi: ExtensionAPI) {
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
