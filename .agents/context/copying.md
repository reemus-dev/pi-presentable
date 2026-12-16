# Copying

A drag selects content. A click on a copy action requests a specific source.
Keep these separate even when a drag starts in the gutter or crosses an icon.
Give selected markers the same contrast as selected text. Respect Pi's
copy-on-select preference.

## Drag selection

| Selection                               | Payload                                                                                                                         |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Fragment of prose or code               | Visible text in reading order without decoration, gutter numbers, guides or soft wraps. Preserve real newlines and indentation. |
| Inline code                             | Keep backticks around every complete span, even when selected alone. Copy partial spans without backticks.                      |
| Block quote                             | Plain text without quote bars. Keep paragraph breaks.                                                                           |
| Link                                    | Copy the label, not the Markdown link. In terminals that print the URL, readers can select it directly.                         |
| Whole list, heading, paragraph or table | Preserve block Markdown, except for links.                                                                                      |
| Code block contents alone               | Plain code without fences so a command can go straight into a terminal.                                                         |
| Entire code block plus other content    | Include fences and the language tag. Blank padding alone does not count.                                                        |

Exclude folded content, hidden instructions and unrelated source. Cancel stale
selections when reflow changes the selected cells. Prefer the visible fragment
when mapping is uncertain. Repeated text alone cannot identify a source row.

## Explicit actions

Offer explicit actions for message Markdown, quoted Markdown, link destinations,
code, the original Bash command, output, the recorded unified edit patch and
written content. Preview the URL on the editor border before copying. Only offer
sources that exist. Label truncated output as an excerpt. For an open extension
body, copy displayed text without terminal controls. Offer Markdown only when
the transformed source is safe and stock Pi renders it identically.

Reveal copy actions in unused cells on hover or inspection. Make hit areas
larger than the glyphs. Use icons, numbering links that share a row. Align local
actions to the content and the message icon to the pane’s right edge on a
separate row even mid-reply. Name the action on the editor border. Keep controls
out of selection and search. Never shift text to show them or require special
fonts or mouse motion.

`src/copy.ts` supplies actions. Paint buttons in the viewport pass in
`src/screen.ts`, outside the document rows Pi searches and `src/selection.ts`
maps to text. Otherwise the controls can change what the reader copies.
