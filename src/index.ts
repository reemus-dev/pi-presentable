import {
  type ExtensionAPI,
  type ExtensionContext,
  getSelectListTheme,
  VERSION,
} from "@earendil-works/pi-coding-agent";
import {SelectList} from "@earendil-works/pi-tui";
import {identifyCodemode} from "./codemode.js";
import {Picker} from "./outline.js";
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

  const commands = [
    {value: "outline", label: "Outline · requests and changes"},
    {value: "conversation", label: "Conversation · fold completed work"},
    {value: "activity", label: "Activity · keep work open"},
    {value: "native", label: "Native · use Pi’s transcript"},
  ];
  pi.registerCommand("presentable", {
    description: "Browse the outline or choose a transcript view",
    getArgumentCompletions(prefix) {
      return commands.filter(({value}) => value.startsWith(prefix));
    },
    async handler(args, ctx) {
      if (ctx.mode !== "tui") return;
      let mode = args.trim();
      if (!mode) {
        const active = view?.mode ?? "native";
        const selected = await ctx.ui.custom<string | null>(
          (_tui, theme, _keys, done) => {
            const list = new SelectList(
              commands
                .filter(({value}) => value !== "outline" || active !== "native")
                .map(({value, label}) => ({
                  value,
                  label: (value === active ? "✓ " : "  ") + label,
                })),
              commands.length,
              getSelectListTheme(),
            );
            list.onSelect = ({value}) => done(value);
            list.onCancel = () => done(null);
            return new Picker(
              list,
              theme.fg("muted", "  Presentable · Enter choose · Esc close"),
            );
          },
        );
        if (!selected) return;
        mode = selected;
      }
      if (mode === "conversation" || mode === "activity") {
        settle = mode === "conversation";
        if (!enabled) enable(ctx);
        view?.conversation(settle);
      } else if (mode === "native") {
        view?.disable();
        ctx.ui.setWidget(key, undefined);
      } else if (mode === "outline") {
        if (!view || view.mode === "native") {
          ctx.ui.notify("Choose Conversation or Activity in fullscreen first.");
          return;
        }
        await view.outline(ctx.ui);
      } else {
        ctx.ui.notify(
          "Use /presentable [outline | conversation | activity | native]",
        );
      }
    },
  });
}
