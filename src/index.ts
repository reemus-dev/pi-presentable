import {
  type ExtensionAPI,
  type ExtensionContext,
  VERSION,
} from "@earendil-works/pi-coding-agent";
import {identifyCodemode} from "./codemode.js";
import {mount, SUPPORTED_PI} from "./transcript.js";

export default function presentable(pi: ExtensionAPI) {
  const key = "pi-presentable";
  let enabled = false;
  pi.registerFlag("presentable-inspect", {
    type: "string",
    description: "Alternate inspection shortcut alongside F4 (default: alt+i)",
  });

  function enable(ctx: ExtensionContext) {
    if (ctx.mode !== "tui" || VERSION !== SUPPORTED_PI) {
      return;
    }
    identifyCodemode(pi);
    ctx.ui.setWidget(
      key,
      (tui, theme) => {
        let view: ReturnType<typeof mount>;
        let unsubscribe: (() => void) | undefined;
        enabled = true;

        // Pi keeps the widget and invalidates it after switching renderers.
        // A session started in regular mode has no viewport to mount yet.
        function attach() {
          if (!enabled || view || tui.mode !== "fullscreen") return;
          view = mount({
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
          if (view) {
            const {input} = view;
            const flag = pi.getFlag("presentable-inspect");
            const alternate = typeof flag === "string" ? flag : undefined;
            unsubscribe = ctx.ui.onTerminalInput((data) =>
              input(data, alternate),
            );
          }
        }

        attach();
        return {
          render: () => [],
          invalidate: attach,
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
