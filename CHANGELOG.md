# Changelog

## [0.2.0] - 2026-12-29

- Customize Presentable shortcuts in `~/.pi/agent/keybindings.json`. Inspection
  hints now show your keys. Use `↑` and `↓` to move between search matches.
- **`Alt+I` is now the only default inspection shortcut.** To keep `F4` too, set
  `"presentable.inspection.toggle": ["alt+i", "f4"]` and run `/reload`.
- Folded Bash calls show elapsed time without adding lines of live output.
  Expand a call to follow its output.
- **Breaking change for presenter authors:** Remove `runningTail` from tool
  presentations. Presentable rejects presentations that include it.
- Tool calls stay grouped on either side of notices that Pi inserts while
  streaming, such as package updates and extension errors.
- Copy a message as Markdown even when it shows an HTML comment in a code
  example. Hidden comments stay out of the clipboard.
- Standalone checks now align with other notices. Compaction and branch
  summaries no longer have an extra blank line above them.

## [0.1.0] - 2026-12-23

First release of Pi Presentable, a conversation view for fullscreen Pi.

- Fold a completed turn’s work into one line. Failures stay visible, and you can
  expand individual calls to inspect commands, results and word-level diffs.
- Search inside folded results and jump between requests and replies without
  leaving your draft.
- Preview images in terminals that support Kitty graphics. Open the image Pi
  recorded or the current file on disk.
- Copy Markdown, code, commands and patches. Since the preview, dragging to copy
  also leaves out layout padding and line breaks added by wrapping.
- Adjust reading width, tool groups, image sizes and icons with
  `/presentable-settings`. Switch back to Pi’s own view with
  `/presentable native`.

## [0.0.0] - 2026-12-23

Preview of Pi Presentable for fullscreen Pi. Inspect tool activity, search
folded results and switch between Conversation and Native with `/presentable`.
