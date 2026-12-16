# pi-presentable

A conversation view for fullscreen Pi. Pi owns the transcript, editor, prompts,
selection and scroll position. Change presentation only. Never modify messages,
execute a tool or persist presentation state to make the view work.

Before changing layout, grouping, interaction, copying or the demo, read the
[conversation design](.agents/context/design.md) for the target behavior and
review cases.

## Where to work

- `src/index.ts` registers the extension. Use a named widget for the TUI and
  disposal so the user keeps their own footer.
- `src/transcript.ts` mounts and restores the version-checked Pi layout.
  `src/projection.ts` verifies adjacent cards against ordered assistant content
  in live and restored sessions. Pi already matches results by ID. Group
  verified text calls regardless of renderer. `src/stock.ts` recognizes stock
  renderers. `src/native.ts` composes Pi's call, result and notice components.
  `src/codemode.ts` projects nested calls for the stock renderer only. Leave
  images and ambiguous matches native.
- `src/conversation.ts` classifies activity independently of Pi.
  `src/history.ts` groups calls and exchanges. `src/folds.ts` owns fold choices.
  `src/frame.ts` measures rows and reuses settled activity. Keep live results
  and custom renderers out of the settled cache. Use `src/stops.ts` for measured
  ownership and ancestry. Native rows can belong to no stop. `src/guides.ts`
  paints collapse guides and handles clicks only on their visible cells.
- `src/orientation.ts` handles search and the return marker. `src/navigation.ts`
  handles inspection and anchors the reader to measured rows. Apply scroll
  corrections after Pi updates its viewport bounds. Guard input by the current
  editor's identity, not the focus at startup. Pi can mount the widget while a
  reload dialog has focus.
- `src/presentation.ts` renders tool groups, `src/changes.ts` renders edits and
  writes, and `src/messages.ts` lays out Pi's parsed Markdown blocks.
  `src/skill.ts` presents Pi's skill card as a request. `src/surfaces.ts`
  derives panel colors from Pi's terminal report and theme.
- `src/copy.ts` handles explicit copy actions. Paint buttons in the viewport
  pass in `src/screen.ts`, not in document rows that Pi searches and selects.
  Keep actions usable without hover or special fonts. Never expose hidden
  thinking.

## Development

Use `mise install`, then `mise run install`. `.mise.toml` is the authority for
commands and tool versions. `mise run check` includes types, lint, formatting
and the offline selection and Pi contract checks. Run those two checks alone
with `mise run test`. `mise run fix` applies safe lint fixes and formats files.
npm installs exact versions published at least 3 days ago, set in `.npmrc`.

Pi loads the TypeScript directly. Keep its runtime modules as host-provided
peers, with exact versions for development.

Run `mise run demo` in a terminal. It mixes real Read, Edit and Write calls in
an isolated workspace with simulated subagents, Web Fetch and Filehooks. Bash
and Codemode are historical. The demo never runs their command or script. Use
`mise run demo -- --compat` for the interrupted turn and unfamiliar policy
review card.

For either scenario, add `--light` or `--theme <file.json>` after `--` to
preview a theme without loading the rest of a Pi profile. `/quit` reopens the
same session. A second `/quit` exits and prints the session path. `/presentable`
opens the view selector. Choose Native to compare with Pi without replacing the
session.

Before changing Pi integration, read the
[hook proposal](.agents/context/pi-integration.md). Before supporting a new Pi
version, compare live and reopened output at 54, 80 and 130+ columns. Check that
the slow first call stays first, the failure stays visible when folded and the
policy review opens inside the four-call group with both its call and result.
Inspect with `F4` and a draft in place. Check paging away and returning with
`Enter`, the native prompt, `↓ Latest`, reload and return to native rendering.

Use only synthetic fixtures. Get approval before adding automated tests,
installing into a daily Pi profile or using a live provider.
