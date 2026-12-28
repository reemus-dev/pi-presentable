# Interaction

Reading requires no selection. Keep hover, keyboard focus, expansion and
execution independent.

## Input precedence

1. Prioritize native prompts, overlays and autocomplete. Preserve the draft.
2. During inspection, consume submission keys headed for the editor, even when
   an overlay loses focus.
3. Otherwise, leave plain arrows with the editor.

## Reference bindings

Presentable shortcuts for
[actions shared with Pi](../../README.md#shortcuts-shared-with-pi) invoke Pi's
own controls. Keep both sets independent. `[]` disables only the named binding.
Give Pi priority so a shared key acts once.

| Input                                           | Behavior                                                                                                            |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Click a Work, group or call heading             | Toggle only that item without taking editor focus. Reopening a group restores child folds.                          |
| Click a guide                                   | Collapse its level even if the heading is offscreen. A drag or click beside the guide never activates it.           |
| `Ctrl+O` twice                                  | Expand all, then restore previous folds. New groups return to the configured default.                               |
| `Alt+I`, then `↑` / `↓`                         | Inspect messages, progress and visible headers in order.                                                            |
| `←` / `→`, `Enter`                              | Close or open a tool, move to its parent or first child, or toggle it. On a message, `Enter` reveals its beginning. |
| `Tab`, `C` in inspection                        | Cycle actions, then copy the indicated source.                                                                      |
| `Esc` or `Alt+I` in inspection                  | Return to the editor with the draft intact.                                                                         |
| `Ctrl+Alt+↑/↓`                                  | Jump between requests and final replies, skipping progress. Leave Pi's prompt jumps alone.                          |
| Wheel, Page Up / Down, `↓ Latest` or `Ctrl+End` | Scroll the transcript. Latest returns to the end and resumes following output.                                      |

## Inspection and focus

Use the [configured shortcuts](../../README.md#customize-shortcuts) for input
and hints. Keep `--presentable-inspect` as a fallback when the reader hasn't
configured `presentable.inspection.toggle`. Typing a draft or clicking the
editor returns to editing.

Use free space on the editor border for Latest and contextual hints. Reserve the
left side for inspection and copy hints. When the border is unavailable, keep
Pi's floating indicator. Reserve no extra row. Indicate the direction back to
offscreen focus.

A reload dialog can own startup focus. Check the current editor's identity.
`Tab` cycles [copy actions](copying.md) and thumbnails. `C` needs a copy action.
Request strips have their own stop. When a request shows no text, jumps and
scrollbar markers target its strip.

## Scroll position

Enter inspection in place, even halfway through a long result. Show the
beginning of an expanded result, not its tail. Keep following if the header
stays visible. Otherwise keep the header in view. Preserve the inspected item
and its screen position across reflow. Inside a long message, keep the text at
the top in place when the width changes. New output must not pull a reader away
from older work. Submitting a prompt resumes following.

`src/viewport/navigation.ts` anchors the reader to rows measured by
`src/frame/frame.ts`. Apply scroll corrections after Pi updates its viewport
bounds. Use `src/frame/stops.ts` for row ownership and ancestry. Native rows can
belong to no stop.

## Scrollbar markers

In `src/viewport/markers.ts`, mark requests and final replies with dim dots
(`•`) on the scrollbar. Hover anywhere on the scrollbar to distinguish requests
(`❯`), final replies (`●`) and shared positions (`◇`). Highlight only the active
marker. Leave the thumb clear. Use positions in the rendered transcript so
folding changes the map and compacted history has no unreachable targets.

Hover a marker to preview the rendered text. Click to jump as with
`Ctrl+Alt+↑/↓`. When several messages share a cell, show them in order. Click a
preview row to choose one. Scroll inside a long preview without moving the
transcript. Keep track clicks outside markers and all scrollbar drags native.

## Returning to a session

When the terminal reports focus returning, mark the first new activity with a
temporary “New since you left” divider. Reuse the blank row above the activity
or insert one if none exists, as between adjacent calls. Leave panel padding
intact. Keep content, selection and mouse targets aligned.

Remove the divider when either:

- It has been visible and then scrolls above the viewport.
- The reader submits a prompt.

Jumping past an unseen divider keeps it available on scrollback.

## Search

Open Pi's search from the conversation. Handle Presentable's close and match
shortcuts only while Pi's search field has focus.

Search rendered rows only. For a nonblank query, expand activity but preserve
request zoom. On exit, restore folds except along the match's path and keep a
visible match in place. Never search raw payloads or hidden thinking.
