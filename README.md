![Pi Presentable showing a folded turn with one failure, a word-level diff, image previews and a running test above an unsent draft.](./assets/presentable.png)

# Pi Presentable

**A [Pi](https://pi.dev) extension that keeps your requests and Pi’s replies in
focus.**

Follow tool calls as they run. Once Pi replies, you can fold the turn’s work
into one line that still shows failures. Search folded results or inspect a diff
without leaving your draft.

Presentable works in live and reopened sessions. Your messages, session history
and what the model receives stay the same.

[Install](#install) · [Features](#features) · [Presenters](#presenters) ·
[Commands](#commands) · [Shortcuts](#keyboard-shortcuts) ·
[Configuration](#configuration) · [Troubleshooting](#troubleshooting)

> [!TIP]
> Presentable helps you **read** the conversation. Its companion,
> [Pi Composer](https://github.com/reemus-dev/pi-composer), helps you **write**,
> edit and reuse prompts across sessions.

## Install

**Requirements**

- **Pi:** Designed for 1.10.0+ and tested with 1.11.0 and 1.12.0. Some features
  depend on Pi internals that can change between releases.
- **TUI mode:** Fullscreen (has been Pi's default for a while now).
- **Optional terminal features:**
  - Inline previews require Kitty graphics and **Show images** in `/settings`.
  - **New since you left** requires a terminal that reports focus changes.

Install with:

```sh
pi install npm:pi-presentable
```

Try without installing:

```sh
pi -e npm:pi-presentable
```

## Features

- **Works with the tools you already use.**
  - Group, fold and navigate built-in, custom and MCP tool calls.
  - Most extensions keep their own formatting and controls out of the box.
  - [Customize how a tool looks](#presenters) without changing its code.

- **Fold a turn’s work into one line.**
  - See how many calls ran and how many files changed.
  - Spot failures even after a successful retry.
  - Expand individual results or entire groups of calls.
  - Reopen **Work** with the results you left expanded.

- **Follow Pi without losing your place.**
  - Scroll back without new output pulling you to the bottom.
  - Track running, failed and cancelled calls even in folded groups.
  - Catch up from the **New since you left** marker.

- **Find what you need without leaving your draft.**
  - Preview messages from the scrollbar and jump straight to them.
  - Search inside folded results.
  - Close search to keep the match visible and restore the other folds.
  - Navigate, fold and copy [by keyboard](#keyboard-shortcuts).

- **Inspect results inline.**
  - Spot changed words in syntax-highlighted diffs.
  - Compare old and new line numbers side by side.
  - Follow live Bash output and elapsed time.
  - Inspect nested Codemode calls for timing, cost and errors when available.
  - Close long results from anywhere along the vertical guide.

- **Copy text without cleaning it up.**
  - Keep indentation and real line breaks, even when code wraps.
  - Leave out padding, guides, table borders and diff line numbers.
  - Select a whole list to keep its Markdown formatting.
  - Select just the code to copy it without fences.
  - Copy messages, quotes, links, code blocks and patches in one click.
  - Copy a Bash command separately from its output.

- **Read Markdown and preview images.**
  - Read in a centered column with extra room for code and tables.
  - Follow long tables with alternating row colors.
  - Dividers separate rows when cells wrap.
  - Enlarge images right beside requests and tool results.
  - Keep your Pi theme across messages, code and diffs.

- **Open files and links in your preferred apps.**
  - Jump from a tool call to the file or directory on disk.
  - Open recorded images even if the originals have changed.
  - [Customize the opener](#opening-files-and-links) without changing system
    defaults.

## Presenters

**Presenters are at the heart of Presentable.** They let you shape how Pi
displays tool calls, messages and session entries, even for extensions you
didn’t write. You get the same [public API](./PRESENTERS.md) that Presentable
uses for Pi’s built-in tools.

Out of the box, the **generic presenter** adds grouping, folding and navigation,
supporting the majority of extensions and custom tools while keeping their own
formatting and controls.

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

### How presenters are selected

Presentable uses the first valid presentation in this order:

1. **Custom presenters** registered by other Pi extensions.
2. **[Bundled presenters](#bundled-presenters)** you’ve enabled for third-party
   tools such as Ask User Question.
3. **Built-in presenters** for Pi’s own tools.
4. **Generic presenter** when no dedicated presenter applies.
5. **Native fallback** shows Pi’s original rendering if Presentable can’t
   preserve the content and controls, even when a presenter matches.

### Create a presenter

The [presenter guide](./PRESENTERS.md) covers the API.

- [Customize a tool you use](./PRESENTERS.md#in-a-standalone-extension) without
  modifying its extension.
- [Ship a presenter with your own extension](./PRESENTERS.md#in-your-own-extension)
  alongside its usual Pi renderer.
- [Contribute a bundled presenter](./PRESENTERS.md#contribute-a-bundled-presenter)
  that readers can enable for a third-party tool.

## Commands

| Command                 | Action                                                             |
| ----------------------- | ------------------------------------------------------------------ |
| `/presentable`          | Enable Presentable or disable it to restore Pi’s native transcript |
| `/presentable-settings` | Preview and change [settings](#configuration)                      |

## Keyboard shortcuts

| General                                      | Action                                             |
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

Edit `~/.pi/agent/keybindings.json`, then run `/reload`. A key or list of keys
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
<summary><strong>Show all keybindings</strong> — defaults and Pi equivalents</summary>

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

Use `/presentable-settings` to preview and modify settings. Changes apply
immediately. You can configure settings either in the Global or Project scope.

### Settings files and environment variables

For each setting, the first valid value wins:

```text
Highest   Environment       PI_PRESENTABLE_*
   │      Trusted project   .pi/pi-presentable.json
   │      Global            ~/.pi/agent/pi-presentable.json
Lowest    Defaults          Built into Presentable
```

The global settings file lives in Pi's agent directory, normally `~/.pi/agent`.
After editing either file, reopen `/presentable-settings` to apply the changes.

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

> [!TIP]
> Set `PI_NERD_FONTS=1` to use Nerd Font icons by default. An explicit
> `icons.style` setting takes precedence.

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

Open files, directories, images and links directly from the conversation. A
single custom opener can send source files to your editor, directories to your
file manager and web links to a specific browser without changing your system
defaults.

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

- **Files and directories:** Hover over a Read, Edit, Write or List heading to
  reveal `↗`. Click it to open the path without toggling the result.
- **Images:** Clicking a thumbnail opens the image Pi recorded, even if the
  original has changed. Presentable saves it to a private temporary file.

By default, Presentable uses Pi’s link handling or your system’s default app. To
override both, set env `TERMINAL_OPENER`. Use a trusted POSIX shell command and
quote `"$1"` to pass the URL or absolute path as one argument.

For example, on macOS, open the default app without taking focus from Pi:

```sh
export TERMINAL_OPENER='open -g "$1"'
```

You can get creative with this. Consider for example, if you use
[Rex](https://www.superlogical.com/rex/docs/what-is-rex) with a tool like
[Leaf](https://github.com/DeepanshuMishraa/leaf). This allows you to open
matching content in a terminal split while everything else still opens in its
default app:

```sh
export TERMINAL_OPENER='case "$1" in
  /*.md|/*.pdf|/*.png|/*.jpg|/*.jpeg|/*.webp)
    rex split -b "$REX_BLOCK" -- leaf open "$1" ;;
  *) open -g "$1" ;;
esac'
```

## Troubleshooting

- **No Work heading?** Check that Presentable is enabled and Pi is in fullscreen
  mode. **Work** appears only after a completed reply with tool calls.
  Interrupted turns and some native warnings prevent folding.
- **No image previews?** Check that your terminal supports Kitty graphics and
  that **Show images** is on in `/settings`. If you see only a count until you
  expand the images, check that `images.compact.rows` is greater than `0`.
- **A tool still shows Pi’s original card?** Presentable keeps the original card
  when it can’t preserve the content and controls. See
  [how presenters are selected](#how-presenters-are-selected).
- **“Another extension may interfere with Presentable”** means another extension
  may also control the transcript or input. If the display or controls
  misbehave, disable Presentable with `/presentable`.
- **“Presentable disabled”** means Presentable couldn’t display the conversation
  safely and restored Pi’s transcript.

[Report a bug](https://github.com/reemus-dev/pi-presentable/issues) with your Pi
and Presentable versions, terminal, relevant extensions and steps to reproduce
it.
