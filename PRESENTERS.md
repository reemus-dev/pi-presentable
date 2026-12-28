# Presenters for Pi extensions

Presentable already groups and folds most tool calls without extra code. Write a
**presenter** to customize the heading, body, Copy and Open actions or nested
activity.

A presenter is a function that receives data about one tool call, custom message
or session entry and returns a **presentation**, a plain object describing what
to show.

```text
    icon  label  target                       right edge
     │      │      │                               │
     ▼      ▼      ▼                               ▼
 ╭─────────────────────────────────────────────────────╮
 │ ▾ ◆    Build   web                             1.2s │ ◀ heading
 │ │ Compiled 42 modules                               │ ◀ body
 ╰─────────────────────────────────────────────────────╯
```

Every field in a tool presentation is optional. Supply just a heading to keep
Pi’s body and interactive controls.

Presentable handles layout, grouping, folding, navigation and selection.
Presenters can only describe content Pi already displays. They don’t change what
the model receives.

- **Guide:** [Create a presenter](#create-a-presenter) ·
  [Messages and entries](#present-messages-and-entries) ·
  [Extend a presenter](#extend-an-existing-presenter)
- **API reference:** [Registration](#registration) ·
  [Inputs and return values](#inputs-and-return-values) · [Heading](#heading) ·
  [Body](#body) · [Copy and Open](#copy-and-open) ·
  [Tool activity](#tool-activity) · [Nested activity](#nested-activity) ·
  [Notices and checks](#notices-and-checks)
- **Help:** [Troubleshooting](#troubleshooting) ·
  [Contribute a bundled presenter](#contribute-a-bundled-presenter)

## Create a presenter

### In a standalone extension

You can customize a tool without modifying the extension that provides it.
Suppose a `build` tool takes a project name. This presenter turns
`{project: "web"}` into the heading above and keeps the tool’s existing body.

Save this as `~/.pi/agent/extensions/build-presenter.ts`. Adapt the tool name,
argument and label to a tool you use.

```ts
import type {RegisterIntegration, ToolPresenter} from "pi-presentable/api";
import type {ExtensionAPI} from "@earendil-works/pi-coding-agent";

const build: ToolPresenter = ({args}) => {
  if (typeof args.project !== "string") return;

  return {icon: "◆", label: "Build", target: args.project};
};

export default function buildPresenter(pi: ExtensionAPI) {
  pi.events.on("presentable:register:v1", (payload) => {
    const register = payload as RegisterIntegration;

    register("example/builds", (api) => {
      api.presentTool("build", build);
    });
  });
}
```

Run `/reload` in Pi. With Presentable active, check the heading on a matching
call. Expand it to see the original body and controls.

- **Check the arguments.** Presentable matches tools by name, not package.
  Arguments can be incomplete while streaming or have a different shape in older
  sessions. Return `undefined` to decline calls you don’t recognize.
- **Preserve redactions.** Arguments and results can contain values the tool’s
  renderer hides. Keep those values out of headings, bodies and actions.

If the tool already has a presenter, [extend it](#extend-an-existing-presenter)
to keep its formatting and actions.

### In your own extension

Add the type imports and presenter to your extension. Put the `pi.events.on`
listener inside your existing extension factory. Choose a unique ID in place of
`example/builds`.

Keep interactive controls in your Pi renderer. It supplies the body when you
omit `detail` and draws the whole card for readers who don’t use Presentable.

Pi erases the type imports. Without Presentable, the listener stays idle. For
editor support and type checking, run this in your extension project:

```sh
npm install --save-dev pi-presentable
```

## Present messages and entries

Presentable displays custom messages and session entries as **notices**. They
look like tool calls but don’t count as calls.

|                            | Custom message       | Custom session entry       |
| -------------------------- | -------------------- | -------------------------- |
| Create with                | `pi.sendMessage`     | `pi.appendEntry`           |
| Enters the model’s context | Yes                  | No                         |
| Make visible in Pi         | `display: true`      | `pi.registerEntryRenderer` |
| Present with               | `api.presentMessage` | `api.presentEntry`         |

Presentable matches each kind of notice independently by `customType`. Add the
`api.presentMessage` and `api.presentEntry` calls below to the `register`
callback in the [tool example](#in-a-standalone-extension).

### Custom message

After a build, the extension sends a report. The boolean in `details` records
whether the type checks passed.

```ts
pi.sendMessage({
  customType: "build-report",
  content: "Found 2 type errors in `src/index.ts`.",
  display: true,
  details: false,
});
```

Show the outcome in the heading and keep Pi’s report on expansion:

```ts
api.presentMessage("build-report", ({details}) => {
  if (typeof details !== "boolean") return;

  return {
    label: "Checks",
    target: "types",
    check: "turn",
    outcome: details ? "passed" : "failed",
  };
});
```

```text
   ▸ Checks  types                              × failed
```

`check: "turn"` attaches the notice to the immediately preceding tool group. See
[Notices and checks](#notices-and-checks) for other placements.

### Custom session entry

To show the output path without sending it to the model, register a Pi entry
renderer for `build-artifact` and record the path with `pi.appendEntry`:

```ts
pi.appendEntry("build-artifact", "dist/app.zip");
```

Show the path in the heading and offer an Open action:

```ts
api.presentEntry("build-artifact", ({data}) => {
  if (typeof data !== "string") return;

  return {
    label: "Artifact",
    target: {kind: "path", text: data},
    openPath: data,
  };
});
```

`target` controls what readers see. `openPath` controls what they can open. You
can shorten or annotate a displayed path without changing its destination.

## Extend an existing presenter

Change the Bash icon while keeping command highlighting, output formatting and
Copy actions:

```text
Before   ▸ > Bash  npm test
After    ▸ $ Bash  npm test
```

Save this as `~/.pi/agent/extensions/bash-icon.ts`:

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

Run `/reload` in Pi. With Presentable active, look for `$` on the next Bash
call.

### What does `next()` do?

Presentable tries matching presenters in this order:

```text
Custom presenters → Enabled bundled presenters → Built-ins
```

Within each group, the last registration runs first. The first valid
presentation wins.

`next()` asks the remaining presenters for their first match. The example
spreads that presentation into a new object and overrides just the icon. If no
presenter accepts the call, the example declines it too.

**Presentable doesn’t merge presentations.** Returning `{icon: "$"}` alone would
skip the built-in Bash presenter and lose its specialized formatting and
actions.

| Goal                                              | What to return                                       |
| ------------------------------------------------- | ---------------------------------------------------- |
| Change the icon only if another presenter matches | `base && {...base, icon: "$"}` where `base = next()` |
| Set the icon even if no other presenter matches   | `{...next(), icon: "$"}`                             |
| Supply a heading and keep Pi’s body               | `{label: "Build", target: "web"}`                    |
| Supply your own body                              | A presentation with a [custom body](#body)           |
| Leave the call to another presenter               | `undefined`                                          |

Repeated calls to `next()` reuse the same result.

If all presenters decline, Presentable groups Pi’s visible content when it can
preserve the controls. Otherwise, Pi shows the original card. This generic
fallback isn’t part of `next()`.

## API reference

[Public types](src/api.ts) · [Built-in presenters](src/presenters/builtin.ts) ·
[Nested activity example](src/presenters/codemode.ts)

The presenter API may change between releases before 1.0.

### Registration

`presentable:register:v1` fires once per TUI session, before Presentable mounts.
Switching views preserves registrations.

1. Subscribe in your extension factory, before `session_start`.
2. Call `register(id, install)` synchronously.
3. Register all presenters before `install(api)` returns.

Use a unique ID of up to 128 characters, such as `example/builds` or
`@scope/package`. Presentable reserves the `presentable/` prefix for built-in
and bundled presenters.

Each registration method accepts one exact name or an array of names.

| Method                                 | Matches                    | Presenter type     |
| -------------------------------------- | -------------------------- | ------------------ |
| `api.presentTool(names, presenter)`    | Tool name                  | `ToolPresenter`    |
| `api.presentMessage(types, presenter)` | Message `customType`       | `MessagePresenter` |
| `api.presentEntry(types, presenter)`   | Session entry `customType` | `EntryPresenter`   |

The API also provides two formatting helpers:

- `api.icons` supplies Presentable’s Unicode tool icons.
- `api.text(content)` extracts text blocks and strips terminal controls.

### Inputs and return values

Every presenter receives a read-only snapshot and a
[`next()` function](#what-does-next-do).

| Presenter          | Input            | Returns              |
| ------------------ | ---------------- | -------------------- |
| `ToolPresenter`    | `ToolContext`    | `ToolPresentation`   |
| `MessagePresenter` | `MessageContext` | `NoticePresentation` |
| `EntryPresenter`   | `EntryContext`   | `NoticePresentation` |

- **Tools:** `name`, `args`, `cwd`, `result` and
  [execution state](#tool-activity).
- **Messages:** `customType`, `content`, `details` and `native.hasRenderer`.
- **Entries:** `customType` and `data`.

Return `undefined` to decline any input.

Presentable can reuse a presentation until its inputs change. Return plain data
synchronously. Don’t run tools, read files, mutate state or depend on the
current time.

- **Content blocks** expose `type` and optional `text`. Pi retains the image
  bytes.
- **`details` and `data`** should contain plain data. Snapshots omit callbacks,
  accessors and class instances.

Preserve the original renderer’s redactions in headings, bodies and actions.
Having access to a value doesn’t mean it’s safe to display or copy.

### Heading

Tools and notices share these fields:

| Field            | Purpose                                                            |
| ---------------- | ------------------------------------------------------------------ |
| `label`          | Nonblank title                                                     |
| `icon`           | One-cell glyph, or `""` to hide it                                 |
| `color`          | Pi foreground color token                                          |
| `target`         | Text beside the label. Defaults to Pi’s target                     |
| `expandedTarget` | Override the target while expanded. Use `""` to hide repeated text |
| `note`           | Right-aligned text on success                                      |

Choose the format of `target` and `expandedTarget` based on the content:

| Example                                              | Display                                                 |
| ---------------------------------------------------- | ------------------------------------------------------- |
| `"web"`                                              | Plain text                                              |
| `{kind: "path", text: "dist/web"}`                   | Shortens directories first to keep the filename visible |
| `{kind: "code", text: "npm test", language: "bash"}` | Highlights code on expansion. The language is optional  |

The right edge shows execution status until success. On success, diff counts
take precedence over `note`, which takes precedence over duration.

### Body

Omit `detail` to keep Pi’s body and controls. Set `detail.kind` to choose
another presentation.

| `kind`          | Body                                     | Additional fields            |
| --------------- | ---------------------------------------- | ---------------------------- |
| `native`        | Pi’s body and controls                   | —                            |
| `native-result` | Pi’s result without the call, tools only | `source?`, `compact?`        |
| `none`          | No body                                  | —                            |
| `text`          | Plain text                               | `text`, `tone?: "error"`     |
| `markdown`      | Formatted Markdown                       | `text`                       |
| `code`          | Code with optional syntax highlighting   | `text`, `language?`, `path?` |
| `fields`        | Aligned labels and values                | `rows`, `footer?`            |
| `diff`          | Numbered changes with context            | `path`, `lines`              |

For example, to replace the body with a summary:

```ts
return {
  label: "Build",
  target: "web",
  detail: {kind: "text", text: summary},
};
```

- **Tools:** Supply both `label` and `target` when replacing the body. Otherwise
  Presentable needs Pi’s heading and falls back to the original card if it can’t
  read it safely.
- **Messages:** `native.hasRenderer` tells you whether Pi is using a custom
  renderer. When it’s `false`, Pi applies Markdown transformations to the
  message. A replacement body skips those transformations.

Options for individual body formats:

- **`native-result`:** Supply the unwrapped visible output as `source` for drag
  selection. Set `compact: true` to keep native warnings under folded result
  images.
- **`code`:** Supply `path` for line numbers and language detection.
- **`fields`:** Each row has a `label` and `value`. Optional `title` and
  `detail` appear above and below the value.
- **`diff`:** Use `added`, `removed`, `context` and `gap` lines. The
  [public types](src/api.ts) define their line-number fields.

### Copy and Open

Use `copy` to control which sources readers can copy.

| `copy`           | Effect                             |
| ---------------- | ---------------------------------- |
| Omitted          | Offer safe defaults when available |
| `[]`             | Disable Copy actions               |
| Array of sources | Offer up to eight explicit actions |

```ts
return {
  copy: [
    {label: "command", kind: "command", text: command},
    {label: "output", text: output},
  ],
};
```

Each source supplies the exact clipboard text. Optionally set `kind` to
`"command"` or `"script"`.

Label partial sources as excerpts. Supply a patch explicitly if readers should
be able to copy it. Displayed diff lines alone don’t constitute a patch.

Use `openPath` to offer an Open action for a file or directory. Presentable
resolves relative paths against the session’s working directory.

For tools, Open requires complete arguments and a `running`, `done` or `failed`
state.

### Tool activity

A tool presenter receives the call’s `name`, `args` and working directory
(`cwd`), along with its current execution state.

| Input             | Meaning                                                              |
| ----------------- | -------------------------------------------------------------------- |
| `argsComplete`    | Pi has supplied all arguments                                        |
| `result`          | Recorded output, error flag, details and duration when available     |
| `isPartial`       | Pi hasn’t finalized the result. Interrupted calls can remain partial |
| `state`           | `queued`, `running`, `done`, `failed`, `cancelled` or `not run`      |
| `native.label`    | Label from the active tool definition                                |
| `native.isStock`  | Presentable verified Pi’s stock renderer                             |
| `native.liveDiff` | Pending stock Edit preview, when available                           |

Use these presentation fields to describe the outcome:

| Field             | Purpose                                   |
| ----------------- | ----------------------------------------- |
| `failure`         | Explain a failure in the folded heading   |
| `cancelled: true` | Treat a failed result as a cancellation   |
| `timeoutSeconds`  | Show the configured timeout on expansion  |
| `changedFiles`    | Report paths changed by a successful call |
| `children`        | Describe activity within the call         |

`failure` explains an existing failure. It doesn’t set the execution state.

**Work** groups the activity between a request and its final reply. Its heading
counts distinct paths from successful calls and nested activities. Presentable
resolves paths against the call’s working directory without following symlinks.

### Nested activity

Use `children` when a tool performs work that readers may want to inspect
separately.

```text
   ▾ Build   web
   │ ▾ Steps   2
   │ │ ▸ Compile   client
   │ │ ▸ Compile   server
```

Each child has a `kind`, a `label` and a stable `key` unique among its siblings.

| `kind`     | Use for                  | Status                   |
| ---------- | ------------------------ | ------------------------ |
| `activity` | An individual operation  | Supply `state`           |
| `section`  | A group of related items | Derived from descendants |

- **Activities** can report `durationMs`, `cost` in USD, `failure`,
  `timeoutSeconds` and `changedFiles`. Presentable appends the cost to the note.
- **Sections** show the descendant activity count and any positive total cost
  unless you supply a `target`. Set `resultImages: true` on one section to place
  the parent’s result images there.

Children support heading fields, Copy actions and structured bodies (`text`,
`markdown`, `code`, `fields` and `diff`).

Use a fresh object for each child. Nest up to eight levels. Stable keys let
Presentable preserve fold choices as the activity changes.

### Notices and checks

A **check** is a [notice](#present-messages-and-entries) that reports whether
something passed. Set `check` to choose its placement.

| Setting             | Placement                                  |
| ------------------- | ------------------------------------------ |
| Omit `check`        | Standalone notice, visible when Work folds |
| `check: "turn"`     | Joins an immediately preceding tool group  |
| `check: "response"` | Stays where you emit it                    |

A response check emitted during Work can fold with it. Emit it after the final
reply to keep it visible.

**Checks require an explicit `outcome` of `"passed"` or `"failed"`.** They don’t
count as tool calls. The Work heading reports failed checks only.

For ordinary notices, `outcome` is optional. If you omit it, Presentable infers
failure only from a leading failure mark in a target inherited from Pi. Set
`outcome: "neutral"` to prevent that inference.

## Troubleshooting

| Symptom                       | What to check                                                                                                      |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Nothing registered            | Subscribe before `session_start`. Check for duplicate IDs, invalid names and asynchronous registration.            |
| A presenter never runs        | Check the exact tool name or `customType`. A higher-priority presenter may have accepted the input first.          |
| Presentable skips a presenter | Check for exceptions, promises, unknown fields, invalid values or cycles.                                          |
| Pi shows the original card    | Check for partial non-text results, unfamiliar image layouts or native controls Presentable can’t safely preserve. |
| Expansion fails               | Check the body description. Presentable falls back to Pi’s card or marks nested detail unavailable.                |

Registration succeeds or fails as a unit. If an installer throws, returns a
promise or registers an invalid presenter, Presentable discards all
registrations from that installation.

### Reading warnings

Warnings take the form `Presentable: <id>: <reason>`. When possible, the reason
includes the field path. For example, `/children/0/label` points to the first
child’s label.

Warnings appear after active work settles, once per problem per integration per
session. They omit input values and exception text for privacy. Pi extensions
still run as trusted code.

## Contribute a bundled presenter

Bundled presenters let readers opt into specialized presentations for
third-party tools.

See [Ask User Question](src/presenters/bundled/rpiv-ask-user-question.ts) for an
example.

1. **Create a `ToolPresenter` factory** under `src/presenters/bundled/`. Use
   only the public API and existing dependencies. Decline incompatible calls
   even when the tool name matches.
2. **Add the presenter to the [registry](src/presenters/bundled.ts).** Supply
   `packageName`, `tool`, `label`, `description` and `create`. Each tool gets
   its own opt-in setting, `presenters.<package>.<tool>`.
3. **Verify the presentation** during live execution and after reopening the
   session. Check that readers can still inspect the result and use the tool’s
   controls.
