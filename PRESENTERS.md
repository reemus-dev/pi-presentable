# Presenters for Pi extensions

A presenter describes a visible tool call, custom message or custom session
entry. Presentable draws the heading and body, groups activity, manages folds
and handles selection, Copy and Open. You don't need a presenter for an ordinary
Pi renderer. Use one to add information that only your extension understands.

Keep using Pi's renderer APIs for interactive controls and for the native
transcript.

Until Presentable reaches 1.0, new releases may introduce breaking changes to
the public presenter API.

## Choose a presenter

Presentable automatically handles Pi’s stock tools and Codemode. Extensions can
register their own presenters when Pi loads them. If you maintain the extension,
ship its presenter alongside the renderer so both can evolve together.

**Bundled presenters** support third-party tools and are off by default. To see
rpiv’s questions alongside your answers, previews and notes, open
`/presentable-settings` and enable **Ask User Question** globally or for the
current project. Existing rows update immediately. The equivalent
`pi-presentable.json` setting is:

```json
{
  "presenters.@juicesharp/rpiv-ask-user-question.ask_user_question": true
}
```

Use a JSON boolean. Project overrides require Pi’s trust. Bundled presenters
have no environment variable override. The package name identifies the intended
extension, not the origin of a recorded call. Leave this off if another
extension supplies `ask_user_question`.

## Try a heading change

Save this as `~/.pi/agent/extensions/presenters.ts` and run `/reload`.

```ts
import type {RegisterIntegration} from "pi-presentable/api";
import type {ExtensionAPI} from "@earendil-works/pi-coding-agent";

export default function headings(pi: ExtensionAPI) {
  pi.events.on("presentable:register:v1", (payload) => {
    const register = payload as RegisterIntegration;
    register("example/headings", (api) => {
      api.presentTool("bash", (_call, next) => ({...next(), icon: "$"}));
    });
  });
}
```

Pi erases the type imports. No runtime import or separate loader is needed. For
editor support, use a local checkout as a development dependency, e.g.
`"pi-presentable": "file:../pi-presentable"`. The package isn't published. See
[the type reference](src/api.ts) and [built-in presenters](src/presenters/).

Subscribe in the extension factory, not in `session_start`. Presentable emits
once per TUI session before mounting. Install synchronously. Registration closes
when the event returns. Switching views keeps the same registrations. If
Presentable isn't loaded, nothing calls your listener.

## Describe your own data

Use exact names or an array of names. Message and entry keys are independent,
even when the `customType` matches. Only visible cards participate. Partial
non-text results and unverified image layouts can bypass presenters. To replace
a tool body without inheriting a native heading, supply both `label` and
`target`. Otherwise unsafe native composition leaves the card with Pi.

```ts
register("example/build", (api) => {
  api.presentTool("build", ({args}) => {
    if (typeof args.project !== "string") return;
    return {label: "Build", target: args.project}; // Keep Pi's interactive body.
  });

  api.presentMessage("build-report", ({content, details, native}) => {
    if (!native.hasRenderer) return;
    if (typeof content !== "string" || typeof details !== "boolean") return;
    return {
      label: "Build checks",
      target: "Compiler",
      check: "turn",
      outcome: details ? "passed" : "failed",
      detail: {kind: "markdown", text: content},
    };
  });

  api.presentEntry("build-report", ({data}) => {
    if (typeof data !== "string") return;
    return {
      label: "Artifact",
      target: {kind: "path", text: data},
      openPath: data,
    };
  });
});
```

- **Recognize the data first.** Older sessions may contain different shapes.
  `native.label` comes from the tool definition. Only `native.isStock` verifies
  Pi's built-in renderer. `native.liveDiff` can supply a pending stock Edit
  preview. For messages, keep Pi's body when `native.hasRenderer` is false to
  preserve Markdown transformations. Respect your renderer's redactions.
- **Handle partial calls.** `argsComplete` tells you whether the full arguments
  are available. `result` can be absent. While `isPartial` is true, Pi hasn't
  finalized the result, even if an interruption ended the call. Use `state` for
  the execution outcome.
- **Use recorded data.** Presenters receive isolated snapshots. Content blocks
  expose `type` and optional `text`, not image bytes. Use plain objects and
  arrays for `details` and entry `data`. Live callbacks, accessors and class
  instances aren't available.
- **Return plain data synchronously.** Treat inputs as read-only. Don't run a
  tool, read a file, update state or depend on wall time. Presentable can reuse
  the result until the inputs change. `api.text(content)` extracts text blocks
  and strips terminal controls. `api.icons` supplies Unicode glyphs.
- **Decline with `undefined`.** Last registration wins, with external presenters
  ahead of bundled and built-in ones. `next()` evaluates the remaining
  candidates once. Returning a description replaces the next one, it doesn't
  merge with it. Spread `next()` to retain its behavior. To decorate only a
  match, use `const base = next()` then `return base && {...base, icon: "$"}`.
  If all decline, Presentable composes Pi's visible content or leaves the card
  native.

## Contribute a bundled presenter

Use [rpiv Ask User Question](src/presenters/bundled/rpiv-ask-user-question.ts)
as a reference. Add a module under `src/presenters/bundled/` that uses only
public presenter APIs and existing dependencies. Return a `ToolPresenter` from
its factory. Decline unfamiliar calls, including tools with the same name but
incompatible arguments. Verify the result live and after reopening a session.

Add one declaration to [src/presenters/bundled.ts](src/presenters/bundled.ts)
with the package name, tool name, label, description and factory. Presentable
derives the switch and its `presenters.<package>.<tool>` key. Each tool needs
its own opt-in.

## Defaults and limits

| Field                      | Behavior                                                                                                                                                                                                                                                                                        |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `label`, `icon`, `color`   | Nonblank title, one-cell glyph (`""` hides it) and Pi foreground token.                                                                                                                                                                                                                         |
| `target`, `expandedTarget` | Plain text, `{kind: "path", text}` or `{kind: "code", text, language?}`. Omit to inherit the native target. `expandedTarget: ""` hides a repeated title when open.                                                                                                                              |
| `detail`                   | Omit or use `native` to keep Pi's body. Use `none` for no body, or `native-result` on tools to keep only the result. Its `source` maps wrapped selections and `compact` retains warning text under folded images.                                                                               |
| Structured detail          | Choose `text` (optional `tone: "error"`), `markdown`, `code`, `fields` or `diff`. A code `path` enables line numbers and language detection. Fields align labels with values. Diffs use `added`, `removed`, `context` and `gap` lines.                                                          |
| `note`                     | The right edge shows execution status until success, then diff counts, `note` or duration in that order.                                                                                                                                                                                        |
| `copy`                     | Omit for a safe expanded-body action when available. Display lines never imply a patch. `[]` disables explicit copies. Supply up to eight `{label, text}` sources, optionally with `kind: "command"` or `"script"`. Copy text is exact. Only offer safe sources and label excerpts.             |
| `openPath`                 | A real file or directory, independent of the displayed target. Relative paths use the session working directory. Tools need complete arguments and must not be queued, cancelled or unexecuted.                                                                                                 |
| Tool status                | Pi owns state. Explain a `failure`, refine it to `cancelled` or report `timeoutSeconds`. After two seconds, folded running tools with an explicit `target` and no children can show up to two lines of `runningTail` outside native prompts.                                                    |
| `changedFiles`, `children` | Only successful activities contribute file paths. Use stable, unique sibling keys for nested `activity` and `section` rows. Sections derive status from descendants. One section can request `resultImages`. Maximum depth: eight.                                                              |
| Notice `outcome`, `check`  | Ordinary notices stay separate. A `turn` check joins an immediately preceding tool group. Emit a `response` check after the final reply to keep it visible. Earlier ones fold into Work, whose heading reports only failed checks. Both require `passed` or `failed`. Neither counts as a call. |

If you omit `outcome`, Presentable infers failure only from a leading failure
mark in an inherited notice target. Set `outcome: "neutral"` to prevent that.

Presentable resolves relative `changedFiles` paths against the call's working
directory before counting distinct files. It doesn't follow symlinks.

Each nested `activity` declares its own `state`. It can report `durationMs` and
`cost` in USD. Presentable appends cost to the activity's note. If a `section`
has activities and no `target`, its heading shows the descendant activity count
and any positive total cost. Use separate child objects even when two sections
show the same data.

## When a presenter fails

Use a unique ID such as `scope/package`, up to 128 characters. Reserve
`presentable/` for built-ins and bundled presenters. Duplicate or late
registrations fail. If an installer throws, is async or makes an invalid
registration, none of its presenters install.

Presentable rejects unknown fields, malformed descriptions, cycles and async
returns. An invalid or throwing presenter yields to the next candidate for that
item. If formatting fails on expansion, Presentable shows Pi's native card or
marks a nested detail as unavailable.

Presentable warns once per distinct problem per integration per session. It
holds warnings raised during a run until the run settles so they don't split
Work. Check the field path, e.g. `/children/0/label`. Warnings omit values and
exception text because either can contain private output. Pi extensions run as
trusted code. This API isn't a sandbox.
