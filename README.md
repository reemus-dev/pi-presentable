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
- **Terminal:** Presentable runs in fullscreen mode, Pi’s default since 1.0.0
  (`/settings` → **TUI mode**).
  - Inline image previews need Kitty graphics and image display enabled in Pi.
  - **New since you left** needs a terminal that reports focus changes.

## Install

```sh
pi install npm:pi-presentable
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
- **Custom tools** keep their own formatting and controls. Extensions can also
  [provide a custom presenter](#custom-presenters).

### Navigation and search

- **Scrollbar previews** let you jump between requests and final replies.
- **Search inside collapsed results.** Closing search keeps the selected match
  visible and restores the other folds.
- **Clickable guides** close long results without scrolling back to the heading.
- **Stable scrolling** keeps your place as new output arrives.
- **New since you left** marks the first new activity when you return.

### Markdown and themes

- **Adaptive reading width** gives code and tables more room than prose.
- **Long tables** alternate row colors. Wrapped rows get dividers.
- **Pi themes** carry through to messages, code and diffs. Nerd Font icons are
  optional.

### Copying and opening

- **Drag to copy** without table borders or diff line numbers.
- **Copy Markdown, quotes, code, links and patches** directly. Bash commands and
  their output have separate copy actions.
- **Expandable thumbnails** for requests and tool results. Click an image to
  open the copy Pi recorded.
- **Open links, files and folders** in your preferred apps. The `↗` action opens
  the current file, even in an old session.

## Keyboard shortcuts

| Shortcut                                     | Action                                                 |
| -------------------------------------------- | ------------------------------------------------------ |
| `Alt+I`                                      | Inspect the conversation without disturbing your draft |
| `Ctrl+Alt+↑` / `Ctrl+Alt+↓`                  | Jump between requests and final replies                |
| `Ctrl+Shift+F` (`Ctrl+F` on Windows and WSL) | Search the transcript, including folded results        |
| `Ctrl+O`                                     | Expand all or restore your folds                       |
| `Ctrl+End`                                   | Resume following new output                            |

| During inspection | Action                                             |
| ----------------- | -------------------------------------------------- |
| `↑` / `↓`         | Move between messages and headings                 |
| `←`               | Collapse or move to the parent                     |
| `→`               | Expand or move to the first child                  |
| `Enter`           | Toggle a heading or jump to the start of a message |
| `Tab`             | Cycle through available actions                    |
| `C`               | Copy the item named on the editor border           |
| `Esc` or `Alt+I`  | Return to your draft                               |

While searching, press `↓` or `Enter` for the next match and `↑` or
`Shift+Enter` for the previous one. Press `Esc` to close search and keep the
match in view.

### Customize shortcuts

Edit `~/.pi/agent/keybindings.json`, then run `/reload`. Use a single key, a
list of keys or `[]` to disable a shortcut. For example, to add `F4` as an
alternative and use `J` and `K` during inspection:

```json
{
  "presentable.search.toggle": "alt+s",
  "presentable.inspection.toggle": ["alt+i", "f4"],
  "presentable.inspection.next": "j",
  "presentable.inspection.previous": "k"
}
```

<details>
<summary>All Presentable shortcuts and their defaults</summary>

```json
{
  "presentable.previousTurn": "ctrl+alt+up",
  "presentable.nextTurn": "ctrl+alt+down",
  "presentable.expandAll": [],
  "presentable.latest": [],
  "presentable.inspection.toggle": "alt+i",
  "presentable.inspection.exit": "escape",
  "presentable.inspection.previous": "up",
  "presentable.inspection.next": "down",
  "presentable.inspection.collapse": "left",
  "presentable.inspection.expand": "right",
  "presentable.inspection.activate": "enter",
  "presentable.inspection.nextAction": "tab",
  "presentable.inspection.copy": ["c", "shift+c"],
  "presentable.search.toggle": [],
  "presentable.search.exit": [],
  "presentable.search.previous": "up",
  "presentable.search.next": "down"
}
```

`presentable.inspection.toggle` enters or leaves inspection. The other
`presentable.inspection.*` shortcuts work only during inspection. Pi’s shortcuts
take priority over the toggle and turn jumps.

</details>

#### Shortcuts shared with Pi

Presentable adds shortcuts without replacing Pi’s. For example, the `Alt+S`
binding above opens and closes Pi’s search alongside `Ctrl+Shift+F` (`Ctrl+F` on
Windows and WSL). Use `[]` to disable only the additional shortcut.

| Action                      | Pi binding                     | Additional Presentable binding |
| --------------------------- | ------------------------------ | ------------------------------ |
| Open or close search        | `tui.altScreen.search`         | `presentable.search.toggle`    |
| Close search                | `tui.altScreen.searchClose`    | `presentable.search.exit`      |
| Previous match              | `tui.altScreen.searchPrevious` | `presentable.search.previous`  |
| Next match                  | `tui.altScreen.searchNext`     | `presentable.search.next`      |
| Expand all or restore folds | `app.tools.expand`             | `presentable.expandAll`        |
| Return to latest            | `tui.altScreen.bottom`         | `presentable.latest`           |

Pi handles its shortcuts first. If you assign the same key to both bindings, the
action runs once.

## Settings

- **`/presentable`** switches between **Conversation** (default) and Pi’s
  **Native** view.
- **`/presentable-settings`** applies changes immediately. `Tab` switches
  between global and trusted project settings. `R` restores the inherited value.

### Configuration files and environment variables

For each setting, the first valid value wins:

1. **Environment:** `PI_PRESENTABLE_*`
2. **Trusted project:** `.pi/pi-presentable.json` in Pi’s working directory
3. **Global:** `pi-presentable.json` in Pi’s agent directory (normally
   `~/.pi/agent/pi-presentable.json`)
4. **Default:** see the table below

Use literal dotted keys in JSON, not nested objects. For example,
`{"tools.groups.defaultState": "collapsed"}` starts tool groups collapsed.
**Work** starts open either way.

| JSON key                    | Default      | Accepted values                    | Environment variable                        |
| --------------------------- | ------------ | ---------------------------------- | ------------------------------------------- |
| `reading.width`             | `88`         | 20–1000 columns or `"full"`        | `PI_PRESENTABLE_READING_WIDTH`              |
| `tools.groups.defaultState` | `"expanded"` | `"expanded"`, `"collapsed"`        | `PI_PRESENTABLE_TOOLS_GROUPS_DEFAULT_STATE` |
| `images.compact.rows`       | `3`          | 0–100 (0 shows only the count)     | `PI_PRESENTABLE_IMAGES_COMPACT_ROWS`        |
| `images.expanded.rows`      | `8`          | 1–100, at least the compact height | `PI_PRESENTABLE_IMAGES_EXPANDED_ROWS`       |
| `icons.style`               | `"unicode"`  | `"unicode"`, `"nerd"`              | `PI_PRESENTABLE_ICONS_STYLE`                |

`PI_NERD_FONTS=1` changes the icon default to `"nerd"`. Any explicit
`icons.style` setting takes precedence.

[Bundled presenters](./PRESENTERS.md#choose-a-presenter) are off by default and
have no environment overrides. Enable **Ask User Question** for rpiv to see
questions alongside your answers and notes.

### Custom opener

`TERMINAL_OPENER` overrides the default opener for **links, files, folders and
images**. Set it to a POSIX shell command that takes the URL or absolute path as
`"$1"`.

For example, on macOS, open each target in its default app without taking focus
from Pi:

```sh
export TERMINAL_OPENER='open -g "$1"'
```

## Conflicts and bug reports

**“Another extension may interfere with Presentable”** means another extension
may also control how Pi draws the transcript or handles input. Presentable stays
active. If the display or controls misbehave, switch to Pi’s view with
`/presentable native` to compare.

[Report bugs on GitHub](https://github.com/reemus-dev/pi-presentable/issues).
Include your Pi and Presentable versions, terminal, relevant extensions and
steps to reproduce the problem.

## Custom presenters

A presenter customizes how tool calls, messages and session entries appear in
Presentable. For example, a subagent tool can show the agent’s name and live
call count in its heading while keeping its existing controls.

- [Customize an existing tool](./PRESENTERS.md#try-a-heading-change) with a
  standalone Pi extension.
- [Ship a presenter with your own extension](./PRESENTERS.md#describe-your-own-data)
  alongside its Pi renderer. Without Presentable, Pi uses the renderer as usual.

See the [presenter guide](./PRESENTERS.md) for registration and examples. The
presenter API may change between releases before 1.0.
