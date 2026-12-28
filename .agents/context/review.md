# Conversation review

Start by reading a busy exchange without opening anything. Can you find the
request, the latest update, anything that needs a response and the outcome?
Inspect one detail and return to the draft without losing your place.

Use synthetic sessions at 54, 80 and 130+ columns, live and reopened. Compare
stock Pi first, then optional renderers. Keep a draft in the editor.

## When upgrading Pi

- `mise run demo`: check project overrides. Verify the final Edit diff and patch
  copy live and after reopening.
- `mise run demo -- --compat`: confirm Project is unavailable. Inspect the
  policy review call and result in the four-call group, under one heading with
  one disclosure.
- Both: the slow first call stays first. Failures remain visible when folded.

Inspect with `Alt+I` and a draft in place. Check paging away and returning with
`Enter`, the native prompt, `↓ Latest`, reload and return to native rendering.

## Cross-feature scenarios

1. **Scanning.** Fold and reopen the 14-call group. Check chronological order
   and alignment. Across the conversation, find an earlier failure and a later
   outcome without opening every result.

2. **Guides.** Expand a 100-line edit while work continues. Scroll into it, drag
   across the guides, then click each guide and the cells beside it. Only a
   click on the exact guide cell should collapse its level.

3. **Folds and focus.** Leave several calls open. Press `Ctrl+O` twice and
   resize. The original folds should return. Answer a native prompt while
   inspecting older work. Return to Latest with the draft intact.

4. **Copy fidelity.** Drag across the entire shell block alone, then include the
   preceding sentence. Expect plain code first and fenced Markdown second. Check
   that only complete inline code spans retain backticks. Try a list, a table,
   wrapping, tabs, repeated lines, wide and combining characters, and a recorded
   patch. A payload preview does not prove clipboard delivery.

5. **Renderer controls.** Distinguish the two running subagents by their
   assignments. Expand Web Fetch. Clicking ordinary text should leave it open.
   Clicking its guide should collapse it. Open a failed Filehooks report without
   changing either neighboring group. In Codemode, inspect the failed child and
   return to Calls with the keyboard. Check the same gestures on an unfamiliar
   renderer.

6. **Search and folds.** Close one Work and open a result in another. Submit a
   request. Both should stay as you left them. Search for `ENOENT`. Exit search
   and inspect the selected match. Its enclosing folds should remain open while
   unrelated folds return to their previous state.

7. **View selection and following.** The selector should mark the current view
   and leave it unchanged on cancel. Switch to Native and back. While following,
   let an expanded result grow enough to push its header one row offscreen. Keep
   that header visible. An unrelated reply should not interrupt following.

8. **Message layout.** With the scrollbar visible, hover the first request and
   reply. Check that message and code copy buttons appear without shifting text.
   Expand both skills and check request boundaries and Markdown alignment.

9. **Returning.** Leave between calls and before a reply. Jump past the unseen
   divider to Latest and scroll back. It should still appear above the first new
   activity. Scroll it above the viewport. It should disappear without moving
   the viewport or breaking clicks on the following call.

10. **Scrollbar navigation.** Jump to a request and a reply from the scrollbar.
    Fold Work and resize. Markers should follow rendered positions. Drag from a
    marker and the thumb. Both should scroll normally. In a dense transcript,
    scroll a shared preview without moving the transcript, then choose a
    message. Keep the draft intact.

11. **[Images](images.md).** Find “Do the catalog thumbnails match” in the demo.
    Compare the coast, pine and peaks in the request with the three Read
    results. Enlarge the request and inspect the mobile crop in Codemode’s
    Output. Fold Work. Only the request images should remain, at the chosen
    size.

12. **[Opening](opening.md).** Click the “policy check” link in the reply about
    the second send. Hover a Read heading. Click `↗` to open the file and the
    filename to fold. Compare opening `desktop/coast.png` from the heading with
    opening its recorded image from the thumbnail. Drag across each target.
    Expect selection without opening. The demo inherits `TERMINAL_OPENER`.

13. **Settings.** Open `/presentable-settings` over a busy exchange. Check both
    icon samples and adjust reading width while watching the real conversation.
    Cancel a partial edit. Switch to Project and override a value, then restore
    inheritance. Check that changing group defaults preserves manual folds. Try
    zero compact rows, equal heights and invalid input. Expand the recorded
    **Ask User Question** call. Enable its bundled presenter and check that the
    question appears above the answer without closing the row. Reopen the
    session and disable it again. Check a short terminal and mouse as well as
    keyboard controls.

## Checks beyond the demo

- With an Edit approval prompt, verify the preview before execution.
- With an interactive renderer that redacts data, verify that a heading-only
  presenter preserves both controls and redactions.
- Stream prose without provider phase metadata. A long reply should stay in
  place when it ends. If a tool call follows instead, the prose can move into
  alignment with activity.
- Use Write to overwrite an existing synthetic file. Creating a file won't
  exercise the comparison. Compare the live Write with and without an optional
  renderer, then reopen the session. Report lost previews before recommending a
  replacement.
- Edit a file directly and write the same path successfully inside Codemode.
  Expect one distinct file and two top-level calls. Verify that a truncated
  argument preview counts a complete path but not a partial one.
