/**
 * Opens one scene in real Pi. The home folder is temporary, so no personal
 * extension, setting or credential can appear in the image.
 *
 *     node session.ts <scene> <home>
 */
import {spawn} from "node:child_process";
import {chmodSync, mkdirSync, writeFileSync} from "node:fs";
import {dirname, join, resolve} from "node:path";
import {openHistory} from "./history.ts";
import {findScene, PROJECT} from "./scenes.ts";

const [name, home] = process.argv.slice(2);
if (!home) throw new TypeError("Usage: node session.ts <scene> <home>");
const scene = findScene(name);
const repository = resolve(import.meta.dirname, "../..");
const project = join(home, "print-shop");

function mcpServer(tool: string) {
  return {
    command: process.execPath,
    args: [join(import.meta.dirname, "mcp-server.ts"), tool],
    exposure: "direct",
  };
}

function write(path: string, text: string) {
  const file = join(home ?? "", path);
  mkdirSync(dirname(file), {recursive: true});
  writeFileSync(file, text);
  return file;
}

for (const [path, text] of Object.entries(PROJECT)) {
  write(join("print-shop", path), text);
}
write(
  "agent/settings.json",
  JSON.stringify({
    tuiMode: "fullscreen",
    theme: scene.light ? "light" : "theme",
    quietStartup: true,
    fullscreenScrollbar: "always",
    // Stays off until the extension redirects copies away from the clipboard.
    fullscreenCopyOnSelect: false,
    retry: {enabled: false},
  }),
);
write(
  "agent/pi-presentable.json",
  JSON.stringify({
    "icons.style": "nerd",
    "reading.width": scene.readingWidth,
    "images.compact.rows": 4,
  }),
);
if (scene.replies) {
  write(
    "agent/mcp.json",
    JSON.stringify({
      mcpServers: {
        browser: mcpServer("screenshot"),
        issues: mcpServer("close"),
      },
    }),
  );
}
chmodSync(
  write(
    "bin/pnpm",
    `#!/bin/sh
for browser in chrome firefox; do echo "  ✓ $browser › 12 passed"; done
exec sleep 30
`,
  ),
  0o755,
);

const session = join(home, "session.jsonl");
await scene.record(openHistory(session, home, project));

const pi = spawn(
  process.execPath,
  [
    join(repository, "node_modules/.bin/pi"),
    "--offline",
    "--approve",
    "--no-skills",
    "--no-context-files",
    "--no-prompt-templates",
    "--theme",
    join(import.meta.dirname, "theme.json"),
    "--extension",
    repository,
    "--extension",
    join(import.meta.dirname, "extension.ts"),
    "--model",
    "faux/faux-1",
    "--thinking",
    "medium",
    "--session",
    session,
  ],
  {
    cwd: project,
    stdio: "inherit",
    env: {
      ...process.env,
      HOME: home,
      PI_CODING_AGENT_DIR: join(home, "agent"),
      PI_OFFLINE: "1",
      PATH: `${join(home, "bin")}:${process.env.PATH}`,
      SCREENSHOT_SCENE: name,
    },
  },
);

// Outlive Pi, so it can stop its tools and servers while it has a terminal.
process.on("SIGTERM", () => {
  pi.kill();
});
write("pid", String(process.pid));
