**Compatibility:** Tested with Pi 1.6.1, 1.7.0, 1.8.0, 1.9.0, 1.10.0 and 1.11.0.
Other versions may work, but some features depend on Pi internals that can
change between releases.

## Features

- **Collapse each turn’s activity** into a one-line summary.
- **Expand selectively** by group or individual tool call.
- **Live status** for running, failed and cancelled tools, even when collapsed.
- **Syntax highlighting** for shell commands and code changes.
- **Word-level diffs** with old and new line numbers.
- **Custom tool support** with preserved formatting and controls.
  [Write a presenter](PRESENTERS.md) to customize how your extension’s tools,
  messages and entries appear.
- **Group and inspect activity** in live and reopened sessions.
- **New since you left** marker in terminals that report focus changes.

### Theming & UI

- **Theme integration** with Pi’s light, dark and custom themes.
- **Nerd Font icons** can be enabled to enhance the UI

### Markdown readability

- **Adaptive reading width** with extra room for code and tables.
- **Adaptive table formatting** for long tables and wrapped rows.
- **Enhanced Markdown styling** for headings and code blocks.

### Navigation and search

- **Full mouse support** throughout the conversation.
- **Keyboard navigation and copying** without disturbing your draft.
- **Clickable collapse guides** to close long results without scrolling back up.
- **Scrollbar markers** to preview and jump between requests and replies.
- **Search** inside collapsed results.
- **Stable scrolling** as new output arrives.

### Copying

- **Clean selection** without borders, line numbers or extra line breaks.
- **One-click copying** of Markdown, code, quotes, patches, commands and output.

### Images, files and links

- **Inline previews** rendering images from messages and tool use.
- **Expandable thumbnails** for larger image viewing.
- **Click to open** links, files, folders and images in your preferred app. Set
  `TERMINAL_OPENER` to a shell command that takes the target as `"$1"`, e.g.
  `export TERMINAL_OPENER='open -a Firefox "$1"'`.

### Settings

- **Global and project settings** for reading width, tool groups, image sizes
  and icons via `/presentable-settings`.
- **[Bundled presenters](PRESENTERS.md#choose-a-presenter)** are off by default.
  Enable **Ask User Question** in `/presentable-settings` to see rpiv’s
  questions alongside your answers and notes.
- **Switch to Pi’s native view** and back with `/presentable`.
