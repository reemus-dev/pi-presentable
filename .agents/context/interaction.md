# Interaction

Reading requires no selection. Keep hover, keyboard focus, expansion and
execution independent. Plain arrows belong to the editor until the reader enters
inspection. These are reference bindings. Respect Pi's shortcuts and allow for
terminals that do not forward a key.

| Input                                           | Behavior                                                                                                            |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Click a Work, group or call heading             | Toggle only that item without taking editor focus. Reopening a group restores child folds.                          |
| Click a guide                                   | Collapse its level even if the heading is offscreen. A drag or click beside the guide never activates it.           |
| `Ctrl+O` twice                                  | Expand all, then restore previous folds. New groups return to the one-level default.                                |
| `F4`, then `↑` / `↓`                            | Inspect messages, progress and visible headers in order.                                                            |
| `←` / `→`, `Enter`                              | Close or open a tool, move to its parent or first child, or toggle it. On a message, `Enter` reveals its beginning. |
| `Tab`, `C` in inspection                        | Cycle actions, then copy the indicated source.                                                                      |
| `Esc` or `F4` in inspection                     | Return to the editor with the draft intact.                                                                         |
| `Ctrl+Alt+↑/↓`                                  | Jump between user messages and final replies, skipping progress. Leave Pi's prompt jumps alone.                     |
| Wheel, Page Up / Down, `↓ Latest` or `Ctrl+End` | Scroll the transcript. Latest returns to the end and resumes following output.                                      |

## Inspection and focus

`Alt+I` also enters or leaves inspection. Use `--presentable-inspect` to change
that alternate key. Typing a draft or clicking the editor returns to editing.
While inspecting, `C` and `Tab` belong to the selected row.

Use free space on the editor border for Latest and contextual hints. Reserve the
left side for inspection and copy hints. When the border is unavailable, keep
Pi's floating indicator. Reserve no extra row. Indicate the direction back to
offscreen focus. Never let `Enter` silently submit a draft during inspection.
Native questions and permissions take priority over inspection, previews and
shortcuts. Preserve the reader's place and draft.

Guard input by the current editor's identity, not the focus at startup. Pi can
mount the widget while a reload dialog has focus. See [copying](copying.md) for
the actions available during inspection.

## Scroll position

Enter inspection in place, even halfway through a long result. Show the
beginning of an expanded result, not its tail. Keep following if the header
stays visible. Otherwise keep the header in view. Preserve the inspected item
and its screen position across reflow. New output must not pull a reader away
from older work. Submitting a prompt resumes following.

`src/navigation.ts` anchors the reader to rows measured by `src/frame.ts`. Apply
scroll corrections after Pi updates its viewport bounds. Use `src/stops.ts` for
row ownership and ancestry. Native rows can belong to no stop.

## Scrollbar markers

In `src/markers.ts`, mark requests and final replies with dim dots (`•`) on the
scrollbar. Hover anywhere on the scrollbar to distinguish user messages (`❯`),
final replies (`●`) and shared positions (`◇`). Highlight only the active
marker. Leave the thumb clear. Use positions in the rendered transcript so
folding changes the map and compacted history has no unreachable targets.

Hover a marker to preview the rendered text. Click to jump as with
`Ctrl+Alt+↑/↓`. When several messages share a cell, show them in order. Click a
preview row to choose one. Scroll inside a long preview without moving the
transcript. Keep track clicks outside markers and all scrollbar drags native.

## Returning to a session

When the terminal reports focus, mark the first new activity with a temporary
“New since you left” divider in the transcript. Use a plain separator or reserve
a row. Leave panel padding intact. Remove the divider after it has been visible
and scrolled above the viewport, or on submission. Jumping past an unseen
divider keeps it available on scrollback. Keep content, selection and mouse
targets aligned.

## Search

Pi searches rendered rows. Temporarily open folds for a nonempty search. On exit
restore the previous folds except for the selected match’s path. Never search
raw payloads or reveal hidden thinking.

`src/orientation.ts` handles search and the return divider.
