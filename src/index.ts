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
  let settle = true;
  let view: ReturnType<typeof mount>;
  let warned = false;
  pi.registerFlag("presentable-activity", {
    type: "boolean",
    description:
      "Keep all past activity open instead of folding completed exchanges",
  });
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
            settle,
            failed(reason) {
              ctx.ui.setWidget(key, undefined);
              ctx.ui.notify(
                `Presentable disabled (${reason}). Restored Pi's transcript.`,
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
  pi.on("ui_prompt_start", () => view?.prompt(true));
  pi.on("ui_prompt_end", () => view?.prompt(false));
  pi.on("session_start", (_event, ctx) => {
    settle = pi.getFlag("presentable-activity") !== true;
    enable(ctx);
  });

  const views = [
    {value: "conversation", label: "Conversation · fold completed work"},
    {value: "activity", label: "Activity · keep work open"},
    {value: "native", label: "Native · turn Presentable off"},
  ];
  pi.registerCommand("presentable", {
    description: "Choose a transcript view",
    getArgumentCompletions(prefix) {
      return views.filter(({value}) => value.startsWith(prefix));
    },
    async handler(args, ctx) {
      if (ctx.mode !== "tui") return;
      let mode = args.trim();
      if (!mode) {
        const active = view?.mode ?? "native";
        const options = views.map(({value, label}) =>
          value === active ? `✓ ${label}` : `  ${label}`,
        );
        const selected = await ctx.ui.select("Presentable", options);
        if (selected === undefined) return;
        const choice = views[options.indexOf(selected)];
        if (!choice) return;
        mode = choice.value;
      }
      if (mode === "conversation" || mode === "activity") {
        settle = mode === "conversation";
        if (!enabled) enable(ctx);
        view?.conversation(settle);
      } else if (mode === "native") {
        view?.disable();
        ctx.ui.setWidget(key, undefined);
      } else {
        ctx.ui.notify("Use /presentable [conversation | activity | native]");
      }
    },
  });
}
