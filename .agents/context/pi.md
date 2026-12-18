# Pi integration

## Transcript selection

`/presentable` opens Pi's selector. Mark the current view and accept either name
as a command argument. Default to `conversation`. Choose `native` to restore
Pi's transcript.

## Mounting and disposal

`src/index.ts` registers the extension. Use a named widget for TUI access and
disposal so the user keeps their own footer. `src/transcript.ts` mounts and
restores the version-checked fullscreen layout. Its `mount` owns Pi's hooks and
every failure. Its `conversation` presents frames and input and may throw.

Keep private Pi access version-checked and reversible. Pi can switch renderers
before disposal. Restore only what the extension owns without assuming the old
renderer is still active. Warn once on an unsupported version. On uncertainty
prefer native content and input. Never replay a failed inspection key as an
editor action.

### Attachment

Present the conversation only while all six hooks are in place: the transcript
slot, the layout pass and root mouse on Pi's document, and the paint pass,
selection text and viewport input on the current renderer. A partial view
misleads. Without root mouse, a click in the editor leaves inspection active.
Without selection text, a reflow leaves the selection on other text.

Install the hooks together or not at all, and undo a partial installation.
Install them last and release them first, so no other failure can strand one.
Another extension can take a hook at any time, and no entry point is certain to
run again afterwards. Check all six before presenting a frame, acting on input
or mapping a selection. When a hook is unavailable or lost, restore Pi, report
it and wait for `/presentable conversation`. Never retry unprompted or stay half
attached. Once restored, pass any callback another extension still holds
straight to Pi.

Pi offers a key to the viewport hook, then to the key handler, then to the
focused component. When a failure or a lost hook stops the view in between,
consume that key if the reader was inspecting or a tool result had focus. It was
aimed at the conversation. Pass the next key to Pi.

Stay silent when Pi switches to its regular renderer. Attach again when
fullscreen returns.

## Projecting the transcript

Pi already matches results by ID. `src/projection.ts` verifies adjacent cards. A
slow first call must stay first even when a later call finishes earlier.

Pi's tool renderer handles one call at a time. A visible card adds spacing. Use
a single group component for adjacent rows. Use Pi's ordered assistant content
and matching cards for live and reopened sessions, never paint order, a parallel
event history or fixture metadata. Pi can insert a status while streaming, for
example when restoring queued input. Leave it visible between groups and verify
the next card as usual.

`src/stock.ts` recognizes stock renderers for specialized presentation. See
[tool activity](activity.md) for how to compose renderers and when to leave
content native.

`src/frame.ts` reuses settled activity. Keep live results and custom renderers
out of the settled cache. Their visible content can change independently of the
recorded result.

Before supporting a new version, run the [compatibility review](review.md).

## Proposed Pi hooks

These are requests for upstream changes, not APIs the extension can use today.
Start with transcript composition. Pi should keep ownership of messages, tool
execution, input and scrolling. Make each hook optional and disposable. Restore
native behavior when the extension declines a change or unloads.

### 1. Present adjacent items together

**Pi 1.10.0:** `registerToolRenderer` handles one tool at a time. A widget can
access the TUI, but `src/transcript.ts` has to locate the chat by child index.
`src/projection.ts` reads `lastMessage` and `toolCallId` to recover call order.
`src/native.ts` unwraps mouse regions to preserve custom controls without a
second fold toggle.

**Request:** Offer a presenter the ordered, read-only display items for both
live and restored sessions. Include stable identities, change revisions, message
boundaries, call IDs, status and native components. Include image-only requests
even without a text card. Associate each request with its finalized attachments.
Let the presenter replace a contiguous range with one component. For tools,
expose the rendered call and result without Pi’s fold handler. Keep renderer
controls and redactions intact. A slow first call must stay first even if the
second finishes first.

### 2. Decorate the viewport

**Pi 1.10.0:** `ScrollView` exposes scrolling, but we intercept `updateLayout`
to anchor rows after reflow. `src/screen.ts` replaces
`compositeScrollToEndIndicator` to paint controls outside searchable text. Pi
handles scrollbar presses before component input. We intercept
`handleViewportInput` to distinguish a marker click from a native drag.

**Request:** Provide measured item rows and a scroll correction callback after
layout. After search highlighting and before overlays and selection, accept cell
decorations with hit areas. Supply the viewport and active editor bounds and let
a decoration host Pi’s jump-to-end action. Expose the scrollbar track and thumb
bounds. Let track decorations handle clicks without taking over dragging.

### 3. Expose Markdown blocks

**Pi 1.10.0:** `registerMarkdownTransformer` runs before parsing. For wide
tables and code, `src/messages.ts` reads `cachedTokens` and `blocks` afterward.

**Request:** Expose read-only top-level blocks for the current width, with kind,
transformed source ranges and rendered lines. Let callers render a block at a
different width without repeating the transform.

### 4. Expose the reported background

**Pi 1.10.0:** `Theme.colors` resolves defaults and guesses missing colors.
`src/surfaces.ts` reads `resolvedColors.terminal.background` to distinguish an
actual report from a guess.

**Request:** Add an optional read-only RGB background to `Theme`, updated with
`colors`. Return `undefined` without a report. Avoid a second terminal query.

### 5. Map selected cells to text

**Pi 1.10.0:** `copyActiveSelectionToClipboard()` copies the current selection.
To omit guides and soft wraps, we replace `getActiveSelectionText`.

**Request:** Pass the selected document rows, per-row cell ranges and native
text to a mapper. Accept replacement text, native fallback or cancellation for
stale rows. Pi should still handle gestures, copy-on-select and delivery.

### 6. Open hyperlinks

**Pi 1.10.0:** `TuiAltScreen` captures an OSC 8 destination on press and calls
its private `openUrl` callback before dispatching a component `click`. The
callback receives only the URL. It cannot distinguish modifiers, identify the
originating component or verify that the destination hasn't changed.

**Request:** Let Pi own hyperlink gestures and expose a configurable opener.
Allow a presenter to handle or decline an activation with its destination,
origin and modifiers. Verify the target on release. Preserve native handling
when the presenter declines. See [opening](opening.md).

### Follow-up: search inside folds

`TuiAltScreen.refreshSearch` indexes `scrollContentLines`. Offscreen rows count,
but folded rows do not. Let a presenter supply searchable text for folded items
by stable ID and reveal a match before Pi measures and highlights it. Searching
for `ENOENT` should open only the enclosing folds. Index only what the expanded
renderer would display, never hidden thinking or raw tool payloads.
