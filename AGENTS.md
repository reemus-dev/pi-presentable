# pi-presentable

A conversation view for fullscreen Pi.

Design Presentable as a coherent whole. Consider each change in the context of
the wider experience, not just the feature in isolation. Individual elements
should feel like natural parts of the same system. When a better approach
emerges, consider whether it should apply elsewhere too.

## Boundaries

Pi owns the transcript, editor, prompts, selection and scroll position. Change
presentation only. Never modify messages, run tools or expose hidden thinking.
Persist only explicit preferences. If composition is unsafe, keep Pi's native
content and controls.

Use synthetic fixtures only. Ask before installing into a daily Pi profile or
using a live provider.

## Design and implementation

Before proposing, changing or reviewing behavior, read each relevant guide.
Include refactors and optimizations that could affect the experience.

- [Layout](.agents/context/layout.md): reading width, Markdown, spacing, themes,
  and skills. Start with `src/messages/messages.ts` and `src/theme/surfaces.ts`.
- [Images](.agents/context/images.md): attachments, tool images, thumbnail
  layout, expansion and opening targets. Start with `src/images/records.ts` and
  `src/images/images.ts`.
- [Tool activity](.agents/context/activity.md): Work, folds, groups, tool and
  notice rendering, diffs and nested calls. Start with `src/activity/history.ts`
  and `src/frame/presentation.ts`.
- [Presenters](PRESENTERS.md): the public API for bundled and external tools,
  custom messages and session entries. Start with `src/api.ts`.
- [Interaction](.agents/context/interaction.md): inspection, input, navigation,
  scrolling, scrollbar markers, search and returning to a session. Start with
  `src/viewport/navigation.ts`.
- [Copying](.agents/context/copying.md): selection, source fidelity and copy
  controls. Start with `src/messages/selection.ts` and `src/messages/copy.ts`.
- [Opening](.agents/context/opening.md): transcript links, file and image
  actions, terminal gestures and external openers. Start with
  `src/viewport/opening.ts`.
- [Pi integration](.agents/context/pi.md): `/presentable`, mounting, projection,
  renderer compatibility, lifecycle, Pi upgrades and proposed Pi hooks. Start
  with `src/index.ts` and `src/transcript.ts`.
- [Review](.agents/context/review.md): use the cross-feature scenarios when
  changing the demo, evaluating the experience or supporting a new Pi version.

## Source layout

Each folder in `src/` is one stage. Import only from the folders listed below
it, including types, so that no two folders depend on each other.

- `viewport/`: input, and painting over the visible screen.
- `frame/`: rendered rows and the stops that own them.
- `activity/`: Pi's cards projected into calls, groups and notices.
- `messages/`: prose, links, copy sources and selected text.
- `images/`: records, thumbnails and previews.
- `settings/`: preferences and their panel.
- `presenters/`: tool presenters that use only the public API.
- `pi/`: Pi's private card fields, stock renderers and path rules.
- `theme/`: icons, surface colors and key hints.

At the root, `index.ts` registers the extension, `transcript.ts` mounts the view
and `api.ts` holds the public types, which any folder can import.

## Development

- Setup: `mise install`, then `mise run install`.
- Verify: `mise run check`. Apply lint and formatting fixes with `mise run fix`.
- Update the README image: `mise run screenshot`. It replays the scenes in
  `scripts/screenshot/scenes.ts` in real Pi, so run it after a visible change.
- Tool versions and tasks: `.mise.toml`. Dependency policy: `.npmrc`.

Pi loads the TypeScript directly. Keep its runtime modules as host-provided
peers, with exact versions for development.

### Offline demo

Run `mise run demo` in a terminal. Read, Edit and Write use temporary files. The
demo simulates subagents, Web Fetch and Filehooks and replays Bash, Codemode and
Ask User Question. Open can launch real applications.

- Run `mise run demo -- --compat` for an interrupted turn and an unfamiliar
  policy review card.
- For either scenario, add `--light` or `--theme <file.json>` after `--` to
  preview a theme without loading the rest of a Pi profile.
- Choose Native in `/presentable` to compare with Pi in the same session.
- Use `/quit` once to reopen the session and again to exit and print its path.

---

## Vision

> I don't necessarily want less information. I want control over how much
> information demands my attention at any given time.

### The problem

A single turn can generate more activity than the reader wants to follow. Most
of it matters little most of the time, but any of it can become important.

Readers switch between several concurrent sessions on unrelated tasks. At a
glance, they should be able to answer:

- What did I ask for?
- What has the agent communicated to me?
- What's it currently doing?
- Does it need anything from me?
- What was the outcome?

Understanding **how** the agent arrived at that outcome should be just as easy,
without competing for attention by default.

### The conversation is the unit of design

Beautifully presenting every tool call can still produce an overwhelming
conversation. Keep the conversation primary, show activity for context and let
readers inspect details inline without losing their place or draft.

Organize information around what it means to the reader, rather than the
internal structure of the systems that produced it.

Judge changes in a busy conversation while following live work, reviewing a
completed exchange and returning after time away.

### Universal support

An extension we've never encountered should still feel like it belongs in
Presentable. Give arbitrary tools, messages and notices a coherent presentation
without requiring individual integrations. Specialize where knowing more about
an entry improves an already useful experience.

Presentable owns the visual hierarchy and interaction model. Extensions provide
content and specialized functionality. Preserve both.

### Restraint and craftsmanship

- Prefer density without clutter. Make boundaries easy to see at a glance.
  Choose spacing, alignment, typography, color or symbols to suit the content.
- Give important distinctions enough visual weight to stand out. Restraint means
  removing unnecessary visual competition, not making everything equally quiet.
- Keep routine activity quiet. Make failures and requests for input easy to
  spot.
- Treat readable diffs, comfortable reading widths, accurate copying, stable
  scrolling and effortless inspection as fundamental features.
- Prefer removing a feature to keeping one that feels awkward or makes readers
  manage the interface itself.

### The desired result

> Make Pi feel like a carefully designed application, not just a terminal
> application with a collection of formatting.

Deliver an excellent experience on a fresh Pi installation without requiring
companion extensions, a particular harness or extensive configuration. Give
readers thoughtful defaults so they don't have to design the experience
themselves.

Preserve Pi's minimalism, extensibility and native workflows. Keep the extension
focused and sustainable to maintain. Replace existing presentation features only
when we can match or improve their quality.
