![Pi Presentable showing a folded turn with one failure, a word-level diff, image previews and a running test above an unsent draft.](./assets/presentable.png)

# Pi Presentable

**A conversation view for [Pi](https://pi.dev) that keeps your requests and Pi’s
replies in focus.**

Follow tool calls as they run. Once Pi replies, you can fold the turn’s work
into one line that still shows failures. Search folded results or inspect a diff
without leaving your draft.

Presentable works in live and reopened sessions. Your messages, session history
and what the model receives stay the same.

[Install](#install) · [Features](#features) · [Presenters](#presenters) ·
[Commands](#commands) · [Shortcuts](#keyboard-shortcuts) ·
[Configuration](#configuration) · [Troubleshooting](#troubleshooting)

## Install

Presentable requires **fullscreen** mode, Pi’s default under `/settings` → **TUI
mode**. It’s designed for Pi 1.10.0 and later and tested with **1.11.0**. Some
features depend on Pi internals that can change between releases.

**Try it once** on your most recent session in the current directory, without
adding Presentable to your Pi settings:

```sh
pi -e npm:pi-presentable --continue
```

Find a completed turn with tool calls and click **Work** to fold them. Run
`/presentable` to compare **Conversation** with Pi’s **Native** view in the same
session.

**Install for all sessions:**

```sh
pi install npm:pi-presentable
```

Start Pi or run `/reload` in an existing session to load **Conversation** view.

**To uninstall**, run `pi remove npm:pi-presentable`. Your Presentable settings
files stay in place.

## Features

### Fold the work between messages

After Pi replies, **Work** groups the turn’s calls and progress updates. Here Pi
ran a test, edited a file and ran the test again. Even with **Work** folded, you
can see both the first failure and the final outcome:

```text
❯ Fix the failing gateway test.

 ▸ Work · 3 calls · 1 file               × 1 failed

● The gateway test passes now.
```

Click a heading to open or close just that level:

| Heading                         | Default                               | What stays visible when folded                              |
| ------------------------------- | ------------------------------------- | ----------------------------------------------------------- |
| **Work**                        | Open                                  | Counts of calls, distinct files changed and failures        |
| **Tool group** (adjacent calls) | Open ([configurable](#configuration)) | Total, active, failed and cancelled call counts             |
| **Individual call**             | Folded                                | Details such as the target, status, diff counts or duration |

Reopening **Work** or a group restores the results you left open. Click the
vertical guide beside a long result to close it without scrolling back to its
heading.

### Follow live work and inspect results

- **Running commands** show elapsed time. Expand a Bash call to follow its live
  output.
- **Word-level diffs** highlight changes within a line and show old and new line
  numbers. Shell commands and code changes get syntax highlighting.
- **Codemode** separates the script, nested calls and output. Inspect a nested
  call for timing, cost and errors when Pi records them.

### Keep your place

- **Read while Pi works.** Scroll up and your view stays put as output arrives.
  Choose **Latest** or press `Ctrl+End` to follow along again.
- **New since you left** marks the first new activity when you return to a
  terminal that reports focus changes.
- **Jump between messages.** Hover over a scrollbar marker to preview a request
  or final reply, then click to jump to it.
- **Search inside folded results.** Close search to keep the selected match in
  view and restore the other folds.
- **Inspect by keyboard.** Press `Alt+I` to navigate, fold and copy without
  disturbing your draft. Press `Esc` to return to the editor.

### Read Markdown and preview images

- **Reading width** adapts to the content. Requests and replies share a centered
  column. Code blocks and tables can use more space. Tool activity uses the full
  width.
- **Long tables** use alternating row colors. Wrapped rows get dividers.
- **Pi themes** carry through to messages, code and diffs. Nerd Font icons are
  optional.
- **Image previews** sit alongside requests and tool results. Use `⊕` on a
  request or expand a tool call to enlarge its images in place. Click a
  thumbnail to open the image Pi recorded. Previews require Kitty graphics and
  **Show images** enabled in Pi’s `/settings`.

### Copy and open

- **Drag to select** text without soft wraps, table borders or diff line
  numbers. Select a whole list to keep its Markdown formatting, or just the code
  inside a block to copy it without fences.
- **Copy buttons** appear on hover for whole messages as Markdown, quotes, link
  destinations, code blocks and patches. Bash commands and their output have
  separate buttons.
- **Open files and directories** with `↗` on a tool heading. This opens the
  current path on disk, even in a reopened session. You can
  [choose the opener](#opening-files-and-links) for files, images and links.

## Presenters

Most extension and MCP tools get grouping, folding and navigation automatically.
Presentable’s **generic presenter** keeps the tool’s own formatting and
controls.

A **dedicated presenter** can customize the heading, format the result or add
actions. For example, the built-in Edit presenter highlights changed words and
lets you copy the patch.

```text
Pi transcript           Presenter           What you see

Tool call and result ─▶ ToolPresenter ────▶ ▾ Edit app.css  +1 −1
                                              8   - color: red;
                                                8 + color: blue;

Custom message ───────▶ MessagePresenter ─╮
(in model context)                        ├─▶ ▸ Lint app.css  × failed
Custom session entry ─▶ EntryPresenter ───╯
(not in model context)
```

Presenters can show visible custom messages and session entries as **notices**.
Notices don’t count as tool calls.

### How presenters are selected

Presentable includes **built-in** presenters for Pi’s tools and optional
**[bundled presenters](#bundled-presenters)** for third-party tools such as Ask
User Question. Other extensions can register **custom** presenters.

```text
Custom → Enabled bundled → Built-in → Generic
```

If a presenter declines an entry, Presentable tries the next one. The first
valid presentation wins. If Presentable can’t preserve the content and controls,
Pi shows the original card even when a presenter matches.

### Create a presenter

The [presenter guide](./PRESENTERS.md) covers the public API behind the built-in
and bundled presenters. The API may change before 1.0.

- [Customize a tool you use](./PRESENTERS.md#in-a-standalone-extension) without
  modifying its extension.
- [Ship a presenter with your own extension](./PRESENTERS.md#in-your-own-extension)
  alongside its usual Pi renderer.
- [Contribute a bundled presenter](./PRESENTERS.md#contribute-a-bundled-presenter)
  that readers can enable for a third-party tool.

## Commands

| Command                     | Action                                        |
| --------------------------- | --------------------------------------------- |
| `/presentable`              | Choose a view and see which one is active     |
| `/presentable native`       | Switch to Pi’s own transcript                 |
| `/presentable conversation` | Switch back to Presentable                    |
| `/presentable-settings`     | Preview and change [settings](#configuration) |

The view choice is temporary. Presentable starts in **Conversation** again when
you run `/reload`, switch sessions or restart Pi.

## Keyboard shortcuts

**Using Presentable 0.1.0?** `Alt+I` and `F4` both toggle inspection. Use
`Enter` and `Shift+Enter` to step through search matches. Arrow keys in search
require a newer version.

| Conversation                                 | Action                                             |
| -------------------------------------------- | -------------------------------------------------- |
| `Ctrl+Alt+↑` / `Ctrl+Alt+↓`                  | Jump between requests and final replies            |
| `Ctrl+Shift+F` (`Ctrl+F` on Windows and WSL) | Search the conversation, including folded results  |
| `Ctrl+O`                                     | Expand all, then press again to restore your folds |
| `Ctrl+End`                                   | Resume following new output                        |
| `Alt+I`                                      | Inspect the conversation                           |

| During inspection | Action                                             |
| ----------------- | -------------------------------------------------- |
| `↑` / `↓`         | Move between messages and headings                 |
| `←`               | Collapse or move to the parent                     |
| `→`               | Expand or move to the first child                  |
| `Enter`           | Toggle a heading or jump to the start of a message |
| `Tab`             | Cycle through copy actions and image thumbnails    |
| `C`               | Copy the item named on the editor border           |
| `Esc` or `Alt+I`  | Return to your draft                               |

| During search                        | Action                                  |
| ------------------------------------ | --------------------------------------- |
| `↑`, `Shift+Enter` or `Ctrl+Shift+G` | Previous match                          |
| `↓`, `Enter` or `Ctrl+G`             | Next match                              |
| `Esc`                                | Close search and keep the match in view |

### Customize shortcuts

`presentable.*` bindings require a version newer than 0.1.0. Edit
`~/.pi/agent/keybindings.json`, then run `/reload`. A key or list of keys
replaces the default for that binding. Use `[]` to disable it.

```json
{
  "presentable.search.toggle": "alt+s",
  "presentable.inspection.toggle": ["alt+i", "f4"],
  "presentable.inspection.next": "j",
  "presentable.inspection.previous": "k"
}
```

Pi and Presentable have separate bindings for some actions. Here, `Alt+S` opens
search **in addition to** Pi’s search shortcut, while `j` and `k` **replace**
the inspection arrows. If both bindings use the same key, Pi handles it once.

<details>
<summary>All Presentable bindings, defaults and Pi equivalents</summary>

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

`"presentable.search.next": []` disables `↓` but keeps Pi’s `Enter` and
`Ctrl+G`. To disable all three, also set `"tui.altScreen.searchNext": []`.

</details>

## Configuration

Open `/presentable-settings` to preview settings. Changes apply as soon as you
confirm them. The panel starts in **Global**. In a trusted project, press `Tab`
to switch to **Project**. Press `R` to remove the selected override and inherit
the value from the next source.

### Settings files and environment variables

For each setting, the first valid value wins:

```text
Highest   Environment       PI_PRESENTABLE_*
   │      Trusted project   .pi/pi-presentable.json
   │      Global            ~/.pi/agent/pi-presentable.json
Lowest    Defaults          Built into Presentable
```

Pi’s working directory determines the project path. The global file lives in
Pi’s agent directory, normally `~/.pi/agent`. After editing either file, reopen
`/presentable-settings` to apply the changes.

Use literal dotted keys in JSON. For example, to widen the reading column and
start tool groups folded:

```json
{
  "reading.width": 100,
  "tools.groups.defaultState": "collapsed"
}
```

With **Tool groups** set to **Collapsed**, each group starts as a summary
instead of a list of calls. **Work** still starts open, even in reopened
sessions. Presentable doesn’t save individual folds in your session history.

| JSON key                                             | Default      | Accepted values                    | Environment variable                        |
| ---------------------------------------------------- | ------------ | ---------------------------------- | ------------------------------------------- |
| `reading.width`                                      | `88`         | 20–1000 columns or `"full"`        | `PI_PRESENTABLE_READING_WIDTH`              |
| `tools.groups.defaultState`                          | `"expanded"` | `"expanded"`, `"collapsed"`        | `PI_PRESENTABLE_TOOLS_GROUPS_DEFAULT_STATE` |
| `images.compact.rows`                                | `3`          | 0–100 (0 shows only the count)     | `PI_PRESENTABLE_IMAGES_COMPACT_ROWS`        |
| `images.expanded.rows`                               | `8`          | 1–100, at least the compact height | `PI_PRESENTABLE_IMAGES_EXPANDED_ROWS`       |
| `icons.style`                                        | `"unicode"`  | `"unicode"`, `"nerd"`              | `PI_PRESENTABLE_ICONS_STYLE`                |
| [`presenters.<package>.<tool>`](#bundled-presenters) | `false`      | `true`, `false`                    | —                                           |

`PI_NERD_FONTS=1` changes the default icon style to `"nerd"`. Any explicit
`icons.style` setting takes precedence.

### Bundled presenters

Bundled presenters are off by default. Enable them individually in
`/presentable-settings` or your settings file. They have no environment variable
overrides.

#### Ask User Question

If you use
[`@juicesharp/rpiv-ask-user-question`](https://www.npmjs.com/package/@juicesharp/rpiv-ask-user-question),
enable **Ask User Question** to see each question alongside your answer,
previews and notes.

**Leave this off if another extension provides `ask_user_question`.** The
package name identifies the intended integration, but Presentable matches
recorded calls by tool name.

```json
{
  "presenters.@juicesharp/rpiv-ask-user-question.ask_user_question": true
}
```

### Opening files and links

Hover over a Read, Edit, Write or List heading to reveal `↗`. Click the arrow to
open the path, or click the heading itself to toggle the result.

```text
Click                What opens

Thumbnail        ──▶ Recorded image       ──╮
↗ on a file      ──▶ Current file on disk ──┤
↗ on a directory ──▶ Directory on disk    ──┤
Markdown link    ──▶ Link destination     ──┤
                                            │
            ╭───────────────────────┬───────╯
            ▼                       ▼
     TERMINAL_OPENER          Default opener
        (when set)              (otherwise)
```

When you click a thumbnail, Presentable writes the recorded image to a private
temporary file. You can open it even if the original file has changed.

By default, Presentable uses Pi’s link handling or your system’s default
application. To choose one opener for all four targets, set `TERMINAL_OPENER`
before starting Pi. Use a trusted POSIX shell command and quote `"$1"` to pass
the URL or absolute path as one argument.

For example, on macOS, open the default app without taking focus from Pi:

```sh
export TERMINAL_OPENER='open -g "$1"'
```

## Troubleshooting

- **No Work heading?** Check that `/settings` → **TUI mode** is **Fullscreen**
  and `/presentable` shows **Conversation**. Look for a completed reply with
  tool calls. Interrupted turns and some native warnings prevent folding.
- **No image previews?** Check that your terminal supports Kitty graphics and
  that **Show images** is on in `/settings`. If you see only a count until you
  expand the images, check that `images.compact.rows` is greater than `0`.
- **A tool still shows Pi’s original card?** Presentable keeps the original card
  when it can’t preserve the content and controls. See
  [how presenters are selected](#how-presenters-are-selected).
- **“Another extension may interfere with Presentable”** means another extension
  may also control the transcript or input. Presentable stays active. If the
  display or controls misbehave, compare with `/presentable native`.
- **“Presentable disabled”** means Presentable couldn’t display the conversation
  safely and restored Pi’s transcript.

[Report a bug](https://github.com/reemus-dev/pi-presentable/issues) with your Pi
and Presentable versions, terminal, relevant extensions and steps to reproduce
it.
