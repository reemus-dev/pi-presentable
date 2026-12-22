# Pi integration

## Pi compatibility

Develop and test against the pinned Pi version. Document the tested versions in
the README without restricting which versions users can run. When upgrading,
keep Pi 1.10.0 (the original baseline) and the previously pinned version
working. Check each in a scratch copy with matching Pi packages.
`mise run check` in the checkout covers only the pinned version. Keep older
releases working where the same code or a small capability check suffices.

- Check for required functionality rather than specific Pi versions.
- Skip optional operations when an API is unavailable and doing so is
  straightforward.
- Prefer simple, practical safeguards over compatibility layers, speculative
  fallbacks or version-specific implementations.
- Accept that other Pi versions and extensions may introduce incompatibilities.
  Address concrete problems on their merits.

Compatibility with every Pi release or extension combination is not a goal. When
upgrading Pi, run the [compatibility review](review.md).

## Transcript selection

`/presentable` opens Pi's selector. Mark the current view and accept either name
as a command argument. Default to `conversation`. Choose `native` to restore
Pi's transcript.

## Preferences

`/presentable-settings` replaces the editor through Pi's `ui.custom`. Open in
global scope. `Tab` switches scope. Confirm changes individually and apply them
without remounting the conversation. `Esc` cancels an unfinished edit or closes
the panel. `R` removes the selected key to restore the default or inherit again.

Save only explicit preferences, never interaction state. Resolve each literal
dotted key in `pi-presentable.json` from defaults, Pi's agent directory, the
project's `.pi` directory, then the environment. Use `PI_PRESENTABLE_` plus
uppercase words separated by underscores, e.g.
`PI_PRESENTABLE_TOOLS_GROUPS_DEFAULT_STATE`. Show which values mask an edit.
Preserve unrelated keys and refuse to overwrite unreadable files.

Name keys `feature.property` or `feature.component.property`. Use camelCase
within a segment. [Bundled presenters](../../PRESENTERS.md#choose-a-presenter)
are the exception: preserve literal package and tool names, and skip the
environment layer. Keep defaults and validation in `src/settings/settings.ts`.
In `src/settings/panel.ts`, preview real content or illustrate the property
itself. Never maintain a second imitation of a transcript renderer. Keep the
panel height stable while navigating. Drop illustrations before controls.

Default to Unicode unless `PI_NERD_FONTS=1`. Treat this shared terminal
preference as a fallback for `icons.style` only, below every explicit
Presentable setting. Preview both styles because terminal and font names cannot
establish glyph coverage or spacing. Keep the catalog in `src/theme/icons.ts`
and spacing in the renderer. Keep request and reply markers simple in the
transcript. Reserve participant pictograms for the scrollbar and its previews,
where readers lack the surrounding conversation. Keep inline heading markers,
dense tool labels and continuous guides in Unicode. Measure heading decorations
in terminal cells, not UTF-16 units.

## Mounting and disposal

`src/index.ts` registers the extension. Use a named widget for TUI access and
disposal so the user keeps their own footer. `src/transcript.ts` mounts and
restores the fullscreen layout. Its `mount` owns Pi's hooks and every failure.
Its `conversation` presents frames and input and may throw.

Verify the layout and hooks before attaching. Pi can switch renderers before
disposal. Restore only what the extension owns without assuming the old renderer
is still active. On uncertainty prefer native content and input. Never replay a
failed inspection key as an editor action.

### Attachment

The view takes six hooks: the transcript slot, the layout pass and root mouse on
Pi's document, and the paint pass, selection text and viewport input on the
current renderer.

Another extension may already hold a hook or replace one later, and its handler
may still call ours. Warn once per session and keep running. Let the reader
choose `/presentable native`. Don't reclaim displaced hooks.

Delegate to the handlers present at installation. On disposal, restore those
handlers only where ours are still installed. A wrapper may retain our callback
after disposal, so it must still pass through to the previous handler.

If the transcript structure is unknown, installation fails or the view throws,
undo any partial installation, report the failure and leave Pi in control.

Pi offers a key to the viewport hook, then to the key handler, then to the
focused component. When a failure stops the view in between, consume that key if
the reader was inspecting or a tool result had focus. It was aimed at the
conversation. Pass the next key to Pi.

Pi stops the renderer before it prints the document for an external editor. No
paint pass runs then, so give it the native chat.

Stay silent when Pi switches to its regular renderer. Attach again when
fullscreen returns.

## Projecting the transcript

Pi already matches results by ID. `src/activity/projection.ts` verifies adjacent
cards. A slow first call must stay first even when a later call finishes
earlier.

Pi's tool renderer handles one call at a time. A visible card adds spacing. Use
a single group component for adjacent rows. Use Pi's ordered assistant content
and matching cards for live and reopened sessions, never paint order, a parallel
event history or fixture metadata. Pi can insert a status while streaming, for
example when restoring queued input. Leave it visible between groups and verify
the next card as usual.

`src/pi/stock.ts` verifies stock renderers and reads Pi's pending Edit preview.
Keep host fields out of [presenters](../../PRESENTERS.md). `src/index.ts`
collects a fresh registry before mounting each TUI session. When a bundled
presenter changes, invalidate cached descriptions and settled groups without
repeating external registration. See [tool activity](activity.md) for
composition and fallback.

Cache descriptions by registry, theme and the input snapshots Pi replaces.
`src/frame/frame.ts` can reuse settled rows with fixed headings. Keep in-flight
results, images and native views out of that cache. Their visible content can
change independently of the recorded result.

## Proposed Pi hooks

These are requests for upstream changes, not APIs the extension can use today.
Start with transcript composition. Pi should keep ownership of messages, tool
execution, input and scrolling. Make each hook optional and disposable. Restore
native behavior when the extension declines a change or unloads.

### 1. Present adjacent items together

**Pi 1.11.0:** `registerToolRenderer` handles one tool at a time. A widget can
access the TUI, but `src/transcript.ts` has to locate the chat by child index.
`src/activity/projection.ts` reads `lastMessage` and `toolCallId` to recover
call order. `src/frame/frame.ts` reads the row counts of each child from
`childLines`. `src/activity/native.ts` unwraps mouse regions to preserve custom
controls without a second fold toggle.

**Request:** Offer a presenter the ordered, read-only display items for both
live and restored sessions. Include stable identities, change revisions, message
boundaries, call IDs, status and native components. Include image-only requests
even without a text card. Associate each request with its finalized attachments.
Let the presenter replace a contiguous range with one component. For tools,
expose the rendered call and result without Pi’s fold handler. Keep renderer
controls and redactions intact. A slow first call must stay first even if the
second finishes first.

### 2. Decorate the viewport

**Pi 1.11.0:** `ScrollView` exposes scrolling, but we intercept `updateLayout`
to anchor rows after reflow. Pi keeps the top text in place on resize, but
counts it from the start of a child. Our transcript is one child whose shortened
headings change with the width, so that position drifts.
`src/viewport/screen.ts` replaces `compositeScrollToEndIndicator` to paint
controls outside searchable text. Pi handles scrollbar presses before component
input. We intercept `handleViewportInput` to distinguish a marker click from a
native drag.

**Request:** Provide measured item rows and a scroll correction callback after
layout. After search highlighting and before overlays and selection, accept cell
decorations with hit areas. Supply the viewport and active editor bounds and let
a decoration host Pi’s jump-to-end action. Expose the scrollbar track and thumb
bounds. Let track decorations handle clicks without taking over dragging.

### 3. Expose Markdown blocks

**Pi 1.11.0:** `registerMarkdownTransformer` runs before parsing. For wide
tables and code, `src/messages/messages.ts` reads `cachedTokens` and `blocks`
afterward.

**Request:** Expose read-only top-level blocks for the current width, with kind,
transformed source ranges and rendered lines. Let callers render a block at a
different width without repeating the transform.

### 4. Expose the reported background

**Pi 1.11.0:** `Theme.colors` resolves defaults and guesses missing colors.
`src/theme/surfaces.ts` reads `resolvedColors.terminal.background` to
distinguish an actual report from a guess.

**Request:** Add an optional read-only RGB background to `Theme`, updated with
`colors`. Return `undefined` without a report. Avoid a second terminal query.

### 5. Map selected cells to text

**Pi 1.11.0:** `copyActiveSelectionToClipboard()` copies the current selection.
To omit guides and soft wraps, we replace `getActiveSelectionText`.

**Request:** Pass the selected document rows, per-row cell ranges and native
text to a mapper. Accept replacement text, native fallback or cancellation for
stale rows. Pi should still handle gestures, copy-on-select and delivery.

### 6. Open hyperlinks

**Pi 1.11.0:** `TuiAltScreen` captures an OSC 8 destination on press and calls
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
