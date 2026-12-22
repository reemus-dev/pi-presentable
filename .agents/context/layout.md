# Reading and layout

Distinguish conversation from work, not just user from assistant. Keep both in
one chronological transcript with one scroll position.

| Content       | Marker and alignment                                  | Background                               |
| ------------- | ----------------------------------------------------- | ---------------------------------------- |
| User          | `❯` once, centered reading column                     | Subtle user tint, edge to edge           |
| Progress      | `○` once per update, aligned with tools               | Terminal background                      |
| Tool activity | Use the full transcript width for headers and results | Plain until expanded, hovered or focused |
| Final reply   | `●` once, same column as the user                     | Subtle reply tint, edge to edge          |

## Reading width

Center requests, replies, skills and request images in one reading column
(`reading.width`: 88 by default, `full` keeps gutters). Align blocks left.
Center wide tables and code independently. Preserve indentation.

Stream unclassified prose in the reading column. Move it only if a tool call
identifies it as progress.

Underline H1. Use markers and hanging indents for H2–H6. Paint level labels in
spare margin cells outside search and selection. Glyphs shown are Unicode
defaults.

### Tables

Keep the header rule. When cells wrap, keep the row dividers too. For unwrapped
tables with six or more body rows, alternate subtle backgrounds so readers can
track rows across columns without adding height.

## Alignment and spacing

Keep the gap before a new request so each reply reads with its own request.
Align visible thinking, progress and tool headings on the left across the full
transcript width. Indent results under their calls. Neither opening a result nor
hovering a row should change the list's boundaries. Keep Pi's scrollbar width,
thumb and visibility settings.

## Panel colors

Use the terminal background for visible thinking and progress. Give requests and
final replies one small step in lightness from that background, lighter in dark
themes and darker in light themes. Give code one more step from its parent,
keeping the same hue. Keep saturation low. Use the active Pi theme for tints,
not text or link colors as backgrounds.

`src/messages/messages.ts` lays out Pi's parsed Markdown blocks.
`src/theme/surfaces.ts` derives panel colors from Pi's terminal report and
theme. See [tool activity](activity.md) for tool colors and guides.

## Skills

In `src/messages/skill.ts`, show a skill as `❯ ▸ [skill] /name` in the request
panel. Center the expanded Markdown in the reading column. Preserve Pi's
transformations and expansion controls. With arguments, keep the separate user
message as the request.

See [Images](images.md) for attachments on requests and skill invocations.
