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
  Image,
  Markdown,
  MouseRegion,
  replaceControlCharacters,
  Spacer,
  Text,
} from "@earendil-works/pi-tui";
import type {CopyAction} from "./copy.js";
import {markdownAction} from "./messages.js";
import type {Body, Call} from "./presentation.js";

// Pi exports CustomMessageComponent but not its session-entry counterpart.
const Entry = Compile(
  Type.Object({
    entry: Type.Object({customType: Type.String()}),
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
    component.handleMouse === Container.prototype.handleMouse
  );
}

function plainBox(component: Component | undefined): component is Box {
  return (
    component instanceof Box &&
    component.constructor === Box &&
    component.render === Box.prototype.render &&
    component.handleMouse === Box.prototype.handleMouse
  );
}

// Bypass only Pi's outer click-to-toggle regions. A MouseRegion installed by
// the extension is a real control and stays in the measured body.
function toolParts(card: ToolExecutionComponent) {
  if (card.children.length !== 2) return;
  const shell = card.children[1];
  if (shell === card["contentTextRegion"]) {
    const fallback: unknown = card["contentText"];
    if (!(fallback instanceof Text)) return;
    const text: unknown = fallback["text"];
    return typeof text === "string" ? [new Text(text, 0, 0)] : undefined;
  }
  if (
    !(shell instanceof Box || shell instanceof Container) ||
    (shell !== card["contentBox"] && shell !== card["selfRenderContainer"])
  )
    return;
  const parts: Component[] = [];
  for (const region of shell.children) {
    if (!(region instanceof MouseRegion)) return;
    const child: unknown = region["child"];
    if (!Child.Check(child)) return;
    if (plainContainer(child)) parts.push(...child.children);
    else parts.push(child);
  }
  return parts;
}

// Only lift an ordinary heading. Stripping arbitrary escapes can expose
// concealed text. Never derive a custom label or clipboard from tool data.
function plain(text: string) {
  const value = text.replaceAll(
    // oxlint-disable-next-line no-control-regex -- only foreground, emphasis and resets
    /\u001B\[(?:0|1|2|3|4|22|23|24|3\d|9\d|38;5;\d+|38;2;\d+;\d+;\d+)m/gu,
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
  if (state === "done") target = target.replace(/^(?:\[ok\]|✓) • /u, "");
  if (state === "running" || state === "queued")
    target = target.replace(/^[↻◌] • /u, "");
  if (state === "failed") target = target.replace(/^✗ • /u, "");
  if (name !== "subagent") return target;
  const fields = target.split(" • ");
  const count = fields.at(-1);
  if (fields.length < 3 || !count || !/^\d+ tools$/u.test(count)) return target;
  fields.pop();
  // A short assignment can be the entire first paragraph of the open body.
  if (prompt instanceof Markdown && prompt["text"] === fields[1])
    fields.splice(1, 1);
  fields.splice(1, 0, count);
  return fields.join(" · ");
}

function compose(
  parts: Component[],
  names: string[],
  open: boolean,
  state?: Call["state"],
): Body {
  let start = 0;
  while (start < parts.length && heading(parts[start]) === "") start++;
  const text = heading(parts[start]);
  const title = text ? splitTitle(text, names) : undefined;
  if (title) {
    start++;
    // The native title's own rule is redundant under the highlighted header.
    if (!title.rest && parts[start] instanceof DynamicBorder) start++;
    while (parts[start] instanceof Spacer) start++;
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
  const content = new Container();
  if (title?.rest) content.addChild(new Text(title.rest, 0, 0));
  for (const part of parts.slice(start)) content.addChild(part);
  if (content.children.length === 0 && target) {
    body.actions.push({label: "displayed text", text: target});
    return body;
  }
  body.detail = (width) => {
    const rows = content.render(width);
    const single =
      content.children.length === 1 ? content.children[0] : undefined;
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
  if (
    metadata === null ||
    typeof metadata !== "object" ||
    !("customType" in metadata)
  )
    return;
  const type = metadata.customType;
  if (typeof type !== "string") return;
  const name = plain(type)?.trim();
  if (!name) return;
  const parts = noticeParts(component);
  if (parts.some((part) => part instanceof Image)) return;
  const label = readable(name);
  const names = [name, label];
  const summary = compose(parts, names, false).target;
  const failed = /^[✗×✕✖]/u.test(summary);
  return {
    card: component,
    label,
    verb: "Notice",
    state: failed ? "failed" : "done",
    note:
      name === "filehooks" && summary.startsWith("✓") ? "✓ passed" : undefined,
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

export function nativeCall(
  card: ToolExecutionComponent,
  name: string,
  state: Call["state"],
  displayName?: string,
): Call | undefined {
  const tool = plain(name)?.trim() ?? "";
  const rawLabel = plain(displayName ?? "")?.trim() || tool || "Tool";
  const label = readable(rawLabel);
  const names = [tool, rawLabel, label];
  // Pi mounts its compact fallback Text directly, without caching a call
  // component. Leave a failed custom renderer's fallback entirely to Pi.
  const definition: unknown = card["toolDefinition"];
  const customCall =
    definition !== null &&
    typeof definition === "object" &&
    "renderCall" in definition &&
    definition.renderCall !== undefined;
  function currentParts() {
    if (customCall && card["callRendererComponent"] === undefined) return;
    const parts = toolParts(card);
    if (!parts?.some((part) => part instanceof Image)) return parts;
  }
  const compact = currentParts();
  if (!compact) return;
  return {
    card,
    state,
    verb: "Tool",
    label,
    view(open, expandedHere) {
      const result: unknown = card["result"];
      if (open) {
        if (
          card["expanded"] === false &&
          card["argsPending"] !== true &&
          result !== undefined &&
          compactOnly.get(card) === result
        )
          return compose(compact, names, true, state);
        expand(card, expandedHere);
      } else {
        compactOnly.delete(card);
        if (
          (expandedHere.delete(card) && card["expanded"] === true) ||
          card["argsPending"] === true
        )
          card.setExpanded(false);
        if (card["expanded"] === true || definition === undefined)
          return {target: "", actions: []};
      }
      const parts = currentParts();
      if (!parts) return {target: "", actions: []};
      const body = compose(parts, names, open, state);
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
        const fallback = compose(restored, names, true, state);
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
