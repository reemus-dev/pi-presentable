# Changelog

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
