![Pi Presentable showing a folded turn with one failure, a word-level diff, image previews and a running test above an unsent draft.](./assets/presentable.png)

# Pi Presentable

**A conversation view for [Pi](https://pi.dev) that keeps your requests and Pi’s
replies in focus.**

Fold dozens of tool calls into one line, inspect a diff or search collapsed
results without leaving your draft. Presentable works in live and reopened
sessions.

Presentable changes only how Pi displays the conversation. It leaves your
messages and session history intact. If it can’t attach safely, it restores Pi’s
native view.

**Compatibility**

- **Pi:** Designed for 1.10.0+ and tested with 1.11.0. Older versions may work,
  but some features depend on Pi internals that change between releases.
- **Terminal:**
  - Presentable runs in fullscreen mode, Pi’s default since 1.0.0
  - Inline image previews need Kitty graphics and image display enabled in Pi.
  - **New since you left** needs a terminal that reports focus changes.

## Install

```sh
pi install npm:pi-presentable
```

To try it on your most recent conversation without installing it permanently:

```sh
pi -e npm:pi-presentable --continue
```

## Features

### Tool activity

- **Fold a completed turn’s activity** into a one-line **Work** summary with
  call counts, file counts and failures.
- **Expand individual calls or entire groups.** Reopening a group restores the
  results you had open.
- **Live status** shows active, failed and cancelled calls even in collapsed
  groups. Long-running Bash calls preview the latest output.
- **Word-level diffs** highlight small changes alongside old and new line
  numbers.
- **Syntax highlighting** for shell commands and code changes.
- **Codemode** separates the script, nested calls and output. Inspect individual
  calls for timing, cost and errors when Pi records them.

### Navigation and search

- **Scrollbar previews** let you jump between requests and final replies.
- **Search inside collapsed results.** Closing search keeps the selected match
  visible and restores the other folds.
- **Clickable guides** run alongside expanded results. Click anywhere on a guide
  to collapse the result without scrolling back to its heading.
- **Stable scrolling** keeps your place as new output arrives.
- **New since you left** marks the first new activity when you return.

### Markdown and themes

- **Adaptive reading width** gives code and tables more room than prose.
- **Long tables** alternate row colors. Wrapped rows get dividers.
- **Pi themes** carry through to messages, code and diffs. Nerd Font icons are
  optional.

### Copying and opening

- **Drag to copy** clean Markdown and code without layout padding, soft wraps,
  table borders or diff line numbers.
- **Copy Markdown, quotes, code, links and patches** directly. Bash commands and
  their output have separate copy actions.
- **Expandable thumbnails** for requests and tool results. Click an image to
  open the copy Pi recorded.
- **Open links, files and folders** in your preferred apps. The `↗` action opens
  the current file, even in an old session.

## Presenters

The core concept of Presentable is the **Presenter**. This is how Presentable
attempts to play nice with the Pi ecosystem and work well out of the box.

```text
Pi transcript             Presenter             Example output

                                                ╭─ ToolPresentation ─────────╮
Tool call and result ───▶ ToolPresenter ───────▶│ ▾ ± Edit app.css     +1 -1 │
                                                │ │ 8   - color: red;        │
                                                │ │   8 + color: blue;       │
                                                ╰────────────────────────────╯

Custom message ─────────▶ MessagePresenter ─╮
(in model context)                          │   ╭─ NoticePresentation ───────╮
                                            ├──▶│ ▸ Lint app.css    × failed │
Custom session entry ───▶ EntryPresenter ───╯   ╰────────────────────────────╯
(not in model context)
```

### How presenters are selected

```text
Transcript entry
  │
  ├─ Custom presenter (from another extension) ──╮
  ├─ Bundled presenter (if enabled) ─────────────┼──▶ Use the first match
  ├─ Built-in presenter ─────────────────────────╯
  │
  ╰─ No match
       │
       ├─ Can preserve content and controls ────────▶ Use generic presenter
       ╰─ Otherwise ────────────────────────────────▶ Fallback to Pi’s native rendering
```

### Generic and dedicated presenters

The **generic presenter** adds grouping, folding and navigation without
requiring changes to the tool or extension. Each tool keeps its own formatting
and controls.

A **dedicated presenter** can also use the underlying data to format results and
add actions. For example, the Edit presenter shows a word-level diff and lets
you copy the patch. The Codemode presenter lets you inspect each nested call
individually.

### What’s included

Presentable ships with two kinds of dedicated presenters:

- **Built-in presenters** handle Pi’s standard tools automatically.
- **[Bundled presenters](#bundled-presenters)** target specific tools from
  third-party extensions. You enable them individually.

### Custom presenters

You can [create custom presenters](#creating-presenters) using the same
[public API](./PRESENTERS.md) as Presentable’s built-in and bundled presenters.

- **For an extension you use**, write a standalone Pi extension to customize how
  its tools, messages or session entries appear. You don’t need to modify the
  original extension.
- **For an extension you maintain**, ship the presenter alongside your Pi
  renderer. Anyone using both extensions gets the presenter automatically.
  Without Presentable, Pi uses your renderer as usual.

## Commands

- **`/presentable`** to enable or disable presentable
- **`/presentable-settings`** to open the settings panel

## Keyboard shortcuts

| Shortcut                             | Action                                             |
| ------------------------------------ | -------------------------------------------------- |
| **Conversation (normal view)**       |                                                    |
| `Ctrl+Alt+↑` / `Ctrl+Alt+↓`          | Jump between requests and final replies            |
| `Ctrl+Shift+F`                       | Search the conversation, including folded results  |
| `Ctrl+O`                             | Expand all or restore previous folds               |
| `Ctrl+End`                           | Resume following new output                        |
| `Alt+I`                              | Inspect the conversation                           |
| **Inspection**                       |                                                    |
| `Esc` or `Alt+I`                     | Return to the normal conversation view             |
| `↑` / `↓`                            | Move between messages and headings                 |
| `←`                                  | Collapse or move to the parent                     |
| `→`                                  | Expand or move to the first child                  |
| `Enter`                              | Toggle a heading or jump to the start of a message |
| `Tab`                                | Cycle through available actions                    |
| `C`                                  | Copy the selected item                             |
| **Search**                           |                                                    |
| `Esc`                                | Close search and keep the match in view            |
| `↑`, `Shift+Enter` or `Ctrl+Shift+G` | Previous match                                     |
| `↓`, `Enter` or `Ctrl+G`             | Next match                                         |

On Windows and WSL, use `Ctrl+F` instead of `Ctrl+Shift+F`.

### Customize shortcuts

Edit `~/.pi/agent/keybindings.json`, then run `/reload`. Use a single key, a
list of keys or `[]` to disable a binding.

```json
{
  "presentable.search.toggle": "alt+s",
  "presentable.inspection.toggle": ["alt+i", "f4"],
  "presentable.inspection.next": "j",
  "presentable.inspection.previous": "k"
}
```

Presentable shortcuts supplement Pi’s built-in shortcuts. For example, `Alt+S`
now opens search alongside `Ctrl+Shift+F` (`Ctrl+F` on Windows and WSL).

<details>
<summary>All keybindings and defaults</summary>

| Presentable binding                 | Default         | Equivalent Pi binding          |
| ----------------------------------- | --------------- | ------------------------------ |
| `presentable.previousTurn`          | `ctrl+alt+up`   | —                              |
| `presentable.nextTurn`              | `ctrl+alt+down` | —                              |
| `presentable.expandAll`             | —               | `app.tools.expand`             |
| `presentable.latest`                | —               | `tui.altScreen.bottom`         |
| `presentable.inspection.toggle`     | `alt+i`         | —                              |
| `presentable.inspection.exit`       | `escape`        | —                              |
| `presentable.inspection.previous`   | `up`            | —                              |
| `presentable.inspection.next`       | `down`          | —                              |
| `presentable.inspection.collapse`   | `left`          | —                              |
| `presentable.inspection.expand`     | `right`         | —                              |
| `presentable.inspection.activate`   | `enter`         | —                              |
| `presentable.inspection.nextAction` | `tab`           | —                              |
| `presentable.inspection.copy`       | `c`, `shift+c`  | —                              |
| `presentable.search.toggle`         | —               | `tui.altScreen.search`         |
| `presentable.search.exit`           | —               | `tui.altScreen.searchClose`    |
| `presentable.search.previous`       | `up`            | `tui.altScreen.searchPrevious` |
| `presentable.search.next`           | `down`          | `tui.altScreen.searchNext`     |

`[]` disables only the named binding. For example, setting
`"presentable.search.next": []` disables `↓` but keeps Pi’s `Enter` and
`Ctrl+G`. If both bindings use the same key, Pi handles it once.

</details>

## Configuration

For each setting, the first valid value wins:

```text
 Priority
  [High]
    │
    ├─ Environment       PI_PRESENTABLE_*
    │
    ├─ Trusted project   .pi/pi-presentable.json
    │
    ├─ Global            ~/.pi/agent/pi-presentable.json
    │
    ├─ Defaults          Built into Presentable
    │
  [Low]
```

The project path is relative to Pi’s working directory. The global file lives in
Pi’s agent directory, normally `~/.pi/agent`.

| JSON key                                             | Default  | Accepted values                      | Environment variable                        |
| ---------------------------------------------------- | -------- | ------------------------------------ | ------------------------------------------- |
| `reading.width`                                      | 88       | `20–1000` columns or `full`          | `PI_PRESENTABLE_READING_WIDTH`              |
| `tools.groups.defaultState`                          | expanded | `expanded`, `collapsed`              | `PI_PRESENTABLE_TOOLS_GROUPS_DEFAULT_STATE` |
| `images.compact.rows`                                | 3        | `0–100` (0 shows only the count)     | `PI_PRESENTABLE_IMAGES_COMPACT_ROWS`        |
| `images.expanded.rows`                               | 8        | `1–100`, at least the compact height | `PI_PRESENTABLE_IMAGES_EXPANDED_ROWS`       |
| `icons.style`                                        | unicode  | `unicode`, `nerd`                    | `PI_PRESENTABLE_ICONS_STYLE`                |
| [`presenters.<package>.<tool>`](#bundled-presenters) | false    | `true`, `false`                      | —                                           |

> [!NOTE]
> `PI_NERD_FONTS=1` changes the icon default to `"nerd"`. Any explicit
> `icons.style` setting takes precedence.

**Example settings file**:

```json
{
  "reading.width": 100,
  "tools.groups.defaultState": "collapsed"
}
```

### Bundled presenters

Presentable includes optional presenters for third-party tools. These are
disabled by default. Enable them individually through `/presentable-settings` or
your settings file.

#### RPIV - Ask User Question

Displays questions alongside your answers, previews and notes.

- **Package:**
  [`@juicesharp/rpiv-ask-user-question`](https://www.npmjs.com/package/@juicesharp/rpiv-ask-user-question).
- **Tool**: `ask_user_question`

Setting key:

```json
{
  "presenters.@juicesharp/rpiv-ask-user-question.ask_user_question": true
}
```

Leave this disabled if another extension provides `ask_user_question`.

### Opening files and links

```text
Action                     Target

Click a thumbnail      ──▶ Recorded image       ──╮
Click ↗ on a file      ──▶ Current file on disk ──┤
Click ↗ on a directory ──▶ Directory on disk    ──┤
Click a Markdown link  ──▶ Link destination     ──┤
                                                  │
                                                  ▼
                                               Opener
                                                  │
                                ╭─────────────────┴─────────────────╮
                                ▼                                   ▼
                         TERMINAL_OPENER                      Default opener
                            (when set)                          (otherwise)
```

Presentable opens a recorded image by saving it to a private temporary file.

By default, Presentable uses Pi’s native link handling or your system’s default
application. To override how all four targets open, set `TERMINAL_OPENER` to a
POSIX shell command that takes the URL or absolute path as `"$1"`.

For example, on macOS, open each target in its default app without taking focus
from Pi:

```sh
export TERMINAL_OPENER='open -g "$1"'
```

## Extension conflicts

**“Another extension may interfere with Presentable”** means another extension
may also control how Pi draws the transcript or handles input. Presentable stays
active. If the display or controls misbehave, switch to Pi’s view with
`/presentable native` to compare.

## Creating presenters

A custom presenter can show a subagent’s name and live call count in the tool
heading while keeping the tool’s existing controls.

- [Customize an existing tool](./PRESENTERS.md#in-a-standalone-extension) with a
  standalone Pi extension.
- [Ship a presenter with your own extension](./PRESENTERS.md#in-your-own-extension)
  alongside its Pi renderer. Without Presentable, Pi uses the renderer as usual.
- [Contribute a bundled presenter](./PRESENTERS.md#contribute-a-bundled-presenter)
  for a third-party tool.

See the [presenter guide](./PRESENTERS.md) for registration and examples. The
presenter API may change between releases before 1.0.
