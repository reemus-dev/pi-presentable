import type {
  Theme,
  ToolExecutionComponent,
} from "@earendil-works/pi-coding-agent";
import type {ToolContext, ToolDetail, ToolPresentation} from "../api.js";
import {bodyText, outputText} from "../messages/copy.js";
import type {CardFields} from "../pi/card.js";
import {resolveToolPath} from "../pi/paths.js";
import {ICONS} from "../theme/icons.js";
import type {Body, Call, ResultImages} from "./activity.js";
import {descendants} from "./children.js";
import {counts, decorateBody, structuredDetail} from "./detail.js";
import {nativeCall, nativeResult} from "./native.js";

function renderDetail(
  detail: ToolDetail,
  card: ToolExecutionComponent,
  theme: Theme,
  inherit: boolean,
  images?: ResultImages,
): Body["detail"] {
  switch (detail.kind) {
    case "none":
    case "native":
      return;
    case "native-result":
      return (width, owned) => {
        const body = nativeResult(card, width, owned, true, images);
        if (!body) return;
        const action = inherit ? bodyText(body.rows) : undefined;
        return {...body, source: detail.source, action};
      };
    case "code":
    case "fields":
    case "text":
    case "diff":
    case "markdown":
      return structuredDetail(detail, theme, inherit);
  }
}

function destination(input: ToolContext, state: Call["state"], path?: string) {
  if (!input.argsComplete || !path) return;
  if (state === "queued" || state === "cancelled" || state === "not run") {
    return;
  }
  return resolveToolPath(path, input.cwd);
}

function tail(output?: string) {
  if (!output) return;
  const text = outputText(output).trimEnd();
  if (!text) return;
  const previous = text.lastIndexOf("\n", text.lastIndexOf("\n") - 1);
  return text.slice(previous + 1).split("\n");
}

function effects(
  card: ToolExecutionComponent,
  description: ToolPresentation,
  theme: Theme,
  state: Call["state"],
  cwd: string,
  originalImages?: ResultImages,
) {
  const {detail, children} = description;
  // Replacing Pi's body also removes its text fallback for result images.
  const images = originalImages && {
    ...originalImages,
    nativeFallback:
      detail?.kind === "native-result"
        ? originalImages.nativeFallback || detail.compact === true
        : (!detail || detail.kind === "native") &&
          originalImages.nativeFallback,
  };
  const nested = children && descendants(card, children, theme, images);
  const direct = state === "done" ? description.changedFiles : undefined;
  const files = nested ? [...(direct ?? []), ...nested.files] : direct;
  const compact: Body["detail"] =
    images && detail?.kind === "native-result" && detail.compact
      ? (width, owned) => nativeResult(card, width, owned, false, images)
      : undefined;
  return {
    images,
    compact,
    children: nested?.children,
    imagesInChildren: nested?.placed,
    nestedFailures: nested?.failures,
    changedFiles: files?.map((path) => resolveToolPath(path, cwd) ?? path),
    changes: counts(detail),
  };
}

/** Apply generic defaults only after the entire presenter chain has resolved. */
export function presentedCall(
  card: ToolExecutionComponent,
  fields: CardFields,
  input: ToolContext,
  description: ToolPresentation,
  theme: Theme,
  images?: ResultImages,
): Call | undefined {
  const {detail, target, copy} = description;
  const compose = !detail || detail.kind === "native";
  const showNative = compose || detail.kind === "native-result";
  const state =
    input.state === "failed" && description.cancelled
      ? "cancelled"
      : input.state;
  const header = {
    card,
    state,
    ...effects(card, description, theme, state, input.cwd, images),
    kind: "tool" as const,
    icon: description.icon ?? ICONS.unicode.tool,
    color: description.color ?? "mdLink",
    failure: description.failure,
    note: description.note,
    expandedTarget: description.expandedTarget,
    timeout: description.timeoutSeconds,
    tail: tail(description.runningTail),
    openPath: destination(input, state, description.openPath),
    durationMs: input.result?.durationMs,
  };
  const render =
    detail && renderDetail(detail, card, theme, copy === undefined, images);
  if (!compose && target !== undefined && description.label !== undefined) {
    return {
      ...header,
      label: description.label,
      target,
      actions: copy?.slice() ?? [],
      detail: render,
    };
  }

  // Strip the original native heading before applying any overrides.
  const native = nativeCall(
    card,
    input.name,
    state,
    fields.toolDefinition,
    images,
  );
  if (!native || !("view" in native)) return;
  return {
    ...header,
    label: description.label ?? native.label,
    target,
    headerOnly: detail?.kind === "none",
    view(open, owned) {
      const body = native.view(showNative && open, owned);
      if (body) return decorateBody(body, description, render);
    },
  };
}
