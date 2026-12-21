# Images in the conversation

Show enough to recognize an image while scanning. Let the reader compare larger
previews in place or open one image at full recorded quality. Keep previews with
the request or result they explain, live and after reopening. This guide defines
the target behavior and the limits of Pi 1.10.0.

## What counts as an image

Use the image blocks Pi recorded, in order, regardless of the editor, tool or
extension. Pi may have resized or converted them. A preview shows what the
conversation contains, not proof that the model received it. Preserve processing
notes, errors and model-support warnings.

Leave paths, Markdown references and placeholders such as `[Image 2]` in the
text. They don't establish an attachment or its identity. Never read a file or
fetch a URL to reconstruct a preview. Drafts, delivery and recall belong to the
editor. Other media don't need previews.

## Layout

Show one horizontal strip. `images.compact.rows` limits its height (default 3).
At zero, show only the count and keep the expansion control. Expand in place to
at most `images.expanded.rows` per image (default 8). This limit must be at
least the compact height. Preserve aspect ratios and respect Pi's width limit
for each image. Use the available width inside the parent. Don't pad a short
image to the maximum height.

- **Request:** Inside the tinted panel, leave one blank row after the last text
  block. Use `⊕` to enlarge the previews and `⊖` to return to thumbnails. Align
  this control with the text, beside the first row of pixels. Start the first
  image two columns to its right. Keep the panel's usual bottom padding. A
  verified image-only request starts with `❯ ⊕` and the pictures on the same
  row. Keep request images outside Work.
- **Tool result:** Put compact thumbnails directly below the call heading,
  indented like its result. Keep warnings visible even when the result is
  closed. Opening the call enlarges the images with the result. Use only the
  call's disclosure. Keep the renderer's text and controls in detail.
- **Codemode:** Show emitted images with the parent call. In detail, keep them
  in Output, even without text. Don't attribute them to a child without a
  recorded association.

Top-align the images with one column between them. Use no frame, badge or
caption row. Fit whole thumbnails in order, reserving space for `+N` on the
first line when some don't fit. On expansion, replace the compact strip and wrap
larger images onto as many rows as needed. Don't shrink the set to fit.

Keep each call's strip with that call, even in a run of image reads. A strip
doesn't split a group. Closing a group or Work hides its previews. Reopening
restores child folds. Don't repeat thumbnails on the folded heading.

## Interaction

- Click the request's zoom control to resize the strip. Click `+N` to enlarge
  and show all images. For tools, the call heading toggles the whole result.
  Give the request strip its own inspection stop. Use the usual fold keys and
  expand-all behavior. Keep `Enter` on the message itself for returning to its
  beginning.
- Clicking a thumbnail requests [Open](opening.md) for that recorded image,
  never the composite, a reduced copy or today's file. Expansion works
  independently.
- For hover and keyboard inspection, identify the target as `Image 2 of 3` in
  the usual action hint. This is its position within this request or result, not
  a claim about a number in the prose. Don't cover pixels or shift content.
- Only visible image cells can open. Exclude gaps and clipped areas. A drag
  never opens anything. Preserve the draft, scroll anchor and selection. Keep
  graphics commands, image data and strip controls out of copied text and
  search. Search opens activity folds but preserves request zoom.
- Respect Pi's image visibility setting. Without graphics, use a compact text
  indication such as `3 images`. In detail, distinguish images by order, format
  and dimensions when available. Reuse Pi's fallback text. Use `▸` and `▾`
  instead of zoom controls when revealing text details. Omit empty toggles.

## Safe integration with Pi 1.10.0

Require a verified owner. Never match by prompt text, placeholder number or
position in a parallel history. When uncertain, keep Pi's native content and
controls. Don't create messages, persist preview state or require an editor
integration.

### Requests

Restored cards can carry `messageId`. Resolve it with `getEntry`. A skill and
its separate request can share one ID. Show the images once on the request, or
on the skill if it stands alone.

Live cards lack that ID. At `message_start`, retain the original message
reference and the insertion boundary in Pi's chat. At `message_end`, verify the
boundary and require exactly one card after it to show the message's text. Omit
the preview if none or several do. The text confirms a card within that range.
It never identifies one on its own.

Read the images from the message itself, not an index of session history. Later
handlers can replace its content in place while Pi keeps showing the original
text. Compare the text again on every read, live and restored, and omit the
preview if it differs.

Pi can save an image-only request without creating any card, live or on replay.
Without a verified position, omit the strip rather than attach it to a neighbor.
See the [proposed Pi hook](pi.md#1-present-adjacent-items-together).

### Tools and extensions

Verify the call ID and renderer structure. Pi appends its own spacer and image
pairs after the renderer. Compose those images once. Recheck the sources on
result, expansion and settings changes. Leave partial or conflicting content
native.

Show the strip from the card's own result as soon as the call finishes. Pi
records parallel results only once the whole batch finishes, from the same
result it gave the card. Only a `message_end` handler can make them differ. Keep
the card's images then, as Pi does until the session reopens.

Preserve custom controls and redactions. Use verified image blocks, never
arguments or private details, for previews. Presenters can place them in a
section but cannot supply image data. Leave opaque image layouts native. Don't
suppress an independent preview by extension name or because the pixels match.

**Custom messages:** Pi appends no image pairs to these cards. Its default
renderer shows only text. An extension can display its own images, omit them or
change their order. Preserve its presentation. A recorded block alone doesn't
establish which image the renderer chose to show.

### Fullscreen graphics

Use one Kitty placement per visual row of images, with separate cell bounds for
each thumbnail. Pi clips only the first placement on a line. If composition
fails, show one thumbnail and `+N`, then individual images on expansion. Bound
decoding and cache memory. A small placement alone doesn't reduce the payload.
Keep expensive image processing out of the render loop.

Pi repeats the original anchor line when clipping the top of a strip. Its normal
text overlay pass skips image lines. Keep zoom controls and counts on the first
logical row only. Draw guides through the strip without adding them to search or
selection. Recompute targets after reflow.

An overlay touching one thumbnail can hide the entire placement while Pi still
routes clicks beside the overlay. Disable all targets for a hidden placement.

## Review

Use the [conversation review](review.md) widths, live and reopened. Compare
identical prompts with different images, a queued request, a textless request, a
replaced message and a changed or missing original file. Check overflow, a run
of parallel image reads, mixed output and a custom renderer with controls.

Fold Work, resize, clip either end of a strip and switch to Native and back.
Check every target, including after a dialog covers only part of a strip. Drag
across images and guides. Repeat without graphics. Watch for stale pixels,
displaced text, lost warnings and clicks on invisible targets.
