# Conversation design

Readers should see what the agent did without opening every group. They should
be able to inspect a result, copy part of it and return to their draft without
losing their place. This is the Stage 4 design target, not a list of shipped
features. Preserve the experience without relying on a scripted conversation.

## Reading and layout

Distinguish conversation from work, not just user from assistant. Keep both in
one chronological transcript with one scroll position.

| Content       | Marker and alignment                                      | Background                               |
| ------------- | --------------------------------------------------------- | ---------------------------------------- |
| User          | `❯` once, centered reading column                         | Subtle user tint, edge to edge           |
| Progress      | `○` once, aligned with group chevrons, wraps at pane edge | Terminal background                      |
| Tool activity | Full width, one leading cell for focus                    | Plain until expanded, hovered or focused |
| Final reply   | `●` once, same column as the user                         | Subtle reply tint, edge to edge          |

Center the column, not each line. Wrap prose at 88 columns or sooner. Align
headings, lists, tables and code to the same left edge. When a table or code
block needs more space, center that block independently so it grows into both
margins. Preserve indentation. Keep answers in place as streaming ends. When the
provider gives no phase, start in the reading column. A tool call can establish
that the prose was progress.

Keep the header rule on tables. If cells wrap, keep the row dividers too.
Otherwise, use subtle alternating backgrounds from six body rows onward so the
reader can track a row across columns without adding height.

Keep progress and tool activity on the terminal background. Give messages one
small step in lightness from that background, lighter in dark themes and darker
in light themes. Give code one more step from its parent, keeping the same hue.
Keep saturation low. Use the active Pi theme for tints, not text or link colors
as backgrounds. Let adjacent user and reply panels meet directly in either
order.

## Conversation and activity views

Start in activity view. `/presentable conversation` folds the work between a
request and its completed reply under a bold, subtly tinted **Work** heading.
Separate the heading from its totals with a quiet rule when space allows. Keep
the totals visible when expanded. `/presentable activity` returns to the
default. Keep individual folds in memory only. The reader can expand Work
without changing the folds inside it. Keep inspected work open when a reply
finishes. Never hide native warnings, uncertain boundaries or a truncated
response to approximate an exchange. Group by what a reader can recognize on
replay, not by live agent or turn numbers.

## Tool activity

```text
 ○ I’ll check both paths against the local server.

 ▾ Verification  ·  2 calls                                  × 1 failed
  ▸ ≡ Read    client.test.ts
  ▾ > Bash    npm test -- gateway.test.ts                     × failed
    │ ECONNREFUSED 127.0.0.1:8080
    │ The gateway stopped before the first request.
```

- Group adjacent calls between messages. Prose, visible thinking, native cards,
  images and other visible content end a group. Keep nested work under its
  parent. Add calls as they arrive and update them in place, even if parallel
  calls finish out of order. Infer useful labels from the work itself.
- Show a single call on its own row. Add a group header when a second call
  arrives. Open groups one level by default, including history. Show one header
  per call with its result closed. Keep failures, cancellations and running work
  visible even when the reader folds the group.
- Separate groups and messages with space. Put sibling calls on adjacent rows.
  Use `▸` and `▾`, a compact icon and a matching colored verb. Use regular
  weight for titles and verbs. Align targets. Keep counts beside titles and
  right-align status and change counts. On narrow screens, prioritize failures,
  filenames and change counts over incidental metadata. For long paths, drop
  leading directories before shortening the middle of the filename. Keep the
  start of long commands. Show the full path or command above the result when
  the header cannot show it all. Highlight known shell input, not arbitrary
  output. Leave a blank line between distinct input and result sections when the
  renderer supplies no separation. Keep questions before their answers where the
  renderer makes both unambiguous.
- Tint the expanded header. Give clickable headers and guides a low-contrast
  hover tint. Reserve the stronger highlight for individual actions. Indent the
  result beneath a subtle guide that stops before the next header. Avoid
  repeating the title. Preserve diff syntax, old and new line numbers and
  wrapped continuations. Use a stronger shade of the line background for
  individual changed tokens. Keep just the line tint for broad rewrites.
- Keep notices in order and never count them as calls. A turn-end check can
  close the preceding activity with its own expandable row. Final checks belong
  at the settle boundary. Other notices interrupt the group. Treat compaction
  and branch summaries as milestones, not tools. Preserve Pi's transformations.
- Distinguish tool failures, failed checks and nested failures. Retain explicit
  verification outcomes when folded. A successful command does not establish
  that tests passed or that an earlier failure was resolved.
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

| Input                                           | Behavior                                                                                                                     |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Click a group or call header                    | Toggle only that item without taking editor focus. Reopening a group restores child folds.                                   |
| Click the guide or left padding beside a result | Collapse even when the header is offscreen. Highlight the guide on hover. A drag or click on result text never folds a call. |
| `Ctrl+O` twice                                  | Expand all, then restore previous folds. New groups return to the one-level default.                                         |
| `F4`, then `↑` / `↓`                            | Inspect messages, progress and visible headers in order.                                                                     |
| `←` / `→`, `Enter`                              | Close or open a tool, move to its parent or first child, or toggle it. On a message, `Enter` reveals its beginning.          |
| `Tab`, `C` in inspection                        | Cycle actions, then copy the indicated source.                                                                               |
| `Esc` or `F4` in inspection                     | Return to the editor with the draft intact.                                                                                  |
| `Ctrl+Alt+↑/↓`                                  | Jump between user messages and final replies, skipping progress. Leave Pi's prompt jumps alone.                              |
| Wheel, Page Up / Down, `↓ Latest` or `Ctrl+End` | Scroll the transcript. Latest returns to the end and resumes following output.                                               |

Show the beginning of an expanded result, not its tail. Keep following if the
header stays visible. Otherwise keep the header in view. Preserve the inspected
item and its screen position across reflow. New output must not pull a reader
away from older work. Submitting a prompt resumes following.

`Alt+I` also enters or leaves inspection. Use `--presentable-inspect` to change
that alternate key. Typing a draft or clicking the editor returns to editing.
While inspecting, `C` and `Tab` belong to the selected row.

Use free space on the editor border for Latest and contextual hints. When the
border is unavailable, keep Pi's floating indicator. Reserve no extra row.
Indicate the direction back to offscreen focus. Never let `Enter` silently
submit a draft during inspection. Native questions and permissions take priority
over inspection, previews and shortcuts. Preserve the reader's place and draft.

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
  Pi does not record a separate result for each child. Never run a script to
  reconstruct output or promote nested calls into transcript calls.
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
   guide, then collapse from the gutter. Only the click should fold the call.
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
6. Switch to conversation view, open Work, inspect a result and return to
   activity view. Compare a late result that moves its header offscreen by one
   row with an unrelated reply that should keep following.
