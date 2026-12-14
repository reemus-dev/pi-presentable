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
          if (view) unsubscribe = ctx.ui.onTerminalInput(view.input);
        }

        attach();
        return {
          render: (width) => view?.render(width) ?? [],
          handleMouse: (event) => view?.handleMouse(event),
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
