import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import {ICONS} from "./icons.js";
import {imageRecords} from "./image-records.js";
import {ask} from "./presenters/ask.js";
import {builtin} from "./presenters/builtin.js";
import {codemode} from "./presenters/codemode.js";
import {filehooks} from "./presenters/filehooks.js";
import {subagent} from "./presenters/subagent.js";
import {createRegistry, type Registry} from "./registry.js";
import {settingsPanel} from "./settings-ui.js";
import {DEFAULTS, settings} from "./settings.js";
import {identifyCodemode} from "./stock.js";
import {mount} from "./transcript.js";

function loadSettings(ctx: ExtensionContext) {
  return settings(ctx.cwd, (message) => ctx.ui.notify(message, "warning"));
}

export default function presentable(pi: ExtensionAPI) {
  const key = "pi-presentable";
  let enabled = false;
  let preferences = DEFAULTS;

  let view: ReturnType<typeof mount>;
  let images: ReturnType<typeof imageRecords>;
  let registry: Registry;
  let activeSession: ExtensionContext | undefined;
  let pendingWarnings: string[] | undefined;
  let conflictReported = false;

  pi.registerFlag("presentable-inspect", {
    type: "string",
    description: "Alternate inspection shortcut alongside F4 (default: alt+i)",
  });

  function enable(ctx: ExtensionContext) {
    if (ctx.mode !== "tui") return;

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
            preferences,
            registry,
            requestImages: images.request,
            imageSettings: () => pi.getSettings?.().terminal,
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

  // Pi inserts warnings into the transcript. During a run that would split
  // the exchange and prevent Work from folding, even across a retry.
  pi.on("agent_start", () => {
    pendingWarnings ??= [];
  });

  pi.on("agent_settled", () => {
    const warnings = pendingWarnings;
    pendingWarnings = undefined;
    for (const message of warnings ?? []) {
      activeSession?.ui.notify(message, "warning");
    }
  });

  pi.on("session_shutdown", () => {
    activeSession = undefined;
    pendingWarnings = undefined;
  });

  pi.on("session_start", (_event, ctx) => {
    if (ctx.mode !== "tui") return;
    activeSession = ctx;
    pendingWarnings = undefined;
    conflictReported = false;
    images = imageRecords(ctx.sessionManager);
    registry = createRegistry(
      (register) => {
        register("presentable/builtin", builtin);
        register("presentable/codemode", codemode);
        register("presentable/filehooks", filehooks);
        register("presentable/subagent", subagent);
        register("presentable/rpiv-ask", ask);
        pi.events.emit("presentable:register:v1", register);
      },
      (id, reason) => {
        if (activeSession !== ctx) return;
        const message = `Presentable: ${id}: ${reason}`;
        if (pendingWarnings) pendingWarnings.push(message);
        else ctx.ui.notify(message, "warning");
      },
    );
    preferences = loadSettings(ctx).effective;
    enable(ctx);
  });

  pi.registerCommand("presentable-settings", {
    description: "Adjust Presentable for all conversations or this project",
    async handler(_args, ctx) {
      if (ctx.mode !== "tui") return;
      const current = loadSettings(ctx);
      function apply() {
        preferences = current.effective;
        view?.setPreferences(preferences);
      }
      apply();
      await ctx.ui.custom<void>((tui, theme, _keys, done) =>
        settingsPanel(tui, theme, current, apply, done),
      );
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
