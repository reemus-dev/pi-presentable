# Copying

A drag selects content. A click on a copy action requests a specific source.
Keep these separate even when a drag starts in the gutter or crosses an icon.
Give selected markers the same contrast as selected text. Respect Pi's
copy-on-select preference.

## Drag selection

| Selection                                     | Payload                                                                                                                         |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Fragment of prose or code                     | Visible text in reading order without decoration, gutter numbers, guides or soft wraps. Preserve real newlines and indentation. |
| Inline code                                   | Keep backticks around every complete span, even when selected alone. Copy partial spans without backticks.                      |
| Block quote alone                             | Keep inner Markdown without the outer `>` markers. Copy fragments without quote bars.                                           |
| Link                                          | Copy the label, not the Markdown link. In terminals that print the URL, readers can select it directly.                         |
| Whole list, heading, paragraph or table       | Preserve block Markdown, except for links.                                                                                      |
| Code block contents alone                     | Plain code without fences so a command can go straight into a terminal.                                                         |
| Entire code block or quote plus other content | Include fences and the language tag or the outer `>` markers. Blank padding alone does not count.                               |

Exclude folded content, hidden instructions and unrelated source. Cancel stale
selections when reflow changes the selected cells. Prefer the visible fragment
when mapping is uncertain. Repeated text alone cannot identify a source row.

## Explicit actions

Offer only sources that exist. The built-in presenters below require verified
stock renderers. Other explicit presenters can supply sources they recognize and
know are safe. Generic composition uses only displayed content. Strip terminal
controls from output. Label truncated output and partial reads as excerpts.

| Content               | Copy source                                                      |
| --------------------- | ---------------------------------------------------------------- |
| Message               | Complete, safe Markdown after Pi's transformations.              |
| Block quote           | Inner Markdown without the outer `>` markers.                    |
| Link                  | Destination URL. Preview it on the editor border before copying. |
| Code block            | Code without fences.                                             |
| Bash                  | Original command and output as separate actions.                 |
| Read, List and Search | Recorded output.                                                 |
| Edit                  | Recorded unified patch.                                          |
| Write                 | Written content.                                                 |
| Codemode              | Script and output as separate actions.                           |
| Nested Codemode call  | Recorded argument preview and error, as an excerpt.              |

Offer whole-message Markdown only when every part is available and safe.
Preserve independently safe local actions even when the whole message cannot be
copied. Never include hidden instructions or bypass redactions.

For an open extension body, copy displayed text without terminal controls. Offer
Markdown only when the transformed source is safe and stock Pi renders it
identically. Respect the renderer's redactions.

Keep link destinations with the rendered block. A file can appear or disappear
while Pi reuses those rows. Only copy a rewritten link’s original destination
when it resolves to that exact file URL under Pi’s path and line-number rules.
Replaying a custom resolver alone cannot verify a redacted URL.

## Controls

Reveal copy actions in unused cells on hover or inspection. Make hit areas
larger than the glyphs. Use icons. Number link icons that share a row. Align
local actions to the content and the message icon to the pane's right edge on a
separate row even mid-reply. Name the action on the editor border. Keep controls
out of selection and search. Never shift text to show them or require special
fonts or mouse motion.

`src/messages/copy.ts` supplies actions. `src/viewport/buttons.ts` paints their
buttons in the viewport pass in `src/viewport/screen.ts`, outside the document
rows Pi searches and `src/messages/selection.ts` maps to text. Otherwise the
controls can change what the reader copies.
