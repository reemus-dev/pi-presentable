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
  let view: ReturnType<typeof mount>;
  let warned = false;
  pi.registerFlag("presentable-inspect", {
    type: "string",
    description: "Alternate inspection shortcut alongside F4 (default: alt+i)",
  });

  function enable(ctx: ExtensionContext) {
    if (ctx.mode !== "tui") return;
    if (VERSION !== SUPPORTED_PI) {
      if (!warned) {
        warned = true;
        ctx.ui.notify(
          `Presentable supports Pi ${SUPPORTED_PI}. Using native rendering on Pi ${VERSION}.`,
          "warning",
        );
      }
      return;
    }
    identifyCodemode(pi);
    ctx.ui.setWidget(
      key,
      (tui, theme) => {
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
            const flag = pi.getFlag("presentable-inspect");
            const alternate = typeof flag === "string" ? flag : undefined;
            unsubscribe = ctx.ui.onTerminalInput((data) =>
              view?.input(data, alternate),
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
            view = undefined;
            enabled = false;
          },
        };
      },
      {placement: "belowEditor"},
    );
  }

  // Pi resolves editor shortcuts, completion and slash commands before input.
  pi.on("input", (event) => {
    if (event.source === "interactive") view?.submitted();
  });
  pi.on("session_start", (_event, ctx) => enable(ctx));
  pi.registerCommand("presentable", {
    description: "Toggle Presentable, or choose conversation or activity view",
    handler(args, ctx) {
      const mode = args.trim();
      if (mode === "conversation" || mode === "activity") {
        if (!enabled) enable(ctx);
        view?.conversation(mode === "conversation");
      } else if (mode) {
        ctx.ui.notify(
          "Use /presentable, /presentable conversation or /presentable activity",
        );
      } else if (enabled) {
        ctx.ui.setWidget(key, undefined);
      } else {
        enable(ctx);
      }
      return Promise.resolve();
    },
  });
}
