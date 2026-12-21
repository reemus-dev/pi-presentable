import {Type} from "typebox";
import {Compile} from "typebox/compile";
import {truncateToWidth} from "@earendil-works/pi-tui";
import type {Presentable} from "../api.js";

const Assignment = Compile(
  Type.Object({
    agentId: Type.String({minLength: 1}),
    prompt: Type.String(),
    name: Type.Optional(Type.String()),
    variant: Type.Optional(Type.String()),
    continuationId: Type.Optional(Type.String()),
  }),
);

const Activity = Compile(
  Type.Object({
    agentId: Type.Optional(Type.String()),
    variant: Type.Optional(Type.String()),
    continuationId: Type.Optional(Type.String()),
    invocation: Type.Optional(Type.Integer()),
    toolCalls: Type.Optional(Type.Integer({minimum: 0})),
  }),
);

export function subagent(api: Presentable) {
  function preview(value: string, width: number) {
    const line = api.text(value).replaceAll(/\s+/gu, " ").trim();
    return api.text(truncateToWidth(line, width));
  }

  function continuationLabel(
    requested: string | undefined,
    activity: ReturnType<typeof Activity.Parse>,
  ) {
    const id = requested?.trim() || activity.continuationId;
    return id ? [`${api.text(id)} (${activity.invocation ?? "?"})`] : [];
  }

  api.presentTool("subagent", ({native, args, result, state}) => {
    if (native.label !== "Subagent" || !Assignment.Check(args)) return;
    const {details: activity = {}} = result ?? {};
    if (!Activity.Check(activity)) return;
    const {agentId = args.agentId, toolCalls = 0} = activity;
    if (agentId !== args.agentId) return;

    const id = agentId.trim();
    const variant =
      activity.variant ??
      (args.continuationId ? undefined : args.variant?.trim());
    const identity = preview(variant ? `${id} (${variant})` : id, 40);
    const title = [identity, `${toolCalls} tools`];
    const name = args.name?.trim();
    const prompt = args.prompt.trim();
    const assignment = name && name !== id ? name : prompt;
    const suffix = continuationLabel(args.continuationId, activity);

    // Agency shows the prompt in the queued call, then in the result.
    const showsPrompt = state === "queued" || result !== undefined;

    return {
      target: [...title, preview(assignment, 100), ...suffix]
        .filter(Boolean)
        .join(" · "),
      expandedTarget:
        showsPrompt && assignment === prompt
          ? [...title, ...suffix].join(" · ")
          : undefined,
    };
  });
}
