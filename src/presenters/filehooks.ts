import {Type} from "typebox";
import {Compile} from "typebox/compile";
import type {Presentable} from "../api.js";

const Report = Compile(
  Type.Object({
    event: Type.Union([
      Type.Literal("turn_end"),
      Type.Literal("agent_before_settle"),
    ]),
    outcome: Type.Optional(
      Type.Union([
        Type.Literal("clean"),
        Type.Literal("changed"),
        Type.Literal("failed"),
      ]),
    ),
    continue: Type.Optional(Type.Boolean()),
    touchedFiles: Type.Array(Type.String()),
    changedFiles: Type.Array(Type.String()),
    executedHooks: Type.Array(
      Type.Object({name: Type.String({minLength: 1}), code: Type.Integer()}),
      {minItems: 1},
    ),
  }),
);

export function filehooks(api: Presentable) {
  api.presentMessage("filehooks", ({content, details, native}) => {
    // Without Filehooks, Pi's default Markdown can include transformations.
    if (!native.hasRenderer || !Report.Check(details)) return;
    if (details.event !== "turn_end" && details.outcome === undefined) return;

    // Only the visible Markdown records diffs. Raw hook runs can also contain
    // output that Filehooks deliberately omits from the report.
    const report = api.text(content);
    if (!report.trim()) return;

    const {event, executedHooks, touchedFiles, changedFiles} = details;
    const turn = event === "turn_end";
    const failed = executedHooks.filter(({code}) => code !== 0).length;
    const names = api.text(executedHooks.map(({name}) => name).join(", "));
    const changed = changedFiles.length;
    let proceed = "unknown";
    if (details.continue !== undefined) {
      proceed = details.continue ? "yes" : "no";
    }
    const summary = [
      event,
      `${executedHooks.length} ${executedHooks.length === 1 ? "hook" : "hooks"}`,
      `${failed} failed`,
      `${touchedFiles.length} ${touchedFiles.length === 1 ? "file" : "files"}`,
      `continue=${proceed}`,
    ].join(" · ");

    return {
      label: turn ? "Checks" : "Final checks",
      check: turn ? "turn" : "response",
      outcome: failed || details.outcome === "failed" ? "failed" : "passed",
      target: changed ? `${names} · ${changed} changed` : names,
      detail: {kind: "markdown", text: `${summary}\n\n${report}`},
    };
  });
}
