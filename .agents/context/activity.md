# Tool activity

Readers should see what the agent did without opening every group. They should
be able to inspect a result, copy part of it and return to their draft without
losing their place.

The same rules must work in live and reopened sessions without relying on demo
fixtures.

## Grouping completed work

Group intermediate activity under Work once a reply finishes. Use visible
requests and replies, not live agent or turn IDs, so reopened sessions have the
same boundaries. Never group through native warnings, uncertain boundaries,
interruptions or a truncated reply.

Start with Work open, even in reopened sessions. Only the reader closes it. A
new request leaves earlier folds alone. Neither finishing a turn nor starting
another means the reader has finished reading the intermediate work.

Keep **Work** on the terminal background. Put the call count and distinct file
count beside the heading. Reserve the right edge for failures, including failed
checks and nested failures. Prefer failures over counts when space is tight.
Leave filenames, line counts, timing and successful checks with their calls.

Single calls need no group heading. For multiple calls, omit the group heading
only when Work contains a single run of calls and its attached checks, groups
start expanded and the reader has never used that group's fold. Keep the heading
when Work also contains progress or thinking.

Keep folds in memory only. Reopening Work restores its child folds.

`src/activity/activity.ts` models a call. `src/activity/history.ts` groups calls
and exchanges. `src/activity/folds.ts` owns fold choices. Keep tool names,
payload parsing and special handling in presenters, not in these consumers.
Prefer presenters in the extensions that own the data. Use
[bundled presenters](../../PRESENTERS.md#contribute-a-bundled-presenter) for
third-party tools that need explicit opt-in.

## Groups and calls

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

Group adjacent calls between messages. Prose, visible thinking, standalone
native cards and other intervening content end a group. Keep
[image previews](images.md) and nested work with their calls. Add calls as they
arrive and update them in place, even if parallel calls finish out of order.

Keep progress as selectable prose, separate from tool headings. Show single
calls alone and infer a factual heading for multiple calls.
`tools.groups.defaultState` starts groups expanded by default, with each result
closed. Apply changes only to untouched groups. Keep failures, cancellations and
running work visible even when folded. Temporarily reveal pending calls during
native prompts without changing the reader's fold choices.

## Composing renderers

Group verified calls by default, regardless of renderer. Renderer recognition
enables richer labels and copy actions, not grouping.

A renderer may show the entire script in the call or redact sensitive arguments.
Preserve both call and result, including their interactions.

- Generic composition uses only the visible renderer, never raw payloads.
- An explicit [presenter](../../PRESENTERS.md) can interpret recognized data.
  Built-in, bundled and external presenters share one public contract. Decline
  unknown shapes and preserve redactions, native controls and hidden entries.
- If a tool has no call renderer, Pi's compact fallback heading is a valid
  preview.
- If no safe heading exists, use the tool label alone.
- Leave uncertain matches and unsafe layouts in Pi's native view.

Give each fold one owner. Pi wraps both call and result in click-to-toggle
regions. Bypass those regions, not controls installed by the tool's extension.
Avoid duplicate titles. Lift matching plain titles into the header with their
useful context. Drop only the title's own separator. Keep the body and its
controls together.

Use `src/activity/native.ts` to compose Pi's call, result and notice components.
See [Pi integration](pi.md) for card matching and [copying](copying.md) for safe
sources.

## Headers and expanded results

Separate groups and messages with space. Put sibling calls on adjacent rows. Use
`▸` and `▾`, a compact icon and a matching colored verb. Use regular weight and
the theme accent for groups. Use Pi's tool colors directly. Mixing indexed
colors converts them to RGB and discards the terminal's palette.

Align targets. Keep counts beside titles and right-align status and change
counts. On narrow screens, prioritize failures, filenames and change counts over
incidental metadata. For long paths, drop leading directories before shortening
the middle of the filename. Keep the start of long commands. Show the full path
or command above the result when the header cannot show it all.

Show configured timeouts only on expanded calls. Keep actual timeout failures
visible. Highlight known shell input, not arbitrary output. Leave a blank line
between distinct input and result sections when the renderer supplies no
separation. Keep questions before their answers where the renderer makes both
unambiguous.

Indent each level by two columns. Tint expanded call headers.

## Collapse guides

Draw one quiet, continuous guide below each open disclosure in Work, including
Work itself, groups and nested tools. Alternate solid and dashed lines by depth.
On hover, make just that guide bright and solid. Skip standalone cards,
including their padding. Keep guides out of selection and search.

Use `src/frame/presentation.ts` for groups and `src/viewport/guides.ts` for
guides. Only the visible guide cells collapse that level. A wider hit area would
make adjacent text behave like a button. See [interaction](interaction.md) for
gestures.

## Notices and outcomes

Keep notices in order and never count them as calls. A turn-end check can close
the preceding activity with its own expandable row. Final checks belong at the
settle boundary. Other notices interrupt the group and remain visible when Work
folds. Compaction and branch summaries are milestones that prevent folding
through them. Preserve Pi's transformations.

Leave unrendered custom messages visible. Show provider errors once and mark
unexecuted calls as not run. Distinguish cancellation from failure. Show the
reason for a stock failure when space permits. Show elapsed time on running
calls and a short tail for slow stock Bash output. Reveal a pending stock target
in full during a native prompt without taking input from Pi.

Distinguish tool failures, failed checks and nested failures. Show recorded
check outcomes in folded tool groups. Neither a successful command nor a
renderer's title establishes that tests passed or that an earlier failure was
resolved.

## Edits and writes

In `src/activity/changes.ts`, preserve diff syntax, old and new line numbers and
wrapped continuations. Use a stronger shade of the line background for
individual changed tokens. Keep just the line tint for broad rewrites.

Pi records `details.diff` for display and `details.patch` for copying an Edit. A
Write does not record the previous file. Preserve available live previews. Stock
Write shows the new content, not a before-and-after comparison. On replay show
written content when that is all that remains. Never infer creation or
reconstruct a historical change from today's files or screen rows.

## Nested calls

For stock Codemode (`src/presenters/codemode.ts`), keep Script, Calls and Output
under the parent. Each child call can expose its recorded argument preview,
status, cost, timing and error. Count successful nested Edit and Write targets
once per distinct recorded path alongside direct changes. Require a complete
path value, even inside a truncated preview. Show written lines only with
complete content. Use that preview alone. Pi keeps full arguments only on
replay, so using them would make live and reopened sessions disagree. Pi does
not record a separate result for each child. Never invent edit statistics, run a
script to reconstruct output or count children as top-level calls.
