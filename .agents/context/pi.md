# Pi integration

## Pi compatibility

Support the latest stable Pi. Keep older versions working where practical,
without guarantees. Check capabilities, not version numbers. Skip optional
features when absent rather than maintaining parallel implementations.

Upgrade the pinned Pi packages together and run the [review](review.md).
`mise run check` covers the pinned version. Check older versions in scratch
copies with matching Pi packages. List tested versions in the README without
restricting use.

## Transcript selection

`/presentable` opens Pi's selector. Mark the current view and accept either name
as a command argument. Default to `conversation`. Choose `native` to restore
Pi's transcript.

## Preferences

`/presentable-settings` opens in Global scope via `ui.custom`. For untrusted
projects, skip project settings entirely and disable `Tab` scope switching.
Apply each confirmed edit without remounting. `Esc` cancels an edit or closes
the panel. `R` restores the default or inherited value.

Resolve literal dotted keys in `pi-presentable.json` from defaults, Pi's agent
directory, trusted project `.pi`, then the environment. Use `PI_PRESENTABLE_`
plus uppercase words separated by underscores, e.g.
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

Pi already matches results by ID. `src/activity/projection.ts` verifies tool
cards in assistant content order. A slow first call must stay first even when a
later call finishes earlier.

Pi's tool renderer handles one call at a time. A visible card adds spacing. Use
a single group component for adjacent rows. Use Pi's ordered assistant content
and matching cards for live and reopened sessions, never paint order, a parallel
event history or fixture metadata.

Pi can insert notices before or between tool cards while streaming. Preserve
intervening components as native group boundaries regardless of their layout.
Verify the first tool card by ID and name. Never skip a card or cross an
assistant message, user message or skill invocation.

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

These proposals would replace the Pi 1.11.0 workarounds below. They are not
available APIs. Prioritize composition. Keep hooks optional and disposable, with
native fallback on decline or unload.

### 1. Present adjacent items together

`registerToolRenderer` handles one tool. We locate chat by child index, match
`lastMessage` to `toolCallId`, measure `childLines` and unwrap Pi's fold
regions.

**Request:** Let a presenter replace adjacent read-only items in transcript
order, live and restored. Include stable IDs, revisions, message boundaries,
status, finalized attachments (even on textless requests) and native call and
result components without Pi's toggle. Preserve controls and redactions.

### 2. Decorate the viewport

Pi anchors within a child. Our transcript is one child, so shortening headings
on resize shifts the anchor. We correct it after `updateLayout`, paint outside
searchable rows via `compositeScrollToEndIndicator` and intercept
`handleViewportInput` because Pi handles scrollbar presses before components.

**Request:** Expose measured rows, post-layout scroll correction and clickable
decorations after search but before overlays and selection. Include viewport,
editor, track and thumb bounds. Support native Latest and scrollbar dragging.

### 3. Expose Markdown blocks

We read `cachedTokens` and `blocks` because `registerMarkdownTransformer` runs
before parsing. Expose read-only blocks with kind, transformed source ranges and
rendered rows. Allow wider rendering without repeating the transform.

### 4. Expose the reported background

`Theme.colors` guesses missing colors. Expose the optional RGB report from
`resolvedColors.terminal.background` on `Theme` to avoid a second query.

### 5. Map selected cells to text

Instead of replacing `getActiveSelectionText`, let a mapper receive rows, cell
ranges and native text. Accept replacement text, native fallback or
cancellation. Leave gestures, copy-on-select and delivery to Pi.

### 6. Open hyperlinks

Pi calls `openUrl` before component `click`, passing only the URL. Let a
presenter handle or decline [activation](opening.md) with the origin, modifiers
and destination verified on release.

### Follow-up: search inside folds

`TuiAltScreen.refreshSearch` indexes offscreen but not folded rows in
`scrollContentLines`. Index only what expansion would display, by stable ID.
Reveal just the match's enclosing folds before measurement and highlighting.
