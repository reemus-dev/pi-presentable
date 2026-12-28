# Presenters for Pi extensions

A **presenter** handles one type of Pi entry and returns a **presentation** that
describes what to show. Presentable handles grouping, folding, selection, Copy
and Open.

```text
From Pi                Your function       Return value

Tool call       ─┐
Custom message  ─┼───▶ Presenter ────────▶ Presentation
Session entry   ─┘
```

- **Concepts:** [Anatomy of a tool call](#anatomy-of-a-tool-call) ·
  [Types of presenters](#types-of-presenters)
- **Guide:** [Create](#creating-a-presenter) ·
  [Register](#registering-presenters) ·
  [Extend](#extending-an-existing-presenter) ·
  [Contribute](#contribute-a-bundled-presenter)
- **Reference:** [Presenter API](#api-reference) ·
  [Troubleshooting](#troubleshooting)

## Anatomy of a tool call

A presentation has a **heading** and an optional **body**. Here’s how
Presentable’s built-in presenter displays `read` with `{path: "src/index.ts"}`.

**Heading:** The file path appears as the _target_.

```text
    icon label  target
     │    │       │
     ▼    ▼       ▼
   ▸ ≡   Read   src/index.ts
```

**Body:** Expanding the call reveals the file contents.

```text
   ▾ ≡   Read   src/index.ts
   │ import {start} from "./server.js";
   │ start();
```

## Types of presenters

Presenters can only describe items Pi already displays.

| Presenter          | Describes                  | Returns              |
| ------------------ | -------------------------- | -------------------- |
| `ToolPresenter`    | A tool call and its result | `ToolPresentation`   |
| `MessagePresenter` | A custom message           | `NoticePresentation` |
| `EntryPresenter`   | A custom session entry     | `NoticePresentation` |

Messages and entries both appear as **notices**:

- **Messages** enter the model’s context. Use `display: true` to show them.
- **Entries** stay out of the model’s context. Use `pi.registerEntryRenderer` to
  provide visible content.

## Creating a presenter

Choose what to reuse:

- **Pi’s renderer:** Supply your own heading and keep the tool’s body and
  interactive controls.
- **Another presenter:** [Extend it](#extending-an-existing-presenter) to change
  just one field, such as the icon.

### Tool call

Read uses the file path as its target. For a `build` tool, use the project name:

```ts
import type {ToolPresenter} from "pi-presentable/api";

const build: ToolPresenter = ({args}) => {
  if (typeof args.project !== "string") return;

  return {icon: "◆", label: "Build", target: args.project};
};
```

- **Arguments:** Return early if the shape differs. Other extensions or older
  sessions might use the same tool name.
- **Heading:** `{project: "web"}` becomes `▸ ◆ Build web`. Presentable adds the
  duration when available.
- **Body:** Omit `detail` to keep Pi’s body. To [replace it](#body), add a field
  such as `detail: {kind: "text", text: summary}`.

### Custom message

After the build, the extension sends a `build-report` message:

- `content` holds a Markdown report safe to display as written.
- `details` is `true` if the checks passed and `false` if they failed.

Show the outcome with the preceding tool group and the report on expansion:

```ts
import type {MessagePresenter} from "pi-presentable/api";

const report: MessagePresenter = ({content, details, native}) => {
  if (!native.hasRenderer) return;
  if (typeof content !== "string" || typeof details !== "boolean") return;

  return {
    label: "Build checks",
    target: "Compiler",
    check: "turn",
    outcome: details ? "passed" : "failed",
    detail: {kind: "markdown", text: content},
  };
};
```

- **Custom renderer:** This example replaces its body with the Markdown report.
- **No custom renderer:** The first guard declines the message. For a
  heading-only presenter, remove that guard and omit `detail` to keep Pi’s
  Markdown transformations.

### Custom session entry

The extension records the output path in a visible `build-report` session entry:

```ts
import type {EntryPresenter} from "pi-presentable/api";

const artifact: EntryPresenter = ({data}) => {
  if (typeof data !== "string") return;

  return {
    label: "Artifact",
    target: {kind: "path", text: data},
    openPath: data,
  };
};
```

- `target` displays the path in the heading.
- `openPath` lets the reader open it.

## Registering presenters

Add this code after the three presenters above:

```ts
import type {RegisterIntegration} from "pi-presentable/api";
import type {ExtensionAPI} from "@earendil-works/pi-coding-agent";

export default function builds(pi: ExtensionAPI) {
  pi.events.on("presentable:register:v1", (payload) => {
    const register = payload as RegisterIntegration;
    register("example/builds", (api) => {
      api.presentTool("build", build);
      api.presentMessage("build-report", report);
      api.presentEntry("build-report", artifact);
    });
  });
}
```

- **`register`** is the event payload. Pass it a unique ID and a callback.
- **`api`** matches tools by name and notices by `customType`. Messages and
  entries match independently, so both can use `build-report`.

### In your own extension

1. Add the type imports and presenters to your extension.
2. Put the `pi.events.on` listener inside your existing extension factory.
3. Keep interactive controls in your Pi renderers so they work in both views.

- **Runtime:** Pi erases type imports. Without Presentable, the listener stays
  idle.
- **Editor support:** Run `npm install --save-dev pi-presentable` in your
  project.

### In a standalone extension

To add a presenter for another extension’s `build` tool:

1. Combine the [tool presenter](#tool-call) and
   [registration example](#registering-presenters) in
   `~/.pi/agent/extensions/presenters.ts`.
2. Keep only the `api.presentTool` line inside the `register` callback.
3. Run `/reload` in Pi. With Presentable active, look for `◆ Build web` on a
   call with `project: "web"`.

Presentable matches by tool name, not package. Check the arguments and preserve
the original renderer’s redactions.

## Extending an existing presenter

Change the Bash icon without losing command highlighting or Copy actions:

```text
Before   ▸ > Bash  npm test
After    ▸ $ Bash  npm test
```

### How Presentable selects a presenter

```text
Custom presenters → Enabled bundled presenters → Built-ins
```

Within each group, the last registration runs first.

| Presenter action      | Result                                     |
| --------------------- | ------------------------------------------ |
| Return `undefined`    | Presentable tries the next presenter       |
| Return a presentation | Presentable uses it without merging fields |
| Call `next()`         | You get the next match or `undefined`      |

If everyone declines, Presentable groups Pi’s visible content when it can
preserve the controls. Otherwise Pi renders the card.

### Using `next()`

Returning `{icon: "$"}` alone replaces Bash’s entire presentation. Instead,
spread the result of `next()` first, then override `icon`.

Save this extension as `~/.pi/agent/extensions/bash-icon.ts` and run `/reload`:

```ts
import type {RegisterIntegration} from "pi-presentable/api";
import type {ExtensionAPI} from "@earendil-works/pi-coding-agent";

export default function bashIcon(pi: ExtensionAPI) {
  pi.events.on("presentable:register:v1", (payload) => {
    const register = payload as RegisterIntegration;
    register("example/bash-icon", (api) => {
      api.presentTool("bash", (_call, next) => {
        const base = next();
        return base && {...base, icon: "$"};
      });
    });
  });
}
```

- **No match:** This example declines too. To supply an icon anyway, return
  `{...next(), icon: "$"}` instead.
- **Repeated calls:** `next()` reuses the result.

## API reference

[Public types](src/api.ts) · [Built-in examples](src/presenters/builtin.ts)

Releases before 1.0 may break the presenter API.

### Registration

`presentable:register:v1` fires once per TUI session before mounting. Switching
views keeps registrations.

- **Listener:** Subscribe in the extension factory before `session_start`. Call
  `register(id, install)` synchronously.
- **`id`:** Use a unique ID of up to 128 characters. Reserve `presentable/` for
  built-in and bundled presenters.
- **`install(api)`:** Register all presenters before returning.

Each method accepts one exact name or an array of names:

| Method                                 | Matches                           |
| -------------------------------------- | --------------------------------- |
| `api.presentTool(names, presenter)`    | Tool name                         |
| `api.presentMessage(types, presenter)` | Custom message `customType`       |
| `api.presentEntry(types, presenter)`   | Custom session entry `customType` |

- `api.icons` supplies Unicode glyphs.
- `api.text(content)` extracts text blocks and strips terminal controls.

### Presenter inputs

Treat inputs as read-only snapshots. Presentable can cache the result until
inputs change.

- **`details` and `data`:** Use plain objects and arrays. Snapshots omit
  callbacks, accessors and class instances.
- **Content blocks:** `type` and optional `text`, never image bytes.
- **Return values:** Return plain data synchronously. Don’t run tools, read
  files, mutate state or depend on the current time.

### Heading

| Field            | Purpose                                             |
| ---------------- | --------------------------------------------------- |
| `label`          | Nonblank title                                      |
| `icon`           | One-cell glyph or `""` to hide it                   |
| `color`          | Pi foreground color token                           |
| `target`         | Text beside the label. Defaults to Pi’s target      |
| `expandedTarget` | Target when open. Use `""` to hide a repeated value |
| `note`           | Right-aligned text on success                       |

- **Targets:** Use plain text, `{kind: "path", text}` or
  `{kind: "code", text, language?}`.
- **Right edge:** Status until success, then diff counts, `note` or duration, in
  that order.

### Body

| `detail.kind`   | Body                                                 |
| --------------- | ---------------------------------------------------- |
| `native`        | Pi’s body and controls. Default if you omit `detail` |
| `native-result` | Pi’s result without the call (tools only)            |
| `none`          | No body                                              |
| `text`          | Plain text with optional `tone: "error"`             |
| `markdown`      | Formatted Markdown                                   |
| `code`          | Add `path` for line numbers and language detection   |
| `fields`        | Aligned labels and values                            |
| `diff`          | `added`, `removed`, `context` and `gap` lines        |

- **Custom body:** Supply both `label` and `target` to replace a tool body
  without relying on Pi’s heading. Preserve the renderer’s redactions.
- **Native result:** Supply unwrapped `source` for drag selection. Set
  `compact: true` to keep warnings under folded images.

### Copy and Open

| `copy`           | Effect                                  |
| ---------------- | --------------------------------------- |
| Omitted          | Use safe defaults when available        |
| `[]`             | Disable Copy actions                    |
| Array of sources | Offer up to eight `{label, text}` pairs |

- **Source type:** Optionally set `kind` to `"command"` or `"script"`.
- **Exact text:** Offer only safe sources. Label excerpts and supply patches
  explicitly.

**`openPath`** points to a file or directory independently of `target`:

- Relative paths use the session working directory.
- Tools require complete arguments and a `running`, `done` or `failed` state.

### Tool activity

| Input             | Meaning                                                 |
| ----------------- | ------------------------------------------------------- |
| `argsComplete`    | Pi has supplied all arguments                           |
| `result`          | Tool output, if available                               |
| `isPartial`       | Pi hasn’t finalized the result, even after interruption |
| `state`           | Current status or final outcome                         |
| `native.label`    | Label from the tool definition                          |
| `native.isStock`  | Presentable verified Pi’s stock renderer                |
| `native.liveDiff` | Pending stock Edit preview, if available                |

| Presentation field | Purpose                                             |
| ------------------ | --------------------------------------------------- |
| `failure`          | Explain a failed call                               |
| `cancelled: true`  | Mark a failed call as cancelled                     |
| `timeoutSeconds`   | Report the configured timeout                       |
| `changedFiles`     | List paths changed by a successful call or activity |

Work counts distinct paths in `changedFiles`. Presentable resolves them against
the call’s working directory without following symlinks.

### Nested activity

Each item in `children` needs a `label` and a stable `key` unique among
siblings. Use a fresh object for each child. Nest up to eight levels.

- **`activity`:** Supply `state` and, if known, `durationMs` and `cost` in USD.
  Presentable appends the cost to the note.
- **`section`:** Descendants determine status. Omit `target` to show the
  activity count and any positive total cost. Only one section can request
  `resultImages`.

### Notices and checks

| Setting             | Placement                                 |
| ------------------- | ----------------------------------------- |
| No `check`          | Stays visible when Work folds             |
| `check: "turn"`     | Joins an immediately preceding tool group |
| `check: "response"` | Stays where you emit it                   |

- **Ordinary notices:** If you omit `outcome`, only a leading failure mark in an
  inherited target implies failure. Use `"neutral"` to prevent that.
- **Checks:** Set `outcome` to `"passed"` or `"failed"`. Checks don’t count as
  calls. The Work heading reports only failed checks.
- **Response checks:** Emit after the final reply to stay visible when Work
  folds.

## Troubleshooting

- **Nothing registered.** Check for duplicate IDs or late registration. If an
  installer throws, returns a promise or registers an invalid presenter,
  Presentable discards that installation.
- **Pi shows the original card.** Check for partial non-text results, unverified
  image layouts or native controls Presentable can’t safely preserve.
- **Presentable skips a presenter.** Check for exceptions, async returns,
  unknown fields, cycles or other invalid descriptions.
- **Expansion fails.** Presentable shows Pi’s card or marks nested detail
  unavailable.

**Reading warnings**

- Follow the field path, e.g. `/children/0/label`.
- Presentable waits for active runs to settle and warns once per problem per
  integration per session.
- Warnings omit values and exception text for privacy. Pi extensions run as
  trusted code.

## Contribute a bundled presenter

Example: [Ask User Question](src/presenters/bundled/rpiv-ask-user-question.ts).

1. **Create** a `ToolPresenter` factory under `src/presenters/bundled/`. Use
   only the public API and existing dependencies. Decline incompatible calls
   even when the tool name matches.
2. **Register** `packageName`, `tool`, `label`, `description` and `create` in
   [the registry](src/presenters/bundled.ts). Each tool gets an opt-in setting,
   `presenters.<package>.<tool>`.
3. **Verify** the presentation live and after reopening the session.
