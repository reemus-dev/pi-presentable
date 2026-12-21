import type {Presentable, RegisterIntegration, ToolPresenter} from "./api.js";
import {rpivAskUserQuestion} from "./presenters/bundled/rpiv-ask-user-question.js";

function bundled(entry: {
  packageName: string;
  tool: string;
  label: string;
  description: string;
  create: (api: Presentable) => ToolPresenter;
}) {
  return {
    ...entry,
    key: `presenters.${entry.packageName}.${entry.tool}` as const,
  };
}

export const BUNDLED = [
  bundled({
    packageName: "@juicesharp/rpiv-ask-user-question",
    tool: "ask_user_question",
    label: "Ask User Question",
    description: "Show questions alongside answers, previews and notes.",
    create: rpivAskUserQuestion,
  }),
];

export type PresenterKey = (typeof BUNDLED)[number]["key"];

export function isPresenterKey(key: string): key is PresenterKey {
  return BUNDLED.some((entry) => entry.key === key);
}

export function registerBundled(
  register: RegisterIntegration,
  enabled: (key: PresenterKey) => boolean,
) {
  for (const {key, tool, create} of BUNDLED) {
    register(`presentable/${key}`, (api) => {
      const present = create(api);
      api.presentTool(tool, (call, next) => {
        if (enabled(key)) return present(call, next);
      });
    });
  }
}
