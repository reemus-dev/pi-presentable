import {
  type ExtensionAPI,
  type ExtensionContext,
  VERSION,
} from "@earendil-works/pi-coding-agent";
import {mount, SUPPORTED_PI} from "./transcript.js";

export default function presentable(pi: ExtensionAPI) {
  const key = "pi-presentable";
  let enabled = false;

  function enable(ctx: ExtensionContext) {
    if (ctx.mode !== "tui" || VERSION !== SUPPORTED_PI) {
      return;
    }
    ctx.ui.setWidget(
      key,
      (tui, theme) => {
        const view = mount({
          tui,
          theme,
          builtins: () =>
            new Set(
              pi
                .getAllTools()
                .filter((tool) => tool.sourceInfo.source === "builtin")
                .map((tool) => tool.name),
            ),
          expandAll: () => ctx.ui.getToolsExpanded(),
          failed() {
            ctx.ui.setWidget(key, undefined);
            ctx.ui.notify(
              "Presentable disabled. Restored Pi's transcript.",
              "warning",
            );
          },
        });
        enabled = view !== undefined;
        const unsubscribe = view && ctx.ui.onTerminalInput(view.input);
        return {
          render: view?.render ?? (() => []),
          handleMouse: view?.handleMouse,
          invalidate() {},
          dispose() {
            unsubscribe?.();
            view?.restore();
            enabled = false;
          },
        };
      },
      {placement: "belowEditor"},
    );
  }

  pi.on("session_start", (_event, ctx) => enable(ctx));
  pi.registerCommand("presentable", {
    description: "Toggle conversation presentation for this session",
    handler(_args, ctx) {
      if (enabled) {
        ctx.ui.setWidget(key, undefined);
      } else {
        enable(ctx);
      }
      return Promise.resolve();
    },
  });
}
