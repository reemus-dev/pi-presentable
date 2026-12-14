import {spawnSync} from "node:child_process";
import {mkdirSync, mkdtempSync, realpathSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join, resolve} from "node:path";
import {fauxAssistantMessage, fauxText} from "@earendil-works/pi-ai";
import {SessionManager} from "@earendil-works/pi-coding-agent";

if (!process.stdin.isTTY || !process.stdout.isTTY) {
  throw new Error("Run the demo in an interactive terminal.");
}

const project = resolve(import.meta.dirname, "..");
const home = realpathSync(mkdtempSync(join(tmpdir(), "pi-presentable-")));
const agent = join(home, "agent");
const session = join(home, "session.jsonl");
mkdirSync(agent);
writeFileSync(
  join(agent, "settings.json"),
  JSON.stringify({
    tuiMode: "fullscreen",
    theme: process.argv.includes("--light") ? "light" : "dark",
    quietStartup: true,
    fullscreenCopyOnSelect: false,
    hideThinkingBlock: false,
    retry: {enabled: false},
  }),
);
writeFileSync(
  join(home, "client.ts"),
  "export const retry = (status: number) => status === 503\n",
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
history.appendMessage({
  role: "user",
  content: [fauxText("Start with the deployment logs.")],
  timestamp: Date.now(),
});
history.appendMessage(
  fauxAssistantMessage("I’ll check the deployment window first.", {
    stopReason: "aborted",
  }),
);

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
      "--no-themes",
      "--no-approve",
      "--tools",
      "read,review_policy",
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
        PRESENTABLE_DEMO: home,
        PATH: process.env.PATH,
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
  "Compare the client with the retry policy. Ask before reviewing the trace.",
);
console.log("Reopened · /quit exits the demo");
run();
console.log("Synthetic session:", session);
