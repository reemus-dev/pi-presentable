import {spawnSync} from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join, resolve} from "node:path";
import {parseArgs} from "node:util";
import {Type} from "typebox";
import {Value} from "typebox/value";
import {
  fauxAssistantMessage,
  fauxText,
  fauxToolCall,
  type ImageContent,
  type ToolCall,
  type ToolResultMessage,
} from "@earendil-works/pi-ai";
import {
  type CodemodeToolDetails,
  createEditTool,
  SessionManager,
} from "@earendil-works/pi-coding-agent";
import {PhotonImage} from "@silvia-odwyer/photon-node";

if (!process.stdin.isTTY || !process.stdout.isTTY) {
  throw new Error("Run the demo in an interactive terminal.");
}

const {
  values: {compat, light, theme},
} = parseArgs({
  options: {
    compat: {type: "boolean"},
    light: {type: "boolean"},
    theme: {type: "string"},
  },
});
if (light && theme) throw new Error("Choose --light or --theme <file>.");

function readThemeName(path: string) {
  const data: unknown = JSON.parse(readFileSync(path, "utf8").trimStart());
  if (!Value.Check(Type.Object({name: Type.String({minLength: 1})}), data)) {
    throw new TypeError(`Expected a named Pi theme in ${path}`);
  }
  return data.name;
}

const themeName = light ? "light" : "dark";
const project = resolve(import.meta.dirname, "..");
const home = realpathSync(mkdtempSync(join(tmpdir(), "pi-presentable-")));
const agent = join(home, "agent");
const session = join(home, "session.jsonl");
mkdirSync(agent);
writeFileSync(
  join(agent, "settings.json"),
  JSON.stringify({
    tuiMode: "fullscreen",
    theme: theme ? readThemeName(theme) : themeName,
    quietStartup: true,
    fullscreenCopyOnSelect: false,
    hideThinkingBlock: false,
    retry: {enabled: false},
  }),
);
writeFileSync(
  join(home, "gateway.log"),
  "GET /catalog 504\nGET /catalog 401\n",
);
writeFileSync(
  join(home, "policy.md"),
  "Retry 502, 503 and 504 once. Stop on 401.\n",
);

const history = SessionManager.open(session, home, home);
function ask(text: string, ...images: ImageContent[]) {
  history.appendMessage({
    role: "user",
    content: [fauxText(text), ...images],
    timestamp: Date.now(),
  });
}

function work(progress: string, ...calls: ToolCall[]) {
  history.appendMessage(
    fauxAssistantMessage([fauxText(progress), ...calls], {
      stopReason: "toolUse",
    }),
  );
}

function recordResult(
  call: ToolCall,
  result: Pick<
    ToolResultMessage,
    "content" | "details" | "nestedCalls" | "durationMs"
  > & {isError?: boolean},
) {
  history.appendMessage({
    role: "toolResult",
    toolName: call.name,
    toolCallId: call.id,
    timestamp: Date.now(),
    isError: false,
    ...result,
  });
}

function printImage(
  designWidth: number,
  designHeight: number,
  color: (x: number, y: number) => number,
): ImageContent {
  // Give even the shortest print enough pixels to enlarge on HiDPI terminals.
  const scale = 5;
  const width = designWidth * scale;
  const height = designHeight * scale;
  const pixels = new Uint8Array(width * height * 4);
  const rgba = new DataView(pixels.buffer);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const rgb = color(x / scale, y / scale);
      rgba.setUint32((y * width + x) * 4, rgb * 256 + 255);
    }
  }
  const image = new PhotonImage(pixels, width, height);
  try {
    return {
      type: "image",
      mimeType: "image/png",
      data: Buffer.from(image.get_bytes()).toString("base64"),
    };
  } finally {
    image.free();
  }
}

function coastline(x: number, y: number) {
  if (y >= 62) return 0x123658;
  return Math.hypot(x - 170, y - 50) < 34 ? 0xffef91 : 0xf35b45;
}

function seedPrintReview() {
  const coast = printImage(240, 96, coastline);
  const pine = printImage(96, 144, (x, y) => {
    const center = Math.abs(x - 48);
    if (center < 6 && y > 100) return 0x613526;
    return y < 116 && center < (y - 12) * 0.4 ? 0x064b40 : 0xffd660;
  });
  const peaks = printImage(128, 128, (x, y) => {
    const ridge = Math.min(18 + Math.abs(x - 48) * 1.5, 48 + Math.abs(x - 98));
    if (y < ridge) return 0x65d9ff;
    return y < 48 ? 0xffffff : 0x392774;
  });
  ask(
    "Do the catalog thumbnails match these prints in order? Check the coast, pine and peaks on desktop and the coast on mobile.",
    coast,
    pine,
    peaks,
  );
  mkdirSync(join(home, "desktop"));
  const desktop = Object.entries({coast, pine, peaks}).map(([name, image]) => {
    const path = `desktop/${name}.png`;
    writeFileSync(join(home, path), image.data, "base64");
    return {call: fauxToolCall("read", {path}), path, image};
  });
  work(
    "I’ll compare the desktop exports first.",
    ...desktop.map(({call}) => call),
  );
  for (const {call, path, image} of desktop) {
    recordResult(call, {
      content: [fauxText(`Read image file ${path} [image/png]`), image],
    });
  }

  const path = "mobile/coast.png";
  const script = fauxToolCall("codemode", {
    code: `image(await tools.read({path: "${path}"}))`,
  });
  work(
    "The desktop prints match. I’ll check the square crop on mobile.",
    script,
  );
  const read = {
    id: `${script.id}/1`,
    name: "read",
    status: "ok",
    durationMs: 12,
  } as const;
  recordResult(script, {
    durationMs: 20,
    nestedCalls: {calls: [{...read, arguments: {path}}], complete: true},
    details: {
      calls: [{...read, args: JSON.stringify({path})}],
    } satisfies CodemodeToolDetails,
    content: [
      fauxText("Script completed\nWall time 0.020 seconds\nOutput:\n"),
      printImage(96, 96, (x, y) => coastline(x + 72, y)),
    ],
  });
  history.appendMessage(
    fauxAssistantMessage(
      "**Desktop matches in order.** The mobile crop cuts off more than half the sun. Shift the crop right to center it on the sun.",
    ),
  );
}

async function seedHistory() {
  const files = {
    "catalog.ts": 'export const refresh = () => request("GET", "/catalog")',
    "request.ts": `const first = await send(request)
if (request.method !== "GET" || !retry(first.status)) return first
return send(request)`,
    "client.ts":
      "export function retry(status: number) {\n\treturn status === 503\n}",
    "transport.ts": "export const send = request => fetch(request.clone())",
    "routes.conf": "GET /catalog → inventory\nupstream_retries 0",
    "deploy.log": "12:01 draining inventory-2\n12:02 inventory-3 ready",
    "edge.log": "12:01 r012 GET /catalog → 504\n12:02 r013 GET /catalog → 200",
    "inventory.log": "r012 upstream timed out during drain\nr013 ok",
    "panel.ts": 'if (status === 429) showCooldown(headers.get("Retry-After"))',
    "auth.ts":
      'if (status === 401) showSignIn(headers.get("WWW-Authenticate"))',
    "limits.ts": 'return response(429, {"Retry-After": "30"})',
    "mobile.ts": "if (status === 429) scheduleNextSync(retryAfter(response))",
    "scheduler.ts": "enqueue({at: Math.max(nextSyncAt, blockedUntil)})",
    "sync.tsv": "catalog\tstatus\n世界\t200\nCafe\u0301\t429\nCafe\u0301\t429",
  };
  ask(`Catalog refresh failed right after the deploy. A second click worked. Trace the timeout before changing anything.

- Check whether the gateway or the client retries.
- Compare the mobile cooldown with the panel.

\`\`\`text
12:01 r012 GET /catalog → 504
12:02 r013 GET /catalog → 200
\`\`\``);
  const reads = Object.entries(files).map(([path, text]) => {
    writeFileSync(join(home, path), `${text}\n`);
    return {call: fauxToolCall("read", {path}), text};
  });
  work(
    "I’ll follow the request through the deploy window and compare the two clients.",
    ...reads.map(({call}) => call),
  );
  for (const {call, text} of reads) {
    recordResult(call, {content: [fauxText(text)]});
  }
  history.appendMessage(
    fauxAssistantMessage(`**The gateway timed out while inventory was draining.** It never retries. The client retries 503, but this was a 504. The second click started a new request.

\`\`\`text
12:01  r012  GET /catalog  upstream=inventory-2  attempts=1  status=504  reason="upstream timed out during drain"
12:02  r013  GET /catalog  upstream=inventory-3  attempts=1  status=200  reason="ok"
\`\`\`

Keep 429 separate. Mobile schedules a new sync after the cooldown. The panel waits for another click.`),
  );

  ask(`<skill name="trace-retry" location="/demo/trace-retry/SKILL.md">
## Follow the request

- Trace each call to \`send\` back to its caller.
- Compare request IDs before counting a second click as a retry.
</skill>

Can the second send loop? What if a timeout is followed by a 401?`);
  // Pi stores the nested arguments for replay and a compact preview for its renderer.
  const paths = ["request.ts", "transport.ts", "session.ts"];
  const script = fauxToolCall("codemode", {
    code: `const paths = ${JSON.stringify(paths)}
for (const path of paths) {
  text(await tools.read({path}))
}`,
  });
  work("I’ll trace the second send and look for a session handler.", script);
  const error = "ENOENT: no such file or directory, open 'session.ts'";
  const calls = [];
  const previews = [];
  for (const [index, path] of paths.entries()) {
    const call = {
      id: `${script.id}/${index + 1}`,
      name: "read",
      durationMs: 12,
      ...(path === "session.ts"
        ? {status: "error" as const, error}
        : {status: "ok" as const}),
    };
    calls.push({...call, arguments: {path}});
    previews.push({...call, args: JSON.stringify({path})});
  }
  recordResult(script, {
    isError: true,
    durationMs: 51,
    nestedCalls: {calls, complete: true},
    details: {calls: previews} satisfies CodemodeToolDetails,
    content: [
      fauxText("Script failed\nWall time 0.051 seconds\nOutput:\n"),
      fauxText(
        `${files["request.ts"]}\n${files["transport.ts"]}\n\nScript error: ${error}`,
      ),
    ],
  });

  const search = fauxToolCall("grep", {pattern: "send\\(", glob: "*.ts"});
  const transport = fauxToolCall("read", {path: "transport.ts"});
  const auth = fauxToolCall("read", {path: "auth.ts"});
  const review = fauxToolCall("review_policy", {trace: "edge.log"});
  work(
    "There’s no session.ts. I’ll check the send sites, the auth handler and the request IDs in the edge log.",
    search,
    transport,
    review,
    auth,
  );
  recordResult(search, {
    content: [
      fauxText(
        "request.ts:1:const first = await send(request)\nrequest.ts:3:return send(request)",
      ),
    ],
  });
  recordResult(transport, {content: [fauxText(files["transport.ts"])]});
  recordResult(review, {
    content: [
      fauxText(
        "r012 and r013 have different request IDs. Neither request was retried upstream.",
      ),
    ],
  });
  recordResult(auth, {content: [fauxText(files["auth.ts"])]});
  history.appendMessage(
    fauxAssistantMessage(`No. Both calls go straight to \`send\`. The second response goes back to the caller without another [policy check](./policy.md).

| GET sequence | Current behavior | After the change | What the caller receives |
| :--- | :--- | :--- | :--- |
| 503 → 503 | Two sends | No change | Second 503, without a third attempt |
| 504 → 401 | Stops at the timeout | One retry | Original sign-in challenge and headers |
| 429 | Panel shows cooldown | No change | Retry-After from the first response |`),
  );

  seedPrintReview();

  ask(`<skill name="retry-baseline" location="/demo/retry-baseline/SKILL.md">
## Establish the baseline

Add the regression cases first. Show me the baseline before you change the client.

Check **both** the send count and the final status for each GET sequence.
</skill>`);
  const question = "Which failure should I trace separately from the matrix?";
  const answer = "Timeout followed by a 401";
  const notes = "Check that the second response keeps the sign-in challenge.";
  const choice = fauxToolCall("ask_user_question", {
    questions: [
      {
        header: "Retry case",
        question,
        options: [
          {label: answer, description: "Verify the caller receives the 401."},
          {
            label: "Two timeouts",
            description: "Verify the second timeout ends the request.",
          },
        ],
      },
    ],
  });
  work("I can replay one case in detail alongside the full matrix.", choice);
  recordResult(choice, {
    content: [fauxText(`✓ ${answer}\n  ${notes}`)],
    details: {
      cancelled: false,
      answers: [{questionIndex: 0, question, kind: "option", answer, notes}],
    },
  });
  const cases = [
    [200],
    [204],
    [400],
    [401],
    [403],
    [404],
    [429],
    [500],
    [502, 200],
    [503, 200],
    [504, 200],
    [502, 504],
    [503, 503],
    [504, 401],
  ];
  const path =
    "packages/storefront/catalog/src/clients/inventory/__tests__/integration/fixtures/rolling-deployments/catalog-refresh-timeout-and-authentication-retry-scenarios.ts";
  const oldText = "export const scenarios = []\n";
  const newText = `export const scenarios = [\n${cases
    .map(
      (statuses) => `  {
    name: "GET ${statuses.join(" then ")}",
    method: "GET",
    responses: [${statuses.join(", ")}],
    expectedCalls: ${statuses.length},
    expectedStatus: ${statuses.at(-1)},
  },`,
    )
    .join("\n")}\n]\n`;
  mkdirSync(dirname(join(home, path)), {recursive: true});
  writeFileSync(join(home, path), oldText);
  const input = {path, edits: [{oldText, newText}]};
  const edit = fauxToolCall("edit", input);
  work(
    "I’ll check the send count as well as the final status so two consecutive 503s can’t hide a missing retry.",
    edit,
  );
  recordResult(edit, await createEditTool(home).execute(edit.id, input));

  history.appendCustomMessageEntry(
    "filehooks",
    "**Retry policy check failed**\n\nThe matrix expects a second send on `502` and `504`, but `client.ts` only retries `503`.",
    true,
    {
      event: "turn_end",
      outcome: "failed",
      touchedFiles: [path],
      changedFiles: [],
      executedHooks: [
        {name: "format", code: 0},
        {name: "retry-policy", code: 1},
      ],
      continue: true,
    },
  );

  // Historical command and output only. Bash is not enabled for the provider.
  const baseline = fauxToolCall("bash", {
    command: `npm test -- client.test.ts --runInBand --verbose --no-cache --testNamePattern "GET" \\
  --reporters=default --json \\
  --outputFile=reports/catalog/initial-retry-matrix.json`,
  });
  const verification = fauxToolCall("verify_gateway", {});
  work(
    "Here’s the simulated baseline for the unchanged client, including the timeout followed by a sign-in challenge.",
    baseline,
    verification,
  );
  recordResult(baseline, {
    isError: true,
    content: [
      fauxText(`FAIL GET 502 then 200
FAIL GET 504 then 200
FAIL GET 502 then 504
FAIL GET 504 then 401
  Expected 2 sends, received 1

10 passed, 4 failed
Command exited with code 1`),
    ],
  });
  recordResult(verification, {
    isError: true,
    content: [
      fauxText(
        "Synthetic GET 504 → 401\nExpected two sends and a 401. The client stopped at 504 after one send.",
      ),
    ],
  });
  history.appendMessage(
    fauxAssistantMessage(`**Four of 14 simulated cases failed.** Each stopped after one send.

- Add 502 and 504 to the existing 503 check.
- Keep the GET guard and the single retry.
- Return the second response intact, including its headers.`),
  );
}

if (compat) {
  writeFileSync(
    join(home, "client.ts"),
    "export const retry = (status: number) => status === 503\n",
  );
  ask("Start with the deployment logs.");
  history.appendMessage(
    fauxAssistantMessage("I’ll check the deployment window first.", {
      stopReason: "aborted",
    }),
  );
} else {
  await seedHistory();
}

function run(...prompt: string[]) {
  const result = spawnSync(
    process.execPath,
    [
      join(project, "node_modules/.bin/pi"),
      "--offline",
      "--no-extensions",
      "--no-skills",
      "--no-mcp",
      "--no-context-files",
      "--no-prompt-templates",
      ...(theme ? ["--theme", resolve(theme)] : ["--no-themes"]),
      // Exercise both project settings in the isolated demo and Pi's trust refusal.
      compat ? "--no-approve" : "--approve",
      "--tools",
      // Modifiers keep historical renderers registered; an allowlist removes them.
      compat ? "read,review_policy" : "-bash,-codemode,-ask_user_question",
      ...(compat ? [] : ["-e", "builtin:codemode"]),
      "-e",
      project,
      "-e",
      join(import.meta.dirname, "scenario.ts"),
      "--model",
      "faux/faux-1",
      "--session",
      session,
      ...prompt,
    ],
    {
      cwd: home,
      stdio: "inherit",
      env: {
        HOME: home,
        PI_CODING_AGENT_DIR: agent,
        PI_OFFLINE: "1",
        PI_HYPERLINKS: process.env.PI_HYPERLINKS,
        PRESENTABLE_DEMO: home,
        PRESENTABLE_COMPAT: compat ? "1" : "0",
        PATH: process.env.PATH,
        TMPDIR: process.env.TMPDIR,
        TERMINAL_OPENER: process.env.TERMINAL_OPENER,
        REX_BLOCK: process.env.REX_BLOCK,
        REX_SERVER: process.env.REX_SERVER,
        TERM: process.env.TERM,
        TERM_PROGRAM: process.env.TERM_PROGRAM,
        LANG: process.env.LANG,
        COLORTERM: process.env.COLORTERM,
      },
    },
  );
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

console.log("Live · /quit reopens the session:", session);
run(
  compat
    ? "Compare the client with the retry policy. Ask before reviewing the trace."
    : "Go ahead with the client change. Document the policy and ask before reading the saved gateway trace. Leave me the command to rerun the timeout case.",
);
console.log("Reopened · /quit exits the demo");
run();
console.log("Synthetic session:", session);
