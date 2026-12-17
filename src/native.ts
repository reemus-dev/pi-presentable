import {Type} from "typebox";
import {Compile} from "typebox/compile";
import {
  CustomMessageComponent,
  DynamicBorder,
  ToolExecutionComponent,
} from "@earendil-works/pi-coding-agent";
import {
  Box,
  type Component,
  Container,
  getCapabilities,
  Image,
  Markdown,
  MouseRegion,
  replaceControlCharacters,
  Spacer,
  stripTerminalSequences,
  Text,
  truncateToWidth,
} from "@earendil-works/pi-tui";
import type {Body, Call, ResultImages} from "./activity.js";
import type {CopyAction} from "./copy.js";
import {markdownAction} from "./messages.js";
import type {CardFields} from "./projection.js";
import {questionReceipt} from "./questions.js";

// Pi exports CustomMessageComponent but not its session-entry counterpart.
const Metadata = Type.Object({customType: Type.String()});
const NoticeMetadata = Compile(Metadata);
const Entry = Compile(
  Type.Object({
    entry: Metadata,
    customComponent: Type.Unknown(),
    _expanded: Type.Boolean(),
    setExpanded: Type.Function([Type.Boolean()], Type.Void()),
  }),
);
const Child = Compile(
  Type.Object({
    render: Type.Function([Type.Number()], Type.Array(Type.String())),
    invalidate: Type.Function([], Type.Void()),
  }),
);

// Pi exposes executionStarted, but not the start time. Keep the first
// observation tied to the live card, never the session or tool call ID.
const starts = new WeakMap<Component, number>();
export function observedStart(card: Component) {
  const start = starts.get(card) ?? Date.now();
  starts.set(card, start);
  return start;
}

// Use sanitized stock output only. Bash appends its diagnostic after stdout.
export function failureLine(error: string, bash = false) {
  const text = error.trim();
  if (text.startsWith("ENOENT: no such file or directory,")) return "Not found";
  if (text.startsWith("EACCES: permission denied,")) return "Permission denied";
  const last = text.slice(text.lastIndexOf("\n") + 1);
  const line =
    bash &&
    /^Command (?:exited with code |timed out after |terminated without an exit code)/u.test(
      last,
    )
      ? last
      : text.split("\n", 1)[0];
  if (line) return truncateToWidth(line.replaceAll(/\s+/gu, " "), 160, "…");
}

export function expand(
  card: ToolExecutionComponent,
  expandedHere: WeakSet<Component>,
) {
  if (card["expanded"] !== true) {
    expandedHere.add(card);
    card.setExpanded(true);
  } else if (card["argsPending"] === true) {
    // Pi normally refreshes partial arguments when rendering the outer shell.
    card.setExpanded(true);
  }
}

export function restoreExpansion(card: Component) {
  if (
    card instanceof ToolExecutionComponent ||
    card instanceof CustomMessageComponent ||
    Entry.Check(card)
  )
    card.setExpanded(false);
}

function plainContainer(
  component: Component | undefined,
): component is Container {
  return (
    component instanceof Container &&
    component.constructor === Container &&
    component.render === Container.prototype.render &&
    component.handleMouse === Container.prototype.handleMouse &&
    !("handleInput" in component)
  );
}

function plainBox(component: Component | undefined): component is Box {
  return (
    component instanceof Box &&
    component.constructor === Box &&
    component.render === Box.prototype.render &&
    component.handleMouse === Box.prototype.handleMouse &&
    !("handleInput" in component)
  );
}

// A renderer's own preview may be wrapped in a button or nested layout.
// Leave the entire card native rather than moving or hiding that preview.
function hasImage(parts: readonly Component[], depth = 0): boolean {
  if (depth > 16) return true;
  return parts.some((part) => {
    if (part instanceof Image) return true;
    if (part instanceof Container || part instanceof Box)
      return hasImage(part.children, depth + 1);
    if (part instanceof MouseRegion) {
      const child: unknown = part["child"];
      return !Child.Check(child) || hasImage([child], depth + 1);
    }
    return false;
  });
}

const ImageShell = Compile(
  Type.Object({
    showImages: Type.Boolean(),
    imageWidthCells: Type.Number({minimum: 1}),
    hideComponent: Type.Literal(false),
    imageSources: Type.Array(
      Type.Object({
        data: Type.String(),
        mimeType: Type.String(),
        widthCells: Type.Number(),
      }),
    ),
    imageComponents: Type.Array(Type.Unknown()),
    imageSpacers: Type.Array(Type.Unknown()),
  }),
);

// Pi owns the suffix after the renderer. Do not consume a custom component
// just because it too happens to be an Image or Spacer.
export function validImages({card, blocks}: ResultImages) {
  const shell: unknown = card;
  if (!ImageShell.Check(shell)) return;
  const {
    imageSources: sources,
    imageComponents: components,
    imageSpacers: spacers,
    showImages,
    imageWidthCells,
  } = shell;
  const count = showImages && getCapabilities().images ? blocks.length : 0;
  if (
    sources.length !== count ||
    components.length !== count ||
    spacers.length !== count ||
    card.children.length !== 2 + count * 2 ||
    !(card.children[0] instanceof Spacer)
  )
    return;
  const valid = sources.every((source, i) => {
    const block = blocks[i];
    return (
      block &&
      source.data === block.data &&
      source.mimeType === block.mimeType &&
      source.widthCells === imageWidthCells &&
      spacers[i] instanceof Spacer &&
      components[i] instanceof Image &&
      card.children[2 + 2 * i] === spacers[i] &&
      card.children[3 + 2 * i] === components[i]
    );
  });
  if (valid) return {showImages, imageWidthCells};
}

// Bypass only Pi's outer click-to-toggle regions. A MouseRegion installed by
// the extension is a real control and stays in the measured body.
function toolParts(card: ToolExecutionComponent, images?: ResultImages) {
  if (images ? !validImages(images) : card.children.length !== 2) return;
  const shell = card.children[1];
  if (shell === card["contentTextRegion"]) {
    const fallback: unknown = card["contentText"];
    if (!(fallback instanceof Text)) return;
    const text: unknown = fallback["text"];
    if (typeof text === "string") return {parts: [new Text(text, 0, 0)]};
    return;
  }
  if (
    !(shell instanceof Box || shell instanceof Container) ||
    (shell !== card["contentBox"] && shell !== card["selfRenderContainer"])
  )
    return;
  if (shell.children.length > 2) return;
  const parts: Component[] = [];
  let resultAt;
  for (const [index, region] of shell.children.entries()) {
    if (index === 1) resultAt = parts.length;
    if (!(region instanceof MouseRegion)) return;
    const child: unknown = region["child"];
    if (!Child.Check(child)) return;
    if (plainContainer(child)) parts.push(...child.children);
    else parts.push(child);
  }
  return {parts, resultAt};
}

// Only lift an ordinary heading. Stripping arbitrary escapes can expose
// concealed text. Never derive a custom label or clipboard from tool data.
function plain(text: string) {
  const value = text.replaceAll(
    // oxlint-disable-next-line no-control-regex -- only foreground, emphasis and resets
    /\u001B\[(?:0|1|2|3|4|22|22;39|23|24|3\d|9\d|38;5;\d+|38;2;\d+;\d+;\d+)m/gu,
    "",
  );
  return replaceControlCharacters(value) === value ? value : undefined;
}

function heading(component: Component | undefined) {
  if (
    !(component instanceof Text) ||
    component.constructor !== Text ||
    component.render !== Text.prototype.render ||
    "handleMouse" in component ||
    "handleInput" in component ||
    component["customBgFn"] !== undefined
  )
    return;
  const text: unknown = component["text"];
  return typeof text === "string" ? text : undefined;
}

function bodyText(rows: readonly string[]): CopyAction | undefined {
  const lines = [];
  for (const row of rows) {
    // Remove only hyperlink anchors, never the displayed text between them.
    const line = plain(
      // oxlint-disable-next-line no-control-regex -- OSC 8 hyperlink targets
      row.replaceAll(/\u001B\]8;[^\u001B\u0007]*(?:\u0007|\u001B\\)/gu, ""),
    );
    if (line === undefined) return;
    lines.push(line.trimEnd());
  }
  const text = lines.join("\n").trimEnd();
  if (text) return {label: "displayed text", text};
}

function readable(name: string) {
  return name
    .replaceAll(/[_-]+/gu, " ")
    .replace(/^./u, (first) => first.toUpperCase());
}

function splitTitle(text: string, names: string[]) {
  const [first = "", ...rest] = text.split("\n");
  const line = plain(first)?.trim();
  if (!line) return;
  for (const name of names) {
    if (!name) continue;
    for (const prefix of [name, `[${name}]`]) {
      if (line.slice(0, prefix.length).toLowerCase() !== prefix.toLowerCase())
        continue;
      const suffix = line.slice(prefix.length);
      if (suffix && !/^[ :·•]/u.test(suffix)) continue;
      return {
        target: suffix.replace(/^\s*[:·•]?\s*/u, ""),
        rest: rest.join("\n").replace(/^\n/u, ""),
      };
    }
  }
}

// Keep the hook names and outcome in view. Move the renderer’s bookkeeping
// beneath them only when both of its plain text rows match.
function hookReport(target: string, parts: Component[]) {
  const match =
    /^[✓✗] (\S+) · (\d+) hooks · (\d+) failed · (\d+) files · (\d+) changed · continue=(yes|no|unknown)$/u.exec(
      target,
    );
  const hooks = plain(heading(parts[1]) ?? "");
  if (!match || !hooks?.startsWith("Hooks: ")) return;
  const [, event, count, failed, files, changed, proceed] = match;
  const names = hooks.slice(7) || "No hooks";
  const details = `${event} · ${count} ${count === "1" ? "hook" : "hooks"} · ${failed} failed · ${files} ${files === "1" ? "file" : "files"} · continue=${proceed}`;
  return {
    target: changed === "0" ? names : `${names} · ${changed} changed`,
    parts: [new Text(details, 0, 0), ...parts.slice(2)],
  };
}

function toolSummary(
  suffix: string,
  name: string,
  state: Call["state"],
  prompt?: Component,
) {
  let target = suffix;
  if (name === "subagent")
    target = target.replace(/^(?:\[ok\]|[✓↻◌✗]) • /u, "");
  else if (state === "done") target = target.replace(/^(?:\[ok\]|✓) • /u, "");
  else if (state === "running" || state === "queued")
    target = target.replace(/^[↻◌] • /u, "");
  else if (state === "failed") target = target.replace(/^✗ • /u, "");
  if (name !== "subagent") return target;
  const fields = target.split(" • ");
  const count = fields.at(-1);
  if (fields.length < 3 || !count || !/^\d+ tools?$/u.test(count))
    return target;
  fields.pop();
  const assignment = fields.slice(1).join(" • ");
  const full: unknown =
    prompt instanceof Markdown ? prompt["text"] : heading(prompt);
  if (typeof full === "string") {
    const prefix = assignment.replace(/(?:…|\.{3})$/u, "").trimEnd();
    const normalized = full.replaceAll(/\s+/gu, " ").trim();
    if (
      normalized === assignment ||
      (prefix && prefix !== assignment && normalized.startsWith(prefix))
    )
      fields.splice(1);
  }
  fields.splice(1, 0, count);
  return fields.join(" · ");
}

// Mount measured sections so Pi dispatches mouse events against exactly the
// rows we painted, without rendering an extension a second time to size a gap.
function sections(parts: Component[], boundary: number, width: number) {
  const content = new Container();
  if (boundary <= 0 || boundary >= parts.length) {
    content.children = parts;
    return content;
  }
  let last = "";
  for (const children of [parts.slice(0, boundary), parts.slice(boundary)]) {
    const section = new Container();
    section.children = children;
    const rows = section.render(width);
    const first = stripTerminalSequences(rows[0] ?? "").trim();
    if (last && first && !/^[─━═-]+$/u.test(last) && !/^[─━═-]+$/u.test(first))
      content.addChild(new Spacer());
    content.addChild({
      render: () => rows,
      invalidate: () => section.invalidate(),
      handleMouse: (event) => section.handleMouse(event),
    });
    last = stripTerminalSequences(rows.at(-1) ?? "").trim();
  }
  return content;
}

function separator(
  component: Component | undefined,
  kind: typeof DynamicBorder | typeof Spacer,
) {
  return (
    component instanceof kind &&
    component.render === kind.prototype.render &&
    component.constructor === kind &&
    !("handleMouse" in component) &&
    !("handleInput" in component)
  );
}

function compose(
  parts: Component[],
  names: string[],
  open: boolean,
  state?: Call["state"],
  resultAt = 0,
): Body {
  let start = 0;
  while (start < parts.length && heading(parts[start]) === "") start++;
  const text = heading(parts[start]);
  const title = text ? splitTitle(text, names) : undefined;
  if (title) {
    start++;
    // The native title's own rule is redundant under the highlighted header.
    if (!title.rest) {
      if (separator(parts[start], DynamicBorder)) start++;
      while (separator(parts[start], Spacer)) start++;
    }
  }
  const suffix = title?.target ?? "";
  const target = state
    ? toolSummary(
        suffix,
        names[0] ?? "",
        state,
        open ? parts[start] : undefined,
      )
    : suffix;
  const body: Body = {target, actions: []};
  if (!open) return body;
  const children = parts.slice(start);
  let boundary = resultAt - start;
  if (title?.rest) {
    children.unshift(new Text(title.rest, 0, 0));
    boundary++;
  }
  if (children.length === 0 && target) {
    body.actions.push({label: "displayed text", text: target});
    return body;
  }
  body.detail = (width) => {
    const content = sections(children, boundary, width);
    const rows = content.render(width);
    const single = children.length === 1 ? children[0] : undefined;
    const action = markdownAction(single, rows, width) ?? bodyText(rows);
    return {rows, gutter: 0, content, action};
  };
  return body;
}

function noticeParts(component: Container) {
  const body = component.children[1];
  if (plainBox(body) || plainContainer(body)) return body.children;
  return body ? [body] : [];
}

// The harness records outcomes even if the renderer changes its wording.
// Read only check classification, never hook commands, names or output.
const HookDetails = Compile(
  Type.Object({
    event: Type.String(),
    executedHooks: Type.Array(Type.Object({code: Type.Integer()}), {
      minItems: 1,
    }),
  }),
);

function noticeStatus(name: string, metadata: object, summary: string) {
  const marked = /^[✗×✕✖]/u.test(summary);
  if (name !== "filehooks") return {failed: marked};
  const details = "details" in metadata ? metadata.details : undefined;
  if (!HookDetails.Check(details)) return {failed: marked};
  const failed = marked || details.executedHooks.some(({code}) => code !== 0);
  const {event} = details;
  if (event !== "turn_end" && event !== "agent_before_settle") return {failed};
  return {
    failed,
    checks: event,
    label: event === "turn_end" ? "Checks" : "Final checks",
    note: failed ? undefined : "✓ passed",
  } as const;
}

export function notice(component: Component): Call | undefined {
  if (
    !(component instanceof Container) ||
    component.children.length !== 2 ||
    !(component.children[0] instanceof Spacer)
  )
    return;
  const message = component instanceof CustomMessageComponent;
  if (!message && !Entry.Check(component)) return;
  const metadata: unknown = message ? component["message"] : component.entry;
  if (!NoticeMetadata.Check(metadata)) return;
  if (message && component["customComponent"] !== component.children[1]) return;
  const name = plain(metadata.customType)?.trim();
  if (!name) return;
  const parts = noticeParts(component);
  if (hasImage(parts)) return;
  const label = readable(name);
  const names = [name, label];
  const summary = compose(parts, names, false).target;
  const {failed, ...status} = noticeStatus(name, metadata, summary);
  return {
    card: component,
    label,
    ...status,
    verb: "Notice",
    state: failed ? "failed" : "done",
    view(open, expandedHere) {
      const expanded: unknown = Reflect.get(component, "_expanded");
      if (open && expanded === false) {
        component.setExpanded(true);
        expandedHere.add(component);
      } else if (!open && expandedHere.delete(component))
        component.setExpanded(false);
      if (open && !component.children[1] && expandedHere.delete(component))
        component.setExpanded(false);
      const current = noticeParts(component);
      const report =
        name === "filehooks" ? hookReport(summary, current) : undefined;
      if (report)
        return {...compose(report.parts, [], open), target: report.target};
      const body = compose(current, names, open);
      if (failed) body.target = body.target.replace(/^[✗×✕✖]\s*/u, "");
      if (!open && !body.target) {
        const first = heading(current[0])?.split("\n")[0];
        if (first && !splitTitle(first, names))
          body.target = plain(first) ?? "";
      }
      return body;
    },
  };
}

// A renderer may only supply a compact body. Retry expansion after the
// result changes or the reader closes it, not on every unrelated paint.
const compactOnly = new WeakMap<ToolExecutionComponent, object>();
// A renderer can introduce its own image only when opened. Leave both
// states to Pi for the lifetime of that result once we have observed it.
const opaque = new WeakMap<ToolExecutionComponent, object>();

export function nativeCall(
  card: ToolExecutionComponent,
  name: string,
  state: Call["state"],
  definition: CardFields["toolDefinition"],
  images?: ResultImages,
): Call | undefined {
  const tool = plain(name)?.trim() ?? "";
  const rawLabel = plain(definition?.label ?? "")?.trim() || tool || "Tool";
  const label = readable(rawLabel);
  const names = [tool, rawLabel, label];
  // Pi mounts its compact fallback Text directly, without caching a call
  // component. Leave a failed custom renderer's fallback entirely to Pi.
  const customCall = definition?.renderCall !== undefined;
  const customResult = definition?.renderResult !== undefined;
  function currentParts() {
    if (customCall && card["callRendererComponent"] === undefined) return;
    if (
      customResult &&
      card["result"] !== undefined &&
      card["resultRendererComponent"] === undefined
    )
      return;
    const layout = toolParts(card, images);
    if (!layout || hasImage(layout.parts)) return;
    const receipt =
      tool === "ask_user_question" &&
      rawLabel === "Ask User Question" &&
      customCall &&
      customResult
        ? questionReceipt(layout.parts, plain)
        : undefined;
    return {...layout, receipt};
  }
  function display(
    {parts, resultAt, receipt}: NonNullable<ReturnType<typeof currentParts>>,
    open: boolean,
  ): Body {
    if (!receipt) return compose(parts, names, open, state, resultAt);
    const body: Body = {target: receipt.target, actions: []};
    if (open)
      body.detail = (width) => {
        const rows = receipt.rows(width);
        return {rows, gutter: 0, action: bodyText(rows)};
      };
    return body;
  }
  if (opaque.has(card) && opaque.get(card) === card["result"]) return;
  const compact = currentParts();
  if (!compact) return;
  return {
    card,
    state,
    verb: "Tool",
    images,
    label: compact.receipt ? "Question" : label,
    note: compact.receipt?.note,
    view(open, expandedHere) {
      const result: unknown = card["result"];
      const refresh = card["argsPending"] === true || card["expanded"] !== open;
      if (open) {
        if (
          card["expanded"] === false &&
          card["argsPending"] !== true &&
          result !== undefined &&
          compactOnly.get(card) === result
        )
          return display(compact, true);
        expand(card, expandedHere);
      } else {
        compactOnly.delete(card);
        if (
          (expandedHere.delete(card) && card["expanded"] === true) ||
          card["argsPending"] === true
        )
          card.setExpanded(false);
        if (
          (card["expanded"] === true && !compact.receipt) ||
          definition === undefined
        )
          return {target: "", actions: []};
      }
      const parts = refresh ? currentParts() : compact;
      if (!parts) {
        if (typeof result === "object" && result !== null)
          opaque.set(card, result);
        expandedHere.delete(card);
        return;
      }
      const body = display(parts, open);
      if (!open || !body.detail) return body;
      const render = body.detail;
      body.detail = (width, owned) => {
        const detail = render(width, owned);
        if (detail.rows.length > 0 || !owned.has(card)) return detail;
        // A compact-only renderer must not disappear when opened.
        card.setExpanded(false);
        owned.delete(card);
        if (typeof result === "object" && result !== null)
          compactOnly.set(card, result);
        const restored = currentParts();
        if (!restored) return detail;
        const fallback = display(restored, true);
        return (
          fallback.detail?.(width, owned) ?? {
            rows: [fallback.target],
            gutter: 0,
            action: fallback.actions[0],
          }
        );
      };
      return body;
    },
  };
}
