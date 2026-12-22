import {Type} from "typebox";
import {Compile} from "typebox/compile";
import {
  CustomMessageComponent,
  DynamicBorder,
  type Theme,
  ToolExecutionComponent,
} from "@earendil-works/pi-coding-agent";
import {
  Box,
  type Component,
  Container,
  getCapabilities,
  Image,
  MouseRegion,
  Spacer,
  stripTerminalSequences,
  Text,
} from "@earendil-works/pi-tui";
import type {NoticePresentation} from "../api.js";
import {bodyText, plain, withoutLinks} from "../messages/copy.js";
import {markdownAction} from "../messages/messages.js";
import type {CardFields} from "../pi/card.js";
import {resolveToolPath} from "../pi/paths.js";
import {isEditCallBox} from "../pi/stock.js";
import {ICONS} from "../theme/icons.js";
import type {Body, Call, ResultImages} from "./activity.js";
import {decorateBody, structuredDetail} from "./detail.js";
import type {Registry} from "./registry.js";

const Metadata = Type.Object({customType: Type.String()});
const NoticeMetadata = Compile(Metadata);

/**
 * A custom session entry.
 *
 * Pi exports `CustomMessageComponent` but not this counterpart.
 */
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

// ─── Expansion ───

function expand(
  card: ToolExecutionComponent,
  expandedHere: WeakSet<Component>,
) {
  if (card["expanded"] !== true) {
    expandedHere.add(card);
    card.setExpanded(true);
  } else if (card["argsPending"] === true) {
    // Pi refreshes partial arguments when it renders the outer shell, which we
    // bypass.
    card.setExpanded(true);
  }
}

/**
 * Renders Pi's expanded result with its syntax colors, truncation warnings and
 * timers, but without the native title and success box.
 */
export function nativeResult(
  card: ToolExecutionComponent,
  width: number,
  expandedHere: WeakSet<Component>,
  open: boolean,
  images?: ResultImages,
) {
  if (open) expand(card, expandedHere);
  else if (expandedHere.delete(card)) card.setExpanded(false);

  // Pi mounts fallback text in the result region without caching a renderer.
  const layout = toolParts(card, images);
  if (!layout || hasImage(layout.parts)) return;
  if (
    layout.resultAt === undefined &&
    card["result"] !== undefined &&
    !emptyFallback(card)
  ) {
    return;
  }
  const content = new Container();
  content.children = layout.parts.slice(layout.resultAt ?? layout.parts.length);
  const lines = content.render(width);
  // Skip Pi's leading blank row only for passive output. Keep the original
  // coordinates when an extension supplies a control inside its result.
  const passive = content.children.every(
    (part) => heading(part) !== undefined || separator(part, Spacer),
  );
  const rows = passive && lines[0]?.trim() === "" ? lines.slice(1) : lines;
  return {rows, gutter: 0, content: passive ? undefined : content};
}

const Fallback = Compile(
  Type.Object({
    toolDefinition: Type.Object({
      renderCall: Type.Function([], Type.Unknown()),
      renderResult: Type.Optional(Type.Undefined()),
    }),
    getTextOutput: Type.Function([], Type.String()),
  }),
);

// Pi omits the fallback region for empty output. Verify that the only
// remaining region is the call, not a result we failed to separate.
function emptyFallback(card: ToolExecutionComponent) {
  const shell = card.children[1];
  if (!(shell instanceof Box || shell instanceof Container)) return false;
  const [region] = shell.children;
  const candidate: unknown = card;
  return (
    shell.children.length === 1 &&
    region instanceof MouseRegion &&
    region["child"] === card["callRendererComponent"] &&
    Fallback.Check(candidate) &&
    candidate.getTextOutput() === ""
  );
}

export function restoreExpansion(card: Component) {
  if (
    card instanceof ToolExecutionComponent &&
    card["contentText"] instanceof Text
  ) {
    fallbacks.delete(card["contentText"]);
  }
  if (
    card instanceof ToolExecutionComponent ||
    card instanceof CustomMessageComponent ||
    Entry.Check(card)
  ) {
    card.setExpanded(false);
  }
}

// ─── Reading cards ───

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

/**
 * Whether a renderer draws its own image, which may sit inside a button or
 * nested layout.
 *
 * Such a card stays native, because composing it could move or hide that image.
 */
function hasImage(parts: readonly Component[], depth = 0): boolean {
  if (depth > 16) return true;
  return parts.some((part) => {
    if (part instanceof Image) return true;
    if (part instanceof Container || part instanceof Box) {
      return hasImage(part.children, depth + 1);
    }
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

/**
 * Returns the card's image settings if the images after the renderer are the
 * ones Pi added for `blocks`.
 *
 * A custom component can also be an Image or Spacer, so the type alone proves
 * nothing.
 */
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
  ) {
    return;
  }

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

function fallbackParts(card: ToolExecutionComponent, shell?: Component) {
  const fallback: unknown = card["contentText"];
  if (
    card["toolDefinition"] !== undefined ||
    !(shell instanceof MouseRegion) ||
    shell.constructor !== MouseRegion ||
    shell.render !== MouseRegion.prototype.render ||
    shell.handleMouse !== MouseRegion.prototype.handleMouse ||
    "handleInput" in shell ||
    shell["child"] !== fallback ||
    !plainText(fallback)
  ) {
    return;
  }
  const text: unknown = fallback["text"];
  if (typeof text === "string") {
    return {parts: [fallback], fallback, text, resultAt: undefined};
  }
}

/**
 * Unwraps a card, bypassing only Pi's outer click-to-toggle regions.
 *
 * A region installed by the extension is a real control and stays in the body.
 */
function toolParts(card: ToolExecutionComponent, images?: ResultImages) {
  if (images ? !validImages(images) : card.children.length !== 2) return;

  const shell = card.children[1];
  if (shell === card["contentTextRegion"]) {
    return fallbackParts(card, shell);
  }

  if (
    !(shell instanceof Box || shell instanceof Container) ||
    (shell !== card["contentBox"] && shell !== card["selfRenderContainer"])
  ) {
    return;
  }
  if (shell.children.length > 2) return;

  const parts: Component[] = [];
  let resultAt;
  let editBox = false;
  for (const [index, region] of shell.children.entries()) {
    if (index === 1) resultAt = parts.length;
    if (!(region instanceof MouseRegion)) return;
    const child: unknown = region["child"];
    if (!Child.Check(child)) return;
    if (plainBox(child) && isEditCallBox(card, child)) {
      editBox = true;
      parts.push(...child.children);
    } else if (plainContainer(child)) {
      parts.push(...child.children);
    } else {
      parts.push(child);
    }
  }

  return {parts, resultAt, editBox};
}

// ─── Titles and text ───

function plainText(component: unknown): component is Text {
  return (
    component instanceof Text &&
    component.constructor === Text &&
    component.render === Text.prototype.render &&
    !("handleMouse" in component) &&
    !("handleInput" in component)
  );
}

function heading(component: Component | undefined) {
  if (!plainText(component) || component["customBgFn"] !== undefined) {
    return;
  }

  const text: unknown = component["text"];
  return typeof text === "string" ? text : undefined;
}

function readable(name: string) {
  return name
    .replaceAll(/[_-]+/gu, " ")
    .replace(/^./u, (first) => first.toUpperCase());
}

function splitTitle(text: string, names: string[], keepLinks = false) {
  const [first = "", ...rest] = text.split("\n");
  const line = plain(keepLinks ? first : withoutLinks(first))?.trim();
  if (!line) return;

  for (const name of names) {
    if (!name) continue;
    for (const prefix of [name, `[${name}]`]) {
      if (line.slice(0, prefix.length).toLowerCase() !== prefix.toLowerCase()) {
        continue;
      }

      const suffix = line.slice(prefix.length);
      if (suffix && !/^[ :·•]/u.test(suffix)) continue;
      return {
        target: suffix.replace(/^\s*[:·•]?\s*/u, ""),
        rest: rest.join("\n").replace(/^\n/u, ""),
      };
    }
  }
}

function toolSummary(target: string, state: Call["state"]) {
  if (state === "done") return target.replace(/^(?:\[ok\]|✓) • /u, "");
  if (state === "running" || state === "queued") {
    return target.replace(/^[↻◌] • /u, "");
  }
  if (state === "failed") return target.replace(/^✗ • /u, "");
  return target;
}

// ─── Composing ───

/**
 * Separates the call from its result with a gap.
 *
 * The measured rows are mounted as they are, so mouse events match what was
 * painted and the extension isn't rendered again to size the gap.
 */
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
    if (
      last &&
      first &&
      !/^[─━═-]+$/u.test(last) &&
      !/^[─━═-]+$/u.test(first)
    ) {
      content.addChild(new Spacer());
    }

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

type NativeBody = Omit<Body, "target"> & {target: string};

function compose(
  {
    parts,
    resultAt = parts.length,
    editBox,
  }: {parts: Component[]; resultAt?: number; editBox?: boolean},
  names: string[],
  open: boolean,
  state?: Call["state"],
): NativeBody {
  const call = parts.slice(0, resultAt);
  let start = 0;
  while (heading(call[start]) === "") start++;

  const text = heading(call[start]);
  // Keep extension links actionable in the open body. Stock Edit already
  // has its own path heading and Open action.
  const title = text ? splitTitle(text, names, open && !editBox) : undefined;
  if (title) {
    start++;
    // The native title's own rule is redundant under the highlighted header.
    if (!title.rest) {
      if (separator(call[start], DynamicBorder)) start++;
      while (separator(call[start], Spacer)) start++;
    }
  }

  const suffix = title?.target ?? "";
  const target = state ? toolSummary(suffix, state) : suffix;

  const body: NativeBody = {target, actions: []};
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

/**
 * Pi reuses its combined fallback Text across updates. Keep only its latest
 * displayed string and one width, never the card's result or expansion owner.
 */
const fallbacks = new WeakMap<
  Text,
  {text: string; names: string[]; state: Call["state"]; body: NativeBody}
>();

function fallbackBody(
  {fallback: component, text}: {fallback: Text; text: string},
  names: string[],
  state: Call["state"],
) {
  const prior = fallbacks.get(component);
  if (
    prior?.text === text &&
    prior.state === state &&
    names.every((name, i) => name === prior.names[i])
  ) {
    return {...prior.body};
  }

  const body = compose({parts: [new Text(text, 0, 0)]}, names, true, state);
  if (body.detail) body.detail = staticDetail(body.detail);
  fallbacks.set(component, {text, names, state, body});
  return {...body};
}

// Keep this closure outside the lookup scope so it cannot retain prior bodies.
function staticDetail(render: NonNullable<Body["detail"]>): Body["detail"] {
  let cached: {width: number; detail: ReturnType<typeof render>} | undefined;
  return (width, owned) => {
    if (cached?.width !== width) {
      cached = {width, detail: render(width, owned)};
    }
    return cached.detail;
  };
}

// ─── Notices ───

function noticeParts(component: Container) {
  const body = component.children[1];
  if (plainBox(body) || plainContainer(body)) return body.children;
  return body ? [body] : [];
}

const Message = Compile(
  Type.Object({
    customType: Type.String(),
    content: Type.Union([
      Type.String(),
      Type.Array(
        Type.Object({type: Type.String(), text: Type.Optional(Type.String())}),
      ),
    ]),
    details: Type.Optional(Type.Unknown()),
  }),
);

type NoticeCache = {
  inputs: readonly unknown[];
  description?: NoticePresentation;
};

const notices = new WeakMap<Component, NoticeCache>();

export function invalidateNotice(card: Component) {
  notices.delete(card);
}

function presentNotice(
  card: Component,
  metadata: Type.Static<typeof Metadata>,
  registry: Registry,
  theme: Theme,
) {
  // Pi can replace fields in place while keeping the same message object.
  const {customType} = metadata;
  const inputs: unknown[] = [registry, theme.colors, customType];
  let resolve;
  if (card instanceof CustomMessageComponent) {
    if (!Message.Check(metadata)) return;
    const {content, details} = metadata;
    const hasRenderer =
      card["customComponent"] !== undefined &&
      card["customComponent"] === card.children[1];
    inputs.push(content, details, hasRenderer, card["customRenderer"]);
    resolve = () =>
      registry.resolveMessage(
        {customType, content, details, native: {hasRenderer}},
        theme,
      );
  } else {
    const data = "data" in metadata ? metadata.data : undefined;
    inputs.push(data);
    resolve = () => registry.resolveEntry({customType, data}, theme);
  }
  const prior = notices.get(card);
  if (prior && inputs.every((value, i) => value === prior.inputs[i])) {
    return prior.description;
  }
  const description = resolve();
  notices.set(card, {inputs, description});
  return description;
}

export function notice(
  component: Component,
  registry: Registry,
  theme: Theme,
  cwd: string,
): Call | undefined {
  if (
    !(component instanceof Container) ||
    component.children.length !== 2 ||
    !(component.children[0] instanceof Spacer)
  ) {
    return;
  }
  const message = component instanceof CustomMessageComponent;
  if (!message && !Entry.Check(component)) return;
  const metadata: unknown = message ? component["message"] : component.entry;
  if (!NoticeMetadata.Check(metadata)) return;
  const name = plain(metadata.customType)?.trim();
  if (!name) return;
  const parts = noticeParts(component);
  if (hasImage(parts)) return;

  const description = presentNotice(component, metadata, registry, theme);
  // A custom message without a renderer uses Pi's transformed Markdown box.
  // Keep it intact unless an explicit presenter recognizes the message.
  if (
    message &&
    component["customComponent"] !== component.children[1] &&
    (!description ||
      component["customRenderer"] !== undefined ||
      component["box"] !== component.children[1])
  ) {
    return;
  }

  return noticeCall(component, name, theme, cwd, description);
}

function noticeHeader(
  component: Container,
  name: string,
  cwd: string,
  description: NoticePresentation,
) {
  const label = readable(name);
  const names = [name, label];
  const failed =
    description.outcome === "failed" ||
    (description.outcome === undefined &&
      description.target === undefined &&
      /^[✗×✕✖]/u.test(
        compose({parts: noticeParts(component)}, names, false).target,
      ));
  const passed =
    description.outcome === "passed"
      ? `${ICONS.unicode.success} passed`
      : undefined;
  const header = {
    card: component,
    label: description.label ?? label,
    kind: "notice" as const,
    icon: description.icon ?? "",
    color: description.color ?? "accent",
    note: description.note ?? passed,
    checks: description.check,
    expandedTarget: description.expandedTarget,
    openPath:
      description.openPath && resolveToolPath(description.openPath, cwd),
    state: failed ? ("failed" as const) : ("done" as const),
  };

  return {header, failed, names};
}

function noticeCall(
  component: Container & {setExpanded(open: boolean): void},
  name: string,
  theme: Theme,
  cwd: string,
  description: NoticePresentation = {},
): Call {
  const {header, failed, names} = noticeHeader(
    component,
    name,
    cwd,
    description,
  );
  const detail = description.detail;
  const render =
    detail && detail.kind !== "native" && detail.kind !== "none"
      ? structuredDetail(detail, theme, description.copy === undefined)
      : undefined;
  if (detail && detail.kind !== "native" && description.target !== undefined) {
    return {
      ...header,
      target: description.target,
      actions: description.copy?.slice() ?? [],
      detail: render,
    };
  }

  return {
    ...header,
    headerOnly: detail?.kind === "none",
    view(requested, expandedHere) {
      const open = requested && (!detail || detail.kind === "native");
      const expanded: unknown = Reflect.get(component, "_expanded");
      if (open && expanded === false) {
        component.setExpanded(true);
        expandedHere.add(component);
      } else if (!open && expandedHere.delete(component)) {
        component.setExpanded(false);
      }
      if (open && !component.children[1] && expandedHere.delete(component)) {
        component.setExpanded(false);
      }

      const current = noticeParts(component);
      if (hasImage(current)) return;
      const body = compose({parts: current}, names, open);
      if (failed) body.target = body.target.replace(/^[✗×✕✖]\s*/u, "");
      if (!open && !body.target) {
        const first = heading(current[0])?.split("\n")[0];
        if (first && !splitTitle(first, names)) {
          body.target = plain(first) ?? "";
        }
      }
      return decorateBody(body, description, render);
    },
  };
}

// ─── Tool calls ───

/**
 * Results whose renderer supplies only a compact body.
 *
 * Expansion is tried again after the result changes or the reader closes it,
 * not on every paint.
 */
const compactOnly = new WeakMap<ToolExecutionComponent, object>();

/**
 * Results that can't be composed once opened, for example because the renderer
 * adds its own image.
 *
 * Pi renders them for as long as that result lasts.
 */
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

  // If a custom renderer fails, Pi mounts its compact fallback without caching
  // a component. Leave that fallback entirely to Pi.
  const customCall = definition?.renderCall !== undefined;
  const customResult = definition?.renderResult !== undefined;

  function currentParts() {
    if (customCall && card["callRendererComponent"] === undefined) return;
    if (
      customResult &&
      card["result"] !== undefined &&
      card["resultRendererComponent"] === undefined
    ) {
      return;
    }

    const layout = toolParts(card, images);
    if (!layout || hasImage(layout.parts)) return;

    return layout;
  }

  function display(
    layout: NonNullable<ReturnType<typeof currentParts>>,
    open: boolean,
  ) {
    if ("fallback" in layout && open) return fallbackBody(layout, names, state);
    return compose(layout, names, open, state);
  }

  if (opaque.has(card) && opaque.get(card) === card["result"]) return;
  const compact = currentParts();
  if (!compact) return;

  return {
    card,
    state,
    kind: "tool",
    icon: ICONS.unicode.tool,
    color: "mdLink",
    images,
    label,
    view(open, expandedHere) {
      const result: unknown = card["result"];
      const refresh = card["argsPending"] === true || card["expanded"] !== open;

      if (open) {
        if (
          card["expanded"] === false &&
          card["argsPending"] !== true &&
          result !== undefined &&
          compactOnly.get(card) === result
        ) {
          return display(compact, true);
        }
        expand(card, expandedHere);
      } else {
        if ("fallback" in compact) fallbacks.delete(compact.fallback);
        compactOnly.delete(card);
        if (expandedHere.delete(card) && card["expanded"] === true) {
          card.setExpanded(false);
        } else if (card["argsPending"] === true) {
          card.setExpanded(card["expanded"] === true);
        }
        if (card["expanded"] === true || definition === undefined) {
          return {target: "", actions: []};
        }
      }

      const parts = refresh ? currentParts() : compact;
      if (!parts) {
        if (typeof result === "object" && result !== null) {
          opaque.set(card, result);
        }
        return;
      }

      const body = display(parts, open);
      if (!open || !body.detail) return body;

      const render = body.detail;
      body.detail = (width, owned) => {
        const detail = render(width, owned);
        if (!detail || detail.rows.length > 0 || !owned.has(card)) {
          return detail;
        }

        // Keep the compact body if the renderer shows nothing when opened.
        card.setExpanded(false);
        owned.delete(card);
        if (typeof result === "object" && result !== null) {
          compactOnly.set(card, result);
        }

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
