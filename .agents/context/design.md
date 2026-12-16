# Conversation design

Readers should see what the agent did without opening every group. They should
be able to inspect a result, copy part of it and return to their draft without
losing their place. Preserve the experience without relying on a scripted
conversation.

## Reading and layout

Distinguish conversation from work, not just user from assistant. Keep both in
one chronological transcript with one scroll position.

| Content       | Marker and alignment                                  | Background                               |
| ------------- | ----------------------------------------------------- | ---------------------------------------- |
| User          | `❯` once, centered reading column                     | Subtle user tint, edge to edge           |
| Progress      | `○` once per update, aligned with tools               | Terminal background                      |
| Tool activity | Use the full transcript width for headers and results | Plain until expanded, hovered or focused |
| Final reply   | `●` once, same column as the user                     | Subtle reply tint, edge to edge          |

Center the reading column, not each line. Wrap requests and replies at 88
columns or sooner. Align headings, lists, tables and code to the same left edge.
When a table or code block needs more space, center that block independently so
it grows into both margins. Preserve indentation. Keep answers in place as
streaming ends. When the provider gives no phase, start in the reading column. A
tool call can establish that the prose was progress.

Keep the header rule on tables. If cells wrap, keep the row dividers too.
Otherwise, use subtle alternating backgrounds from six body rows onward so the
reader can track a row across columns without adding height.

Align visible thinking and progress with tool headings on the left. Give them
the full transcript width and the terminal background. Give messages one small
step in lightness from that background, lighter in dark themes and darker in
light themes. Give code one more step from its parent, keeping the same hue.
Keep saturation low. Use the active Pi theme for tints, not text or link colors
as backgrounds. Keep the gap before a new request so each reply reads with its
own request. Keep tool lists left-aligned across the full transcript width.
Indent results under their calls. Neither opening a result nor hovering a row
should change the list's boundaries. Keep Pi's scrollbar width, thumb and
visibility settings.

Show a skill as `❯ ▸ [skill] /name` in the request panel. Center the expanded
Markdown in the reading column. Preserve Pi's transformations and expansion
controls. With arguments, keep the separate user message as the request.

Show a matching Paster preview as a muted image count in the request panel.
Expand it with Pi's own renderer. Match only the immediately preceding request
and keep the preview in place when Work opens or closes.

## Grouping completed work

Group intermediate activity under Work once a reply finishes. Keep Work open
until the reader closes it. A new request leaves earlier folds alone. Start with
Work open in reopened sessions too. Never group through native warnings,
uncertain boundaries, interruptions or a truncated reply. Use visible requests
and replies, not live agent or turn IDs.

Keep **Work** on the terminal background. Put the call count and distinct file
count beside the heading. Reserve the right edge for failures, including failed
checks and nested failures. Prefer failures over counts when space is tight.
Leave filenames, line counts, timing and successful checks with their calls. If
Work contains only a run of calls and its attached checks, omit the redundant
group heading unless the reader has used its fold. Keep the heading when there
is also progress or thinking. Reopening Work restores its child folds.

`/presentable` uses Pi's selector to choose a view. Mark the current view and
keep the three choices available as direct commands. `conversation` restores the
default. `activity` or the startup flag `--presentable-activity` keeps all
exchanges open without Work headings. `native` restores Pi's transcript. Keep
folds in memory only.

## Tool activity

```text
 ▾ Work · 2 calls                                           × 1 failed
 │
 │ ○ I’ll check both paths against the local server.
 │
 │ ▾ Read + Bash · 2 calls                                  × 1 failed
 │ │ ▸ ≡ Read    client.test.ts
 │ │ ▾ > Bash    npm test -- gateway.test.ts                  × failed
 │ │ │ ECONNREFUSED 127.0.0.1:8080
 │ │ │ The gateway stopped before the first request.
```

- Group adjacent calls between messages. Prose, visible thinking, native cards,
  images and other visible content end a group. Keep nested work under its
  parent. Add calls as they arrive and update them in place, even if parallel
  calls finish out of order.
- Keep progress as selectable prose, separate from tool headings. Show single
  calls alone and infer a factual heading for multiple calls. Open groups one
  level by default, with each result closed. Keep failures, cancellations and
  running work visible even when the reader folds the group.
- Separate groups and messages with space. Put sibling calls on adjacent rows.
  Use `▸` and `▾`, a compact icon and a matching colored verb. Use regular
  weight and the theme accent for groups. Use Pi's tool colors directly. Mixing
  indexed colors converts them to RGB and discards the terminal's palette. Align
  targets. Keep counts beside titles and right-align status and change counts.
  On narrow screens, prioritize failures, filenames and change counts over
  incidental metadata. For long paths, drop leading directories before
  shortening the middle of the filename. Keep the start of long commands. Show
  the full path or command above the result when the header cannot show it all.
  Show configured timeouts only on expanded calls. Keep actual timeout failures
  visible. Highlight known shell input, not arbitrary output. Leave a blank line
  between distinct input and result sections when the renderer supplies no
  separation. Keep questions before their answers where the renderer makes both
  unambiguous.
- Indent each level by two columns. Tint expanded call headers. Draw one quiet,
  continuous guide below each open disclosure in Work, including Work itself,
  groups and nested tools. Alternate solid and dashed lines by depth. On hover,
  make just that guide bright and solid. Skip standalone cards, including their
  padding. Keep guides out of selection and search. Avoid repeating titles.
  Preserve diff syntax, old and new line numbers and wrapped continuations. Use
  a stronger shade of the line background for individual changed tokens. Keep
  just the line tint for broad rewrites.
- Keep notices in order and never count them as calls. A turn-end check can
  close the preceding activity with its own expandable row. Final checks belong
  at the settle boundary. Other notices interrupt the group and remain visible
  when Work folds. Compaction and branch summaries are milestones that prevent
  folding through them. Preserve Pi's transformations.
- Leave unrendered custom messages visible. Show provider errors once and mark
  unexecuted calls as not run. Distinguish cancellation from failure. Show the
  reason for a stock failure when space permits. Show elapsed time on running
  calls and a short tail for slow stock Bash output. Reveal a pending stock
  target in full during a native prompt without taking input from Pi.
- Distinguish tool failures, failed checks and nested failures. Show recorded
  check outcomes in folded tool groups. Neither a successful command nor a
  renderer's title establishes that tests passed or that an earlier failure was
  resolved.
- Reveal copy actions in unused cells on hover or inspection. Make hit areas
  larger than the glyphs. Use icons, numbering links that share a row. Align
  local actions to the content and the message icon to the pane’s right edge on
  a separate row even mid-reply. Name the action on the editor border. Keep
  controls out of selection and search. Never shift text to show them or require
  special fonts or mouse motion.

## Interaction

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

Mark message positions with dim dots (`•`) on the scrollbar. Hover anywhere on
the scrollbar to distinguish user messages (`❯`), final replies (`●`) and shared
positions (`◇`). Highlight only the active marker. Leave the thumb clear. Use
positions in the rendered transcript so folding changes the map and compacted
history has no unreachable targets.

Hover a marker to preview the rendered text. Click to jump as with
`Ctrl+Alt+↑/↓`. When several messages share a cell, show them in order. Click a
preview row to choose one. Scroll inside a long preview without moving the
transcript. Keep track clicks outside markers and all scrollbar drags native.

Enter inspection in place, even halfway through a long result. Show the
beginning of an expanded result, not its tail. Keep following if the header
stays visible. Otherwise keep the header in view. Preserve the inspected item
and its screen position across reflow. New output must not pull a reader away
from older work. Submitting a prompt resumes following.

`Alt+I` also enters or leaves inspection. Use `--presentable-inspect` to change
that alternate key. Typing a draft or clicking the editor returns to editing.
While inspecting, `C` and `Tab` belong to the selected row.

Use free space on the editor border for Latest and contextual hints. When the
border is unavailable, keep Pi's floating indicator. Reserve no extra row.
Indicate the direction back to offscreen focus. Never let `Enter` silently
submit a draft during inspection. Native questions and permissions take priority
over inspection, previews and shortcuts. Preserve the reader's place and draft.

Reserve the left editor border for inspection and copy hints. When the terminal
reports focus, mark the first new activity with a temporary “New since you left”
divider in the transcript. Use a plain separator or reserve a row. Leave panel
padding intact. Remove the divider after it has been visible and scrolled above
the viewport, or on submission. Jumping past an unseen divider keeps it
available on scrollback. Keep content, selection and mouse targets aligned.

Pi searches rendered rows. Temporarily open folds for a nonempty search. On exit
restore the previous folds except for the selected match’s path. Never search
raw payloads or reveal hidden thinking.

## Copying

A drag selects content. A click on a copy action requests a specific source.
Keep these separate even when a drag starts in the gutter or crosses an icon.
Give selected markers the same contrast as selected text. Respect Pi's
copy-on-select preference.

| Selection                               | Payload                                                                                                                         |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Fragment of prose or code               | Visible text in reading order without decoration, gutter numbers, guides or soft wraps. Preserve real newlines and indentation. |
| Inline code in a paragraph or heading   | Keep backticks around a complete span selected with surrounding prose. Copy a path or command alone without backticks.          |
| Block quote                             | Plain text without quote bars. Keep paragraph breaks.                                                                           |
| Link                                    | Copy the label, not the Markdown link. In terminals that print the URL, readers can select it directly.                         |
| Whole list, heading, paragraph or table | Preserve block Markdown, with the same exceptions for links and standalone inline code.                                         |
| Code alone, even every line             | Plain code without fences so a command can go straight into a terminal.                                                         |
| Entire code block plus other content    | Include fences and the language tag. Blank padding alone does not count.                                                        |

Exclude folded content, hidden instructions and unrelated source. Cancel stale
selections when reflow changes the selected cells. Prefer the visible fragment
when mapping is uncertain. Repeated text alone cannot identify a source row.

Offer explicit actions for message Markdown, quoted Markdown, link destinations,
code, the original Bash command, output, the recorded unified edit patch and
written content. Preview the URL on the editor border before copying. Only offer
sources that exist. Label truncated output as an excerpt. For an open extension
body, copy displayed text without terminal controls. Offer Markdown only when
the transformed source is safe and stock Pi renders it identically.

## Pi integration constraints

- Pi's tool renderer handles one call at a time. A visible card adds spacing.
  Use a single group component for adjacent rows. Use Pi's ordered assistant
  content and matching cards for live and reopened sessions, never paint order,
  a parallel event history or fixture metadata. Pi can insert a status while
  streaming, for example when restoring queued input. Leave it visible between
  groups and verify the next card as usual.
- Group verified calls by default. Renderer recognition enables richer labels
  and copy actions, not grouping. A custom call can contain the entire script or
  redact sensitive arguments. Preserve both call and result, including their
  interactions. Use the tool label alone when a safe heading is absent. Never
  infer a custom tool's preview or copy actions from its raw payload. Pi's
  compact fallback heading is a valid preview when a tool has no call renderer.
- Give each fold one owner. Pi wraps both call and result in click-to-toggle
  regions. Bypass those regions, not controls installed by the extension. Lift
  matching plain titles into the header with their useful context. Drop only the
  title's own separator. Keep the body and its real controls together. Leave
  images, uncertain matches and unsafe layouts in Pi's native view.
- For stock Codemode, keep Script, Calls and Output under the parent. Each child
  call can expose its recorded argument preview, status, cost, timing and error.
  Count successful nested Edit and Write targets once per distinct recorded path
  alongside direct changes. Require a complete path value, even inside a
  truncated preview. Show written lines only with complete content. Pi does not
  record a separate result for each child. Never invent edit statistics, run a
  script to reconstruct output or count children as top-level calls.
- Pi records `details.diff` for display and `details.patch` for copying an Edit.
  A Write does not record the previous file. Preserve available live previews.
  On replay show written content when that is all that remains. Never infer
  creation or reconstruct a historical change from today's files or screen rows.
- Keep private Pi access version-checked and reversible. Pi can switch renderers
  before disposal. Restore only what the extension owns without assuming the old
  renderer is still active. Warn once on an unsupported version. On uncertainty
  prefer native content and input. Never replay a failed inspection key as an
  editor action.

## Review cases

Use synthetic sessions at 54, 80 and 130+ columns, live and reopened. Compare
stock Pi first, then optional renderers. Keep a draft in the editor.

1. Scan a 14-call group, fold and reopen it. Find an earlier failure and a later
   outcome without opening every result. Check chronological order and
   alignment.
2. Expand a 100-line edit while work continues. Scroll into it, drag across the
   guides, then try each guide and the cells beside it. Only the exact guide
   cell should collapse its level.
3. Leave several calls open, expand all twice and resize. Answer a native prompt
   while inspecting older work. Return to Latest and check the draft.
4. Compare a command alone with the command plus its preceding sentence. Check a
   list, table, wrapped line, tab, repeated lines, wide and combining
   characters, and a recorded patch. A payload preview does not prove clipboard
   delivery.
5. Compare the two running assignments. Expand Web Fetch, click its body, then
   use the guide. Open a failed Filehooks report without changing either
   neighboring group. Inside Codemode, inspect the failed child and return to
   Calls with the keyboard. Check the same gestures on an unfamiliar renderer.
6. Queue a request, then let Pi display it. Check that earlier Work stays open.
   Close Work and search for `ENOENT`. Close search and inspect the match.
   Switch to activity and back halfway down a result. Keep the same line in
   view.
7. Open the selector, check the current view and cancel. Switch to Native and
   back. Compare a late result that moves its header offscreen by one row with
   an unrelated reply that should keep following.
8. Hover the first request and reply with the scrollbar visible. Check the
   message and code copy buttons. Expand both skills and compare the request
   boundaries and Markdown alignment.
9. Leave between calls and before a reply. Check the divider above the next
   activity, including after jumping past it to Latest. Scroll past it and check
   that the following call stays clickable and the viewport stays put.
10. Jump to a request and a reply from the scrollbar. Fold Work and resize.
    Check the new positions and drag from a marker and the thumb. In a dense
    transcript, scroll a shared preview and choose a message. Keep the draft.
