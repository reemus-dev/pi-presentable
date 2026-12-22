# Opening transcript content

Presentable identifies **what** the reader clicked. The opener decides **how and
where** to open it. Use one opening policy across terminal applications. Keep
Presentable useful without a particular terminal, plugin or configuration.

## What opens

| Plain click                                                 | Result                                                                             |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Markdown link in a conversation message                     | Open the destination Pi rendered, including behind a label or across wrapped rows. |
| Stock Read, Edit, Write or List heading, including its path | Toggle the result.                                                                 |
| `↗` on one of those headings                                | Open the file or directory, without toggling the result.                           |
| [Thumbnail](images.md#interaction)                          | Open that individual image. Keep expansion separate.                               |

Use structure, not terminal detection, to decide what gets an action. The same
reference should work at any width. Leave ordinary paths to the terminal, even
in backticks, commands, diffs and logs. Preserve links and controls supplied by
other renderers. Generic composition never infers targets from private arguments
or results. A presenter can explicitly supply a recognized `openPath`.

For a verified stock heading, use the complete path argument as Pi resolves it,
not the displayed label. Omit Open on queued, cancelled and unexecuted calls. An
interrupted stream can leave a partial filename even with a final error result.
In `Read …/messages.ts:457-677`, the range describes the read. It isn't part of
the filename or a request to jump to a line. Open the file as it exists now. For
an image, use the bytes Pi already has. Don't maintain snapshots or look up an
original file to substitute for an image.

## Interaction

- Reveal `↗` beside [Copy](copying.md#controls) on hover or inspection. Match
  Copy's hover styling. Use free cells, never an extra row. Don't add buttons to
  links or over images. Keep opening instructions and destinations off the
  editor border.
- Let Pi start a drag anywhere. On a plain primary click, open once. Verify the
  original row owner and action on release. Cancel on drag, overlays or
  scrolling, except when live output advances under a still pointer. Then
  recheck Copy, `↗` or the thumbnail at its original document position, never
  the new row. Markdown links still require Pi's same-cell click.
- Preserve native modified clicks. Give `↗` an absolute `file:` hyperlink where
  supported. Keep `C` for Copy and `Enter` for navigation and folding.

## Opener configuration

- **Unset or empty `TERMINAL_OPENER`:** preserve native link handling where
  possible. Otherwise use the platform default without a shell.
- **Set:** run this trusted POSIX shell command for every plain activation
  Presentable handles, including all Markdown link schemes. Keep routing rules
  outside Presentable.

## Passing the target

Start `sh` directly with separate arguments, equivalent to:

```sh
sh -c "$TERMINAL_OPENER" -- "$target"
```

Only the configured command is shell code. `--` occupies `$0`. Pass the absolute
path or URL as `$1`. The command must quote `"$1"` to keep it one argument.
Never interpolate the target into shell code or evaluate it again. Inherit the
terminal environment, including the originating pane. Don't block the UI, invoke
an agent tool or change system associations.

- **Files and directories:** Resolve relative paths against the conversation's
  working directory. Leave symlink resolution and existence checks to the
  opener. Pi 1.10 drops a leading `@` and replaces Unicode spaces in tool paths,
  while Pi 1.11 keeps them. `identifyPaths` in `src/pi/paths.ts` asks Pi which
  rule applies. If Edit found a different spelling, use it for the heading, Open
  and file count only when the recorded success message and patch agree on a
  valid variant. Never search the filesystem for a plausible alternative.
- **URLs:** Preserve the scheme, query and fragment, including for `file:` URLs.
  The opener decides which schemes to allow, confirm or refuse. Pi 1.11 resolves
  file links itself and shows a link that leads nowhere as plain text. Open what
  Pi resolved and leave plain text alone. Copy the original target.
- **Images:** On activation, export the individual image's recorded bytes to a
  private file with the appropriate extension in the system temporary directory.
  Pass its path to the configured or default opener. Leave cleanup to the OS.
  The viewer may still need the file after the opener exits.

Keep process output out of the terminal and transcript. Paths and URLs can
appear in process listings. Stay quiet on success. On a nonzero exit, launch
failure or interrupted handoff, use `tui.flash()` with a short, sanitized reason
or `Open failed`. Never retry through another route.

## Compatibility checks

Pi compares document cells on release. Following live output can turn a button
click into a selection and trigger copy-on-select. Handle stationary releases on
controls in `src/viewport/controls.ts` before Pi makes that comparison.

Don't replace `openUrl` globally. It also handles links outside the transcript,
including in sign-in dialogs. Pi's launcher starts in `/` and doesn't report
launch failures to the extension.

[UNTIL] Pi exposes a [hyperlink hook](pi.md#6-open-hyperlinks), Pi 1.11.0 routes
`release` to the transcript before acting on its private `pressedUrl`. For an
owned Markdown link that needs routing, verify the original target against
`getOsc8LinkAtColumn` on `getScreenLines()` and the current row owner. Clearing
only that pending URL lets Pi dispatch the component `click` itself. Cancel a
stale activation rather than opening either destination. Preserve native
behavior when the host is unfamiliar.

Without OSC 8, keep Pi's printed URLs. To locate the clickable labels, mark link
tokens in a private render and require the same visible rows. Don't search for a
label in the text. It may appear more than once.

Pi reports Shift, Alt and Ctrl, not Cmd. Test terminal gestures in the terminal.
Linked icons can reveal paths. Never export images before activation.

Use the [review](review.md) widths with a draft, live and reopened. Check a
wrapped label, a relative link, a shortened Read with a range, a directory and
an image. Compare plain click, native modified clicks and drag selection. Check
with and without OSC 8 and a configured opener. Verify that spaces, quotes and
shell metacharacters reach the opener unchanged in one argument. A successful
click should open once and a refused request not at all.
