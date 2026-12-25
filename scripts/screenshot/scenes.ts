import type {JsonObject} from "@earendil-works/pi-ai";
import type {History} from "./history.ts";
import type {Terminal} from "./terminal.ts";

type Scene = {
  columns: number;
  rows: number;
  readingWidth: number;
  light?: boolean;
  /** Writes the conversation Pi reopens. */
  record: (history: History) => void | Promise<void>;
  /** The model's turns after the first new prompt. The last call never ends. */
  replies?: {text?: string; calls: [string, JsonObject][]}[];
  /** Brings Pi to the moment to show. */
  play: (pi: Terminal) => Promise<void>;
};

const GALLERY_CSS = "src/gallery/gallery.css";
const CARD = "src/components/PrintCard.tsx";

/** The files of the made-up project Pi works in. */
export const PROJECT = {
  [CARD]: `export const PrintCard = ({ src }: Props) => (
  <a href="/prints">
    <img src={src} className="tile" />
  </a>
)
`,
  "scripts/previews.ts": `const preview = await sharp(source)
  .resize({ width: 800 })
  .png({ quality: 100 })
  .toBuffer()
`,
  "src/gallery/Grid.tsx": "export const Grid = () => <ul />\n",
  "src/gallery/Lightbox.tsx": "export const Lightbox = () => <dialog />\n",
  "src/gallery/catalog.ts": "export const catalog = []\n",
  "src/gallery/Gallery.tsx": "export const Gallery = () => <Grid />\n",
  [GALLERY_CSS]: `.print {
  aspect-ratio: 4 / 3;
  height: 100%;
  object-fit: cover;
}
`,
  "print.css": ".print {\n  height: 100%;\n}\n",
};
const FILES = Object.keys(PROJECT);

// ─── Shared conversation ───

function recordLaunch(history: History) {
  const read = (count: number) =>
    FILES.slice(0, count).map((file) => history.read(file));
  history.ask("Build a gallery for the new prints.");
  history.work("", ...read(6));
  history.answer("It’s live at `/prints`.");
  history.ask("Let people zoom in on the paper.");
  history.work("", ...read(4));
  history.answer("Click a print to zoom in.");
}

async function recordReview(history: History) {
  const failed = history.bash(
    "pnpm test:visual --browser=safari",
    11_200,
    "1 failed",
  );
  failed.result.isError = true;

  history.ask("Can we ship the new gallery today?");
  history.work("", ...FILES.slice(0, 7).map((file) => history.read(file)));
  history.work(
    "The grid is ready. I’ll check it in every browser.",
    await history.edit(
      "scripts/previews.ts",
      ".png({ quality: 100 })",
      ".webp({ quality: 84 })",
    ),
    await history.edit(CARD, 'className="tile"', 'className="print"'),
    history.bash("pnpm build", 4120, "✓ built in 3.98s"),
    history.bash("pnpm test:visual --browser=chrome", 9310, "12 passed"),
    history.bash("pnpm test:visual --browser=firefox", 9840, "12 passed"),
    failed,
    history.bash("git status --short", 14, " M scripts/previews.ts"),
  );
  history.answer(
    "**Not yet.** Safari crops the prints. Chrome and Firefox pass.",
  );
}

/** Clicks each open turn's guide until every turn is one line. */
async function foldTurns(pi: Terminal) {
  for (;;) {
    const before = await pi.settle();
    const y = before.findLastIndex((row) => row[1] === "│");
    if (y < 0) return;
    pi.click({x: 1, y});
    await pi.waitUntil("a turn to fold", (screen) =>
      screen.join("\n") === before.join("\n") ? undefined : true,
    );
  }
}

// ─── Scenes ───

const theme: Scene = {
  columns: 35,
  rows: 22,
  readingWidth: 31,
  async record(history) {
    history.ask("Fix the crop.");
    history.work(
      "",
      history.read("print.css"),
      await history.edit("print.css", "height: 100%;", "height: auto;"),
      history.bash("pnpm test", 4100, "12 passed"),
    );
  },
  async play(pi) {
    await pi.settle();
    pi.click(await pi.waitFor("± Edit"));
    await pi.waitFor("height: auto");
  },
};

export const SCENES = {
  conversation: {
    columns: 84,
    rows: 45,
    readingWidth: 70,
    async record(history) {
      recordLaunch(history);
      await recordReview(history);
    },
    replies: [
      {
        text: "Safari makes each tile taller, so `cover` crops the print. I’ll fit it instead.",
        calls: [
          ["read", {path: GALLERY_CSS}],
          [
            "edit",
            {
              path: GALLERY_CSS,
              edits: [
                {
                  oldText: "height: 100%;\n  object-fit: cover;",
                  newText: "height: auto;\n  object-fit: contain;",
                },
              ],
            },
          ],
        ],
      },
      {
        calls: [
          ["mcp__browser__screenshot", {browser: "safari", page: "/prints"}],
          [
            "subagent",
            {
              agent: "reviewer",
              task: "Look for other pages that use this rule",
            },
          ],
        ],
      },
      {calls: [["bash", {command: "pnpm test:visual --browser=all"}]]},
    ],
    async play(pi) {
      await pi.waitFor("Not yet");
      await foldTurns(pi);
      pi.type("Fix Safari and run the checks again.\r");
      await pi.waitFor("❯ Fix Safari");

      // The terminal reports losing focus, then regaining it.
      pi.type("\u001B[O");
      await pi.waitFor("--browser=all");
      pi.type("\u001B[I");
      await pi.waitFor("New since you left");

      pi.click(await pi.waitFor("± Edit"));
      await pi.waitFor("object-fit: contain");
      pi.type("If Safari passes, open a PR");

      // The Copy button sits left of the change counts.
      const counts = await pi.waitFor("+2 −2");
      pi.hover({x: counts.x - 3, y: counts.y});
      await pi.waitFor("Click to copy patch");
      await pi.waitFor("running 6s");
    },
  },
  tools: {
    columns: 35,
    rows: 26,
    readingWidth: 31,
    record(history) {
      history.ask("Is the fix safe?");
      history.answer("I’ll check.");
    },
    replies: [
      {
        calls: [
          ["web_search", {query: "aspect-ratio"}],
          ["subagent", {agent: "reviewer"}],
          ["mcp__issues__close", {id: 42}],
        ],
      },
      {calls: [["bash", {command: "pnpm test"}]]},
    ],
    async play(pi) {
      await pi.waitFor("I’ll check.");
      pi.type("Check it.\r");
      await pi.waitFor("running");
      pi.click(await pi.waitFor("Subagent"));
      await pi.waitFor("running 3s");
    },
  },
  jump: {
    columns: 35,
    rows: 24,
    readingWidth: 31,
    async record(history) {
      recordLaunch(history);
      await recordReview(history);
      history.ask("Fix Safari and check again.");
      history.work("", ...FILES.slice(0, 3).map((file) => history.read(file)));
      history.answer("**Fixed.** All 36 checks pass.");
    },
    async play(pi) {
      await pi.waitFor("Fixed.");
      await foldTurns(pi);
      const screen = await pi.settle();
      const first = screen.findIndex((row) => /[^ │┃█]$/u.test(row));
      pi.hover({x: (screen[0]?.length ?? 0) - 1, y: first});
      await pi.waitFor("╭");
    },
  },
  markdown: {
    columns: 35,
    rows: 24,
    readingWidth: 31,
    record(history) {
      history.ask("How much smaller are they?");
      history.answer(`## Smaller files

| Print | Before | After |
| --- | ---: | ---: |
| Sunset | 1.0 MB | 35 KB |
| Summit | 1.0 MB | 38 KB |
| Aurora | 1.2 MB | 46 KB |
| Harbor | 0.9 MB | 31 KB |
| Dunes | 1.1 MB | 40 KB |
| Fjord | 1.3 MB | 47 KB |`);
    },
    async play(pi) {
      await pi.waitFor("Fjord");
    },
  },
  copy: {
    columns: 46,
    rows: 13,
    readingWidth: 40,
    record(history) {
      history.ask("What did you change?");
      history.answer(`**Fixed** in \`gallery.css\`:

- Tiles use \`contain\`
- Height is now \`auto\`
- Zoom is **unchanged**`);
    },
    async play(pi) {
      await pi.settle();
      const start = await pi.waitFor("Fixed");
      const last = await pi.waitFor("unchanged");
      pi.drag(start, {x: last.x + "unchanged".length, y: last.y});
      await pi.waitFor("Copied!");

      // Clear Pi's inverted selection, which would dominate the image.
      pi.click({x: 2, y: 0});
      await pi.waitUntil("the notice to clear", (screen) =>
        screen.some((row) => row.includes("Copied!")) ? undefined : true,
      );
    },
  },
  dark: theme,
  light: {...theme, light: true},
} satisfies Record<string, Scene>;

export type SceneName = keyof typeof SCENES;

export function findScene(name: string | undefined): Scene {
  const scene = Object.entries(SCENES).find(([key]) => key === name)?.[1];
  if (!scene) throw new RangeError(`Unknown scene: ${name}`);
  return scene;
}
