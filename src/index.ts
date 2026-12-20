import {
  type ExtensionAPI,
  type ExtensionContext,
  VERSION,
} from "@earendil-works/pi-coding-agent";
import {identifyCodemode} from "./codemode.js";
import {ICONS, type IconStyle} from "./icons.js";
import {imageRecords} from "./image-records.js";
import {iconSettings} from "./settings.js";
import {mount, SUPPORTED_PI} from "./transcript.js";

function settings(ctx: ExtensionContext) {
  return iconSettings(ctx.cwd, (message) => ctx.ui.notify(message, "warning"));
}

export default function presentable(pi: ExtensionAPI) {
  const key = "pi-presentable";
  let enabled = false;
  let style: IconStyle = "unicode";

  let view: ReturnType<typeof mount>;
  let images: ReturnType<typeof imageRecords>;
  let warned = false;
  let conflictReported = false;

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

        /**
         * Runs when the widget mounts and on every invalidation, which Pi
         * triggers after switching renderers.
         *
         * A session started in regular mode has no viewport to mount yet.
         */
        function attach() {
          if (!enabled || view || tui.mode !== "fullscreen") return;

          view = mount({
            tui,
            theme,
            cwd: ctx.cwd,
            icons: ICONS[style],
            requestImages: images.request,
            imageSettings: () => pi.getSettings().terminal,
            builtins: () =>
              new Set(
                pi
                  .getAllTools()
                  .filter((tool) => tool.sourceInfo.source === "builtin")
                  .map((tool) => tool.name),
              ),
            expandAll: () => ctx.ui.getToolsExpanded(),
            conflict() {
              if (conflictReported) return;
              conflictReported = true;
              queueMicrotask(() =>
                ctx.ui.notify(
                  "Another extension may interfere with Presentable. Some features may not work correctly. Use /presentable native to disable Presentable.",
                  "warning",
                ),
              );
            },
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
            images.end();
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

  pi.on("message_start", ({message}) => {
    if (view && message.role === "user") images.start(view.chat, message);
  });

  pi.on("message_end", ({message}) => {
    if (view) images.end(message.role === "user" ? view.chat : undefined);
  });

  pi.on("session_start", (_event, ctx) => {
    conflictReported = false;
    images = imageRecords(ctx.sessionManager);
    if (ctx.mode === "tui") style = settings(ctx).style;
    enable(ctx);
  });

  pi.registerCommand("presentable-icons", {
    description: "Choose icon style (add project to create a project override)",
    async handler(args, ctx) {
      if (ctx.mode !== "tui") return;
      const target = args.trim();
      if (target && target !== "project") {
        ctx.ui.notify("Use /presentable-icons [project]");
        return;
      }

      const current = settings(ctx);
      const scope = target === "project" ? "project" : current.scope;
      const styles = ["unicode", "nerd"] as const;
      const options = styles.map((value) => {
        const icons = ICONS[value];
        const mark = current.style === value ? icons.success : " ";
        const name = value === "unicode" ? "Unicode  " : "Nerd Font";
        return `${mark} ${name}   ${icons.user} ${icons.progress} ${icons.reply}   ${icons.track.user} ${icons.track.reply}   ${icons.collapsed} ${icons.expanded}   ${icons.headingLabels[0]} ${icons.headingMarkers[0]}   ${icons.copy} ${icons.open} ${icons.zoomIn} ${icons.latest}`;
      });
      const selected = await ctx.ui.select(
        `Presentable icons · ${scope}`,
        options,
      );
      if (selected === undefined) return;
      const choice = styles[options.indexOf(selected)];
      if (!choice) return;

      try {
        style = current.save(choice, scope);
      } catch (error) {
        ctx.ui.notify(
          `Could not save ${scope} icon style: ${String(error)}`,
          "error",
        );
        return;
      }
      view?.setIcons(ICONS[style]);
    },
  });

  const views = [
    {value: "conversation", label: "Conversation · group completed work"},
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
          value === active ? `${ICONS.unicode.success} ${label}` : `  ${label}`,
        );
        const selected = await ctx.ui.select("Presentable", options);
        if (selected === undefined) return;

        const choice = views[options.indexOf(selected)];
        if (!choice) return;
        mode = choice.value;
      }

      if (mode === "conversation") {
        if (!enabled) enable(ctx);
      } else if (mode === "native") {
        view?.disable();
        ctx.ui.setWidget(key, undefined);
      } else {
        ctx.ui.notify("Use /presentable [conversation | native]");
      }
    },
  });
}
